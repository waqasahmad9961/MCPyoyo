//! Moves MCP servers out of VS Code's old files (the profile's `mcp.json` and a project's
//! `.vscode/mcp.json`, key "servers") into the ones Copilot reads now
//! (`~/.copilot/mcp-config.json` and a project's `.mcp.json`, key "mcpServers").
//!
//! The new format has no password prompts (`${input:…}`), env files or per-server sandbox.
//! A server that relies on one of those is never changed silently: it stays in the old file
//! and the user is told why.

use crate::config::ConfigManager;
use serde::Serialize;
use serde_json::{Map, Value, json};

type Res<T> = Result<T, String>;

#[derive(Debug, Serialize, PartialEq, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum State {
    /// Can be moved as it is.
    Ready,
    /// Needs the user (see `reason`).
    Review,
    /// The new file already has a server with this name and other settings.
    Exists,
}

#[derive(Debug, Serialize)]
pub struct OldServer {
    pub name: String,
    pub enabled: bool,
    pub entry: Value,
    pub state: State,
    pub reason: Option<String>,
}

/// VS Code's own bookkeeping, meaningless in the new file.
const EDITOR_ONLY: [&str; 4] = ["dev", "gallery", "version", "sandbox"];

/// The entry in the new format, or why it can't be converted.
pub fn convert(entry: &Value) -> Res<Value> {
    let mut e = entry.as_object().cloned().ok_or("Its settings aren't in a form MCPyoyo understands.")?;
    if e.contains_key("envFile") {
        return Err("It reads its passwords from a separate file, which the new format doesn't support.".into());
    }
    if e.get("sandboxEnabled").and_then(Value::as_bool) == Some(true) {
        return Err("It runs in a VS Code sandbox, which the new format doesn't support.".into());
    }
    e.shift_remove("sandboxEnabled");
    for key in EDITOR_ONLY {
        e.shift_remove(key);
    }
    match e.shift_remove("oauth") {
        None => {}
        Some(Value::Object(o)) if o.len() == 1 && o.get("clientId").is_some_and(Value::is_string) => {
            e.insert("oauthClientId".into(), o["clientId"].clone());
        }
        Some(_) => return Err("It has sign-in settings that need to be set up again.".into()),
    }

    // Values must be text now; null meant "not set".
    if let Some(env) = e.get_mut("env").and_then(Value::as_object_mut) {
        env.retain(|_, v| !v.is_null());
        for v in env.values_mut() {
            if v.is_number() || v.is_boolean() {
                *v = Value::String(v.to_string());
            }
        }
    }
    let env = e.get("env").and_then(Value::as_object).cloned().unwrap_or_default();
    for (key, value) in e.iter_mut() {
        // Only a program's arguments could refer to the server's own env values.
        let own = if key == "args" { Some(&env) } else { None };
        convert_vars(value, key == "url", own)?;
    }

    let remote = e.contains_key("url") && !e.contains_key("command");
    match e.get("type").and_then(Value::as_str) {
        None => {
            e.insert("type".into(), json!(if remote { "http" } else { "stdio" }));
        }
        Some("streamable-http") => {
            e.insert("type".into(), json!("http"));
        }
        Some(_) => {}
    }
    e.entry("tools").or_insert_with(|| json!(["*"]));
    Ok(Value::Object(e))
}

/// Rewrites `${env:NAME}` to `${NAME}` in every text inside `v`, refusing the variables the
/// new format doesn't have. `${NAME}` that names one of the server's own env values (as
/// mcp-remote uses) is filled in, because Copilot would look for it in the system instead.
fn convert_vars(v: &mut Value, is_url: bool, own: Option<&Map<String, Value>>) -> Res<()> {
    match v {
        Value::Array(a) => a.iter_mut().try_for_each(|x| convert_vars(x, is_url, own)),
        Value::Object(o) => o.values_mut().try_for_each(|x| convert_vars(x, is_url, own)),
        Value::String(s) if s.contains("${") => {
            let mut out = String::new();
            let mut rest = s.as_str();
            while let Some(i) = rest.find("${") {
                out.push_str(&rest[..i]);
                let Some(end) = rest[i..].find('}') else { break };
                let var = &rest[i + 2..i + end];
                if var.starts_with("input:") {
                    return Err("It asks for a password or key when it starts, which the new format can't do.".into());
                }
                if let Some(value) = own.and_then(|m| m.get(var)).and_then(Value::as_str) {
                    if value.contains("${") {
                        return Err("Its login refers to another setting, so it needs to be added again.".into());
                    }
                    out.push_str(value);
                } else if is_url {
                    return Err("Its address contains a variable, which the new format doesn't support.".into());
                } else if let Some(name) = var.strip_prefix("env:") {
                    out.push_str(&format!("${{{name}}}"));
                } else {
                    return Err(format!("It uses VS Code's ${{{var}}}, which the new format doesn't have."));
                }
                rest = &rest[i + end + 1..];
            }
            out.push_str(rest);
            *s = out;
            Ok(())
        }
        _ => Ok(()),
    }
}

/// Everything still in the old file (on or off), with what would happen to it.
pub fn plan(old: &ConfigManager, new: &ConfigManager) -> Res<Vec<OldServer>> {
    let left = old.list()?;
    if left.is_empty() {
        return Ok(vec![]);
    }
    let there = new.list()?;
    Ok(left
        .into_iter()
        .map(|s| {
            let existing = there.iter().find(|x| x.name == s.name);
            let (state, reason) = match (convert(&s.entry), existing) {
                // An earlier move that was interrupted: finishing it only removes the old copy.
                (Ok(e), Some(x)) if x.entry == e => (State::Ready, None),
                (_, Some(_)) => {
                    (State::Exists, Some("A server with this name is already in the new file.".to_string()))
                }
                (Ok(_), None) => (State::Ready, None),
                (Err(reason), None) => (State::Review, Some(reason)),
            };
            OldServer { name: s.name, enabled: s.enabled, entry: s.entry, state, reason }
        })
        .collect())
}

/// Moves every `Ready` server. The new file is written before anything leaves the old one, so
/// if a step fails a server may be in both files, never in neither.
pub fn run(old: &ConfigManager, new: &ConfigManager) -> Res<Vec<String>> {
    let there: Vec<String> = new.list()?.into_iter().map(|s| s.name).collect();
    let (mut on, mut off, mut names) = (Map::new(), Map::new(), vec![]);
    for s in plan(old, new)?.into_iter().filter(|s| s.state == State::Ready) {
        if !there.contains(&s.name) {
            let entry = convert(&s.entry)?;
            if s.enabled { &mut on } else { &mut off }.insert(s.name.clone(), entry);
        }
        names.push(s.name);
    }
    if names.is_empty() {
        return Ok(names);
    }
    new.adopt(on, off)?;
    old.remove_all(&names)?;
    Ok(names)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    fn pair(d: &Path) -> (ConfigManager, ConfigManager) {
        let m = |file: &str, id: &str, key: &str| ConfigManager {
            config_path: d.join(file),
            store_path: d.join(format!("app/disabled/{id}.json")),
            backup_dir: d.join(format!("app/backups/{id}")),
            servers_path: vec![key.into()],
            disabled_list: None,
            restore_mcp_only: false,
        };
        (m("Code/User/mcp.json", "vscode", "servers"), m(".copilot/mcp-config.json", "vscode-copilot", "mcpServers"))
    }
    fn write(p: &Path, v: Value) {
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, serde_json::to_string_pretty(&v).unwrap()).unwrap();
    }
    fn read(p: &Path) -> Value {
        serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
    }

    #[test]
    fn converts_to_the_new_format() {
        let e = convert(&json!({
            "command": "npx", "args": ["-y", "x", "--key", "${env:KEY}"],
            "env": {"PORT": 8080, "GONE": null, "T": "${env:TOKEN}"},
            "dev": {"watch": "src"}, "gallery": true, "version": "1.0", "sandboxEnabled": false
        }))
        .unwrap();
        assert_eq!(
            e,
            json!({"command": "npx", "args": ["-y", "x", "--key", "${KEY}"],
                   "env": {"PORT": "8080", "T": "${TOKEN}"}, "type": "stdio", "tools": ["*"]})
        );
        let e = convert(&json!({"url": "https://s.test/mcp", "headers": {"Authorization": "Bearer ${env:T}"}, "oauth": {"clientId": "abc"}})).unwrap();
        assert_eq!(e["type"], "http");
        assert_eq!(e["headers"]["Authorization"], "Bearer ${T}");
        assert_eq!(e["oauthClientId"], "abc");
        assert!(e.get("oauth").is_none());
        // A chosen list of tools is kept.
        assert_eq!(convert(&json!({"url": "https://s.test", "tools": ["read"]})).unwrap()["tools"], json!(["read"]));
    }

    #[test]
    fn fills_in_the_servers_own_values_for_mcp_remote() {
        let e = convert(&json!({
            "type": "stdio", "command": "npx",
            "args": ["mcp-remote", "https://s.test/mcp", "--header", "Authorization:${AUTH}"],
            "env": {"AUTH": "Basic abc"}
        }))
        .unwrap();
        assert_eq!(e["args"][3], "Authorization:Basic abc");
    }

    #[test]
    fn refuses_what_the_new_format_cannot_do() {
        for e in [
            json!({"command": "x", "env": {"K": "${input:key}"}}),
            json!({"url": "https://s.test", "headers": {"Authorization": "Bearer ${input:key}"}}),
            json!({"command": "x", "envFile": "/a/.env"}),
            json!({"command": "x", "sandboxEnabled": true}),
            json!({"command": "x", "args": ["${workspaceFolder}/a"]}),
            json!({"command": "x", "args": ["${command:pick}"]}),
            json!({"command": "x", "args": ["${A}"], "env": {"A": "${env:B}"}}),
            json!({"url": "https://${env:HOST}/mcp"}),
            json!({"url": "https://s.test", "oauth": {"clientId": "a", "scopes": ["x"]}}),
        ] {
            assert!(convert(&e).is_err(), "{e}");
        }
    }

    #[test]
    fn moves_what_it_can_and_leaves_the_rest() {
        let d = tempfile::tempdir().unwrap();
        let (old, new) = pair(d.path());
        write(&old.config_path, json!({
            "inputs": [{"id": "k", "type": "promptString"}],
            "servers": {
                "playwright": {"command": "npx", "args": ["@playwright/mcp"]},
                "secret": {"command": "npx", "env": {"K": "${input:k}"}},
                "taken": {"url": "https://old.test"},
                "parked": {"url": "https://parked.test"}
            }
        }));
        old.set_enabled("parked", false).unwrap();
        write(&new.config_path, json!({"other": 1, "mcpServers": {"taken": {"type": "http", "url": "https://new.test", "tools": ["*"]}}}));

        let states: Vec<_> = plan(&old, &new).unwrap().into_iter().map(|s| (s.name, s.state)).collect();
        assert_eq!(states, [
            ("parked".to_string(), State::Ready),
            ("playwright".to_string(), State::Ready),
            ("secret".to_string(), State::Review),
            ("taken".to_string(), State::Exists),
        ]);

        assert_eq!(run(&old, &new).unwrap(), ["parked", "playwright"]);
        let now = read(&new.config_path);
        assert_eq!(now["other"], 1, "other settings kept");
        assert_eq!(now["mcpServers"]["playwright"]["tools"], json!(["*"]));
        assert_eq!(now["mcpServers"]["taken"]["url"], "https://new.test", "never replaced");
        assert!(now["mcpServers"].get("parked").is_none(), "off stays off");
        assert!(new.list().unwrap().iter().any(|s| s.name == "parked" && !s.enabled));

        let left = read(&old.config_path);
        assert_eq!(left["servers"].as_object().unwrap().keys().collect::<Vec<_>>(), ["secret", "taken"]);
        assert_eq!(left["inputs"].as_array().unwrap().len(), 1, "password prompts kept");
        assert!(!old.list_backups().unwrap().is_empty() && !new.list_backups().unwrap().is_empty());

        // The parked server comes back on in the new file.
        new.set_enabled("parked", true).unwrap();
        assert_eq!(read(&new.config_path)["mcpServers"]["parked"]["type"], "http");
        assert!(run(&old, &new).unwrap().is_empty(), "nothing left to move");
    }

    #[test]
    fn finishes_an_interrupted_move() {
        let d = tempfile::tempdir().unwrap();
        let (old, new) = pair(d.path());
        write(&old.config_path, json!({"servers": {"a": {"command": "x"}}}));
        write(&new.config_path, json!({"mcpServers": {"a": convert(&json!({"command": "x"})).unwrap()}}));
        assert_eq!(run(&old, &new).unwrap(), ["a"]);
        assert_eq!(read(&old.config_path)["servers"], json!({}));
        assert_eq!(new.list().unwrap().len(), 1);
    }

    #[test]
    fn a_broken_new_file_changes_nothing() {
        let d = tempfile::tempdir().unwrap();
        let (old, new) = pair(d.path());
        write(&old.config_path, json!({"servers": {"a": {"command": "x"}}}));
        std::fs::create_dir_all(new.config_path.parent().unwrap()).unwrap();
        std::fs::write(&new.config_path, "{ broken").unwrap();
        assert!(run(&old, &new).is_err());
        assert_eq!(std::fs::read_to_string(&new.config_path).unwrap(), "{ broken");
        assert_eq!(read(&old.config_path)["servers"]["a"]["command"], "x");
    }
}
