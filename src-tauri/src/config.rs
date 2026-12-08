//! Safe read/write of an AI client's MCP config file.
//!
//! Rules (see CLAUDE.md): back up before every write, validate JSON, write atomically,
//! and preserve every key we don't own (including key order).
//!
//! "Disabling" a server moves its entry out of the client's config into our own store
//! file; "enabling" moves it back. The client config stays the source of truth for
//! what is enabled.

use serde::Serialize;
use serde_json::{Map, Value};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

const MAX_BACKUPS: usize = 30;

/// Everything needed to manage one client's config. Paths are explicit so tests can
/// point at temp dirs and nothing ever touches the real config by accident.
#[derive(Debug, Clone)]
pub struct ConfigManager {
    pub config_path: PathBuf,
    /// Our store of disabled servers for this client.
    pub store_path: PathBuf,
    pub backup_dir: PathBuf,
    /// Where the server map lives in the file, e.g. ["mcpServers"] or
    /// ["projects", "/path/to/project", "mcpServers"] (Claude Code local scope).
    pub servers_path: Vec<String>,
    /// When set, turning a server off adds its name to this list instead of moving the
    /// entry out (Claude Code's `disabledMcpjsonServers` for shared `.mcp.json` files).
    pub disabled_list: Option<DisabledList>,
    /// For files the app also uses for other state (~/.claude.json): restoring a backup
    /// puts back only the MCP settings and keeps everything else as it is now.
    pub restore_mcp_only: bool,
}

/// Per-project keys in ~/.claude.json that belong to MCP settings.
const PROJECT_MCP_KEYS: [&str; 3] = ["mcpServers", "enabledMcpjsonServers", "disabledMcpjsonServers"];

/// A JSON array of disabled server names, stored in another file.
#[derive(Debug, Clone)]
pub struct DisabledList {
    pub file: PathBuf,
    pub path: Vec<String>,
    pub backup_dir: PathBuf,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct ServerInfo {
    pub name: String,
    pub enabled: bool,
    pub entry: Value,
}

#[derive(Debug, Clone, Serialize)]
pub struct BackupInfo {
    pub file_name: String,
    pub size: u64,
    pub modified_ms: u128,
}

#[derive(Debug, Clone, Serialize)]
pub struct ImportResult {
    pub name: String,
    pub ok: bool,
    pub error: Option<String>,
}

type Res<T> = Result<T, String>;

impl ConfigManager {
    // ---------- reading ----------

    /// Reads the client config. A missing file is an empty config; invalid JSON is an
    /// error (we never overwrite a file we can't parse).
    pub fn read_config(&self) -> Res<Map<String, Value>> {
        if self.is_toml() {
            return read_toml_object(&self.config_path, "Config file");
        }
        read_json_object(&self.config_path, "Config file")
    }

    /// Codex keeps its settings in TOML (~/.codex/config.toml). Only the server table is
    /// rewritten; every other line, comment and setting stays exactly as it was.
    fn is_toml(&self) -> bool {
        self.config_path.extension().is_some_and(|x| x == "toml")
    }

    fn read_store(&self) -> Res<Map<String, Value>> {
        let root = read_json_object(&self.store_path, "Disabled-servers store")?;
        match root.get("disabled") {
            None => Ok(Map::new()),
            Some(Value::Object(m)) => Ok(m.clone()),
            Some(_) => Err("Disabled-servers store is corrupted (\"disabled\" is not an object)".into()),
        }
    }

    fn servers_of(&self, root: &Map<String, Value>) -> Res<Map<String, Value>> {
        match get_at(root, &self.servers_path) {
            None | Some(Value::Null) => Ok(Map::new()),
            Some(Value::Object(m)) => Ok(m.clone()),
            Some(_) => Err(format!("\"{}\" in the config file is not an object", self.servers_path.join("."))),
        }
    }

    /// The file holding the disabled list, and the names in it.
    fn read_disabled_list(dl: &DisabledList) -> Res<(Map<String, Value>, Vec<String>)> {
        let root = read_json_object(&dl.file, "Settings file")?;
        let names = match get_at(&root, &dl.path) {
            None | Some(Value::Null) => vec![],
            Some(Value::Array(a)) => a.iter().filter_map(|v| v.as_str().map(String::from)).collect(),
            Some(_) => return Err(format!("\"{}\" is not a list", dl.path.join("."))),
        };
        Ok((root, names))
    }

    /// Turns `name` off (adds it to the list) or on (removes it). `rename_to` replaces
    /// the name when a disabled server is renamed. No write when nothing changes.
    fn update_disabled_list(&self, name: &str, disabled: bool, rename_to: Option<&str>) -> Res<()> {
        let Some(dl) = &self.disabled_list else { return Ok(()) };
        let (mut root, mut names) = Self::read_disabled_list(dl)?;
        let before = names.clone();
        names.retain(|n| n != name);
        if disabled {
            names.push(rename_to.unwrap_or(name).to_string());
        }
        if names == before {
            return Ok(());
        }
        set_at(&mut root, &dl.path, Value::Array(names.into_iter().map(Value::String).collect()))?;
        backup_file(&dl.file, &dl.backup_dir)?;
        atomic_write_json(&dl.file, &Value::Object(root))
    }

    pub fn list(&self) -> Res<Vec<ServerInfo>> {
        let root = self.read_config()?;
        let enabled = self.servers_of(&root)?;
        if let Some(dl) = &self.disabled_list {
            let (_, off) = Self::read_disabled_list(dl)?;
            let mut out: Vec<ServerInfo> = enabled
                .iter()
                .map(|(k, v)| ServerInfo { name: k.clone(), enabled: !off.contains(k), entry: v.clone() })
                .collect();
            out.sort_by_key(|s| s.name.to_lowercase());
            return Ok(out);
        }
        let disabled = self.read_store()?;
        let mut out: Vec<ServerInfo> = enabled
            .iter()
            .map(|(k, v)| ServerInfo { name: k.clone(), enabled: true, entry: v.clone() })
            .collect();
        // If a name is in both (e.g. an interrupted toggle), the config wins.
        for (k, v) in disabled.iter() {
            if !enabled.contains_key(k) {
                out.push(ServerInfo { name: k.clone(), enabled: false, entry: v.clone() });
            }
        }
        out.sort_by_key(|s| s.name.to_lowercase());
        Ok(out)
    }

    // ---------- writing ----------

    fn write_config(&self, mut root: Map<String, Value>, servers: Map<String, Value>) -> Res<()> {
        if self.is_toml() {
            let before = self.servers_of(&root)?;
            self.backup_current()?;
            return write_toml_servers(&self.config_path, &self.servers_path, &before, &servers);
        }
        set_at(&mut root, &self.servers_path, Value::Object(servers))?;
        self.backup_current()?;
        atomic_write_json(&self.config_path, &Value::Object(root))
    }

    fn write_store(&self, disabled: Map<String, Value>) -> Res<()> {
        let mut root = Map::new();
        root.insert("version".into(), Value::from(1));
        root.insert("disabled".into(), Value::Object(disabled));
        atomic_write_json(&self.store_path, &Value::Object(root))
    }

    pub fn set_enabled(&self, name: &str, enabled: bool) -> Res<()> {
        if self.disabled_list.is_some() {
            if !self.servers_of(&self.read_config()?)?.contains_key(name) {
                return Err(format!("Server \"{name}\" not found"));
            }
            return self.update_disabled_list(name, !enabled, None);
        }
        let root = self.read_config()?;
        let mut servers = self.servers_of(&root)?;
        let mut store = self.read_store()?;

        if enabled {
            if servers.contains_key(name) {
                // Already enabled; just drop any stale store copy.
                if store.shift_remove(name).is_some() {
                    self.write_store(store)?;
                }
                return Ok(());
            }
            let entry = store
                .get(name)
                .cloned()
                .ok_or_else(|| format!("Server \"{name}\" not found"))?;
            servers.insert(name.to_string(), entry);
            // Config first: if the store write then fails, the server is simply enabled.
            self.write_config(root, servers)?;
            store.shift_remove(name);
            self.write_store(store)
        } else {
            let entry = servers
                .shift_remove(name)
                .ok_or_else(|| format!("Server \"{name}\" is not enabled"))?;
            store.insert(name.to_string(), entry);
            // Store first: the entry is never only in memory.
            self.write_store(store)?;
            self.write_config(root, servers)
        }
    }

    /// Adds a new server (enabled) or edits an existing one in place, wherever it lives.
    pub fn save_server(&self, original_name: Option<&str>, name: &str, entry: Value) -> Res<()> {
        let name = validate_name(name)?;
        validate_entry(&entry)?;
        let root = self.read_config()?;
        let mut servers = self.servers_of(&root)?;
        let mut store = self.read_store()?;

        let renaming = original_name.is_some_and(|o| o != name);
        if (original_name.is_none() || renaming)
            && (servers.contains_key(name) || store.contains_key(name))
        {
            return Err(format!("A server named \"{name}\" already exists"));
        }

        match original_name {
            Some(orig) if servers.contains_key(orig) => {
                servers = replace_key(servers, orig, name, entry);
                self.write_config(root, servers)?;
                if let (Some(dl), true) = (&self.disabled_list, orig != name) {
                    // A renamed server that was off stays off.
                    if Self::read_disabled_list(dl)?.1.iter().any(|n| n == orig) {
                        self.update_disabled_list(orig, true, Some(name))?;
                    }
                }
                Ok(())
            }
            Some(orig) if store.contains_key(orig) => {
                store = replace_key(store, orig, name, entry);
                self.write_store(store)
            }
            Some(orig) => Err(format!("Server \"{orig}\" not found")),
            None => {
                servers.insert(name.to_string(), entry);
                self.write_config(root, servers)
            }
        }
    }

    /// Imports several servers (enabled) in a single config write. Names that already
    /// exist or entries that are invalid are skipped and reported.
    pub fn import(&self, incoming: Map<String, Value>) -> Res<Vec<ImportResult>> {
        let root = self.read_config()?;
        let mut servers = self.servers_of(&root)?;
        let store = self.read_store()?;
        let mut results = Vec::new();
        for (name, entry) in incoming {
            let check = validate_name(&name)
                .map(str::to_string)
                .and_then(|n| validate_entry(&entry).map(|_| n))
                .and_then(|n| {
                    if servers.contains_key(&n) || store.contains_key(&n) {
                        Err(format!("A server named \"{n}\" already exists"))
                    } else {
                        Ok(n)
                    }
                });
            match check {
                Ok(n) => {
                    servers.insert(n.clone(), entry);
                    results.push(ImportResult { name: n, ok: true, error: None });
                }
                Err(e) => results.push(ImportResult { name, ok: false, error: Some(e) }),
            }
        }
        if results.iter().any(|r| r.ok) {
            self.write_config(root, servers)?;
        }
        Ok(results)
    }

    pub fn delete(&self, name: &str) -> Res<()> {
        let root = self.read_config()?;
        let mut servers = self.servers_of(&root)?;
        let mut store = self.read_store()?;
        let in_config = servers.shift_remove(name).is_some();
        let in_store = store.shift_remove(name).is_some();
        if !in_config && !in_store {
            return Err(format!("Server \"{name}\" not found"));
        }
        if in_store {
            self.write_store(store)?;
        }
        if in_config {
            self.write_config(root, servers)?;
        }
        self.update_disabled_list(name, false, None)
    }

    /// VS Code: add `${input:…}` definitions to the file's top-level "inputs" list, skipping
    /// ids that are already there. Returns how many were added.
    pub fn add_inputs(&self, inputs: Vec<Value>) -> Res<usize> {
        let mut root = self.read_config()?;
        let list = root.entry("inputs").or_insert_with(|| Value::Array(vec![]));
        let Some(list) = list.as_array_mut() else {
            return Err("\"inputs\" in the config file is not a list; nothing was changed".into());
        };
        let mut added = 0;
        for input in inputs {
            let Some(id) = input.get("id").and_then(Value::as_str).map(String::from) else { continue };
            if list.iter().any(|i| i.get("id").and_then(Value::as_str) == Some(&id)) {
                continue;
            }
            list.push(input);
            added += 1;
        }
        if added > 0 {
            self.backup_current()?;
            atomic_write_json(&self.config_path, &Value::Object(root))?;
        }
        Ok(added)
    }

    // ---------- backups ----------

    fn backup_current(&self) -> Res<()> {
        backup_file(&self.config_path, &self.backup_dir)
    }

    /// Newest first.
    pub fn list_backups(&self) -> Res<Vec<BackupInfo>> {
        list_backups_in(&self.backup_dir)
    }

    pub fn restore_backup(&self, file_name: &str) -> Res<()> {
        if file_name.contains(['/', '\\']) || file_name.starts_with('.') {
            return Err("Invalid backup name".into());
        }
        let src = self.backup_dir.join(file_name);
        if !src.is_file() {
            return Err("Backup not found".into());
        }
        if self.is_toml() {
            read_toml_object(&src, "Backup")?; // refuse to restore a file that doesn't parse
            let text = fs::read_to_string(&src).map_err(|e| e.to_string())?;
            self.backup_current()?;
            return atomic_write_text(&self.config_path, &text);
        }
        let parsed = read_json_object(&src, "Backup")?;
        let restored = if self.restore_mcp_only { merge_mcp_settings(self.read_config()?, &parsed) } else { parsed };
        self.backup_current()?;
        atomic_write_json(&self.config_path, &Value::Object(restored))
    }
}

// ---------- helpers ----------

/// `current` with its MCP settings (top-level `mcpServers` and each project's MCP keys)
/// replaced by those in `backup`. Everything else stays as in `current`.
fn merge_mcp_settings(mut current: Map<String, Value>, backup: &Map<String, Value>) -> Map<String, Value> {
    match backup.get("mcpServers") {
        Some(v) => current.insert("mcpServers".into(), v.clone()),
        None => current.shift_remove("mcpServers"),
    };
    let empty = Map::new();
    let backup_projects = backup.get("projects").and_then(Value::as_object).unwrap_or(&empty);
    let mut names: Vec<String> = backup_projects.keys().cloned().collect();
    if let Some(cur) = current.get("projects").and_then(Value::as_object) {
        names.extend(cur.keys().filter(|k| !backup_projects.contains_key(*k)).cloned());
    }
    for name in names {
        let from = backup_projects.get(&name).and_then(Value::as_object);
        let projects = current.entry("projects").or_insert_with(|| Value::Object(Map::new()));
        let Some(projects) = projects.as_object_mut() else { break };
        if from.is_none() && !projects.contains_key(&name) {
            continue;
        }
        let Some(target) = projects.entry(name.clone()).or_insert_with(|| Value::Object(Map::new())).as_object_mut() else {
            continue;
        };
        for key in PROJECT_MCP_KEYS {
            match from.and_then(|f| f.get(key)) {
                Some(v) => target.insert(key.into(), v.clone()),
                None => target.shift_remove(key),
            };
        }
    }
    current
}

/// Copy `src` into `dir` with a timestamp, keeping the newest MAX_BACKUPS. Missing src is fine.
fn backup_file(src: &Path, dir: &Path) -> Res<()> {
    if !src.exists() {
        return Ok(());
    }
    fs::create_dir_all(dir).map_err(|e| format!("Cannot create backup folder: {e}"))?;
    let stem = src.file_stem().and_then(|s| s.to_str()).unwrap_or("config").trim_start_matches('.');
    let ts = chrono::Local::now().format("%Y%m%d-%H%M%S%.3f");
    let ext = if src.extension().is_some_and(|x| x == "toml") { "toml" } else { "json" };
    let dest = dir.join(format!("{stem}.{ts}.{ext}"));
    fs::copy(src, &dest).map_err(|e| format!("Backup failed, nothing was changed: {e}"))?;
    if let Ok(mut list) = list_backups_in(dir) {
        for old in list.split_off(MAX_BACKUPS.min(list.len())) {
            let _ = fs::remove_file(dir.join(old.file_name));
        }
    }
    Ok(())
}

/// Backups in `dir`, newest first (timestamped names sort chronologically).
fn list_backups_in(dir: &Path) -> Res<Vec<BackupInfo>> {
    let rd = match fs::read_dir(dir) {
        Ok(rd) => rd,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(vec![]),
        Err(e) => return Err(e.to_string()),
    };
    let mut out: Vec<BackupInfo> = rd
        .filter_map(|e| e.ok())
        .filter(|e| e.path().extension().is_some_and(|x| x == "json" || x == "toml"))
        .filter_map(|e| {
            let meta = e.metadata().ok()?;
            Some(BackupInfo {
                file_name: e.file_name().to_string_lossy().into_owned(),
                size: meta.len(),
                modified_ms: meta.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis(),
            })
        })
        .collect();
    out.sort_by(|a, b| b.file_name.cmp(&a.file_name));
    Ok(out)
}

fn get_at<'a>(root: &'a Map<String, Value>, path: &[String]) -> Option<&'a Value> {
    let (last, parents) = path.split_last()?;
    let mut cur = root;
    for key in parents {
        cur = cur.get(key)?.as_object()?;
    }
    cur.get(last)
}

/// Sets the value at `path`, creating missing parent objects. Refuses to replace a
/// parent that exists but isn't an object, so we never destroy data we don't own.
fn set_at(root: &mut Map<String, Value>, path: &[String], value: Value) -> Res<()> {
    let (last, parents) = path.split_last().ok_or("Empty JSON path")?;
    let mut cur = root;
    for key in parents {
        let next = cur.entry(key.clone()).or_insert_with(|| Value::Object(Map::new()));
        cur = next
            .as_object_mut()
            .ok_or_else(|| format!("\"{key}\" in the config file is not an object; nothing was changed"))?;
    }
    cur.insert(last.clone(), value);
    Ok(())
}

fn read_json_object(path: &Path, what: &str) -> Res<Map<String, Value>> {
    let text = match fs::read_to_string(path) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Map::new()),
        Err(e) => return Err(format!("{what} could not be read: {e}")),
    };
    if text.trim().is_empty() {
        return Ok(Map::new());
    }
    match serde_json::from_str::<Value>(&text) {
        Ok(Value::Object(m)) => Ok(m),
        Ok(_) => Err(format!("{what} must contain a JSON object at the top level")),
        Err(e) => Err(format!(
            "{what} is not valid JSON (line {}, column {}): {e}. Fix it or restore a backup; nothing was changed.",
            e.line(),
            e.column()
        )),
    }
}

/// Write to a temp file in the same folder, fsync, then rename over the target, so the
/// target is either the old file or the complete new one — never half-written.
pub fn atomic_write_json(path: &Path, value: &Value) -> Res<()> {
    let mut text = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
    // Match the existing file's ending (Claude Code writes ~/.claude.json without one).
    let had_newline = fs::read(path).map(|b| b.last() == Some(&b'\n')).unwrap_or(true);
    if had_newline {
        text.push('\n');
    }
    atomic_write_text(path, &text)
}

/// Atomic write of ready-made text (see `atomic_write_json`).
fn atomic_write_text(path: &Path, text: &str) -> Res<()> {
    let dir = path.parent().ok_or("Config path has no parent folder")?;
    fs::create_dir_all(dir).map_err(|e| format!("Cannot create folder {}: {e}", dir.display()))?;
    let file_name = path.file_name().and_then(|s| s.to_str()).unwrap_or("config.json");
    let tmp = dir.join(format!(".{file_name}.tmp-{}", std::process::id()));
    let result = (|| -> std::io::Result<()> {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(text.as_bytes())?;
        f.sync_all()?;
        #[cfg(unix)]
        if let Ok(meta) = fs::metadata(path) {
            fs::set_permissions(&tmp, meta.permissions())?;
        }
        fs::rename(&tmp, path)
    })();
    if let Err(e) = result {
        let _ = fs::remove_file(&tmp);
        return Err(format!("Could not write {}: {e}", path.display()));
    }
    Ok(())
}

fn read_toml_object(path: &Path, what: &str) -> Res<Map<String, Value>> {
    let text = match fs::read_to_string(path) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Map::new()),
        Err(e) => return Err(format!("{what} could not be read: {e}")),
    };
    match toml::from_str::<Value>(&text) {
        Ok(Value::Object(m)) => Ok(m),
        Ok(_) => Ok(Map::new()),
        Err(e) => Err(format!("{what} is not valid TOML: {}. Fix it or restore a backup; nothing was changed.", e.message())),
    }
}

/// Rewrites only the `[<key>.<name>]` tables that changed, keeping the rest of the file
/// (other settings, comments, formatting, untouched servers) byte for byte.
fn write_toml_servers(path: &Path, servers_path: &[String], before: &Map<String, Value>, after: &Map<String, Value>) -> Res<()> {
    let [key] = servers_path else { return Err("Nested server paths aren't supported in TOML files".into()) };
    let text = match fs::read_to_string(path) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(e) => return Err(format!("Config file could not be read: {e}")),
    };
    let mut doc: toml_edit::DocumentMut =
        text.parse().map_err(|e| format!("Config file is not valid TOML: {e}. Nothing was changed."))?;
    let item = doc.entry(key).or_insert_with(|| {
        let mut t = toml_edit::Table::new();
        t.set_implicit(true); // only the [mcp_servers.<name>] headers, no bare [mcp_servers]
        toml_edit::Item::Table(t)
    });
    let table = item.as_table_mut().ok_or_else(|| {
        format!("\"{key}\" in the config file is written in a style MCPyoyo can't edit safely; nothing was changed")
    })?;
    let gone: Vec<String> = table.iter().map(|(k, _)| k.to_string()).filter(|k| !after.contains_key(k)).collect();
    for k in gone {
        table.remove(&k);
    }
    for (name, entry) in after {
        if before.get(name) == Some(entry) && table.contains_key(name) {
            continue; // unchanged: keep its exact formatting
        }
        let obj = entry.as_object().ok_or("A server entry must be an object")?;
        let mut t = toml_edit::Table::new();
        for (k, v) in obj {
            if let Some(v) = json_to_toml(v) {
                t.insert(k, toml_edit::Item::Value(v));
            }
        }
        table.insert(name, toml_edit::Item::Table(t));
    }
    atomic_write_text(path, &doc.to_string())
}

fn json_to_toml(v: &Value) -> Option<toml_edit::Value> {
    Some(match v {
        Value::Null => return None,
        Value::Bool(b) => (*b).into(),
        Value::Number(n) => match n.as_i64() {
            Some(i) => i.into(),
            None => n.as_f64()?.into(),
        },
        Value::String(s) => s.as_str().into(),
        Value::Array(a) => toml_edit::Value::Array(a.iter().filter_map(json_to_toml).collect()),
        Value::Object(m) => {
            let mut t = toml_edit::InlineTable::new();
            for (k, v) in m {
                if let Some(v) = json_to_toml(v) {
                    t.insert(k, v);
                }
            }
            toml_edit::Value::InlineTable(t)
        }
    })
}

fn validate_name(name: &str) -> Res<&str> {
    let n = name.trim();
    if n.is_empty() {
        return Err("Server name cannot be empty".into());
    }
    if n.len() > 100 || n.chars().any(|c| c.is_control() || c == '/' || c == '\\') {
        return Err(format!("\"{n}\" is not a valid server name (no slashes or control characters, max 100)"));
    }
    Ok(n)
}

fn validate_entry(entry: &Value) -> Res<()> {
    let obj = entry.as_object().ok_or("Server entry must be a JSON object")?;
    let has_command = obj.get("command").is_some_and(|c| c.as_str().is_some_and(|s| !s.trim().is_empty()));
    // "httpUrl" is Gemini CLI's name for a Streamable HTTP endpoint.
    let has_url = ["url", "httpUrl", "serverUrl"]
        .iter()
        .any(|k| obj.get(*k).is_some_and(|c| c.as_str().is_some_and(|s| !s.trim().is_empty())));
    if !has_command && !has_url {
        return Err("Server entry needs a \"command\" (local server) or a \"url\" (remote server)".into());
    }
    if let Some(args) = obj.get("args") {
        if !args.as_array().is_some_and(|a| a.iter().all(Value::is_string)) {
            return Err("\"args\" must be a list of strings".into());
        }
    }
    if let Some(env) = obj.get("env") {
        if !env.as_object().is_some_and(|m| m.values().all(Value::is_string)) {
            return Err("\"env\" must map names to string values".into());
        }
    }
    Ok(())
}

/// Replace `old` with `new`→`entry`, keeping the item's position.
fn replace_key(map: Map<String, Value>, old: &str, new: &str, entry: Value) -> Map<String, Value> {
    let mut entry = Some(entry);
    map.into_iter()
        .map(|(k, v)| if k == old { (new.to_string(), entry.take().unwrap()) } else { (k, v) })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn mgr(dir: &Path) -> ConfigManager {
        ConfigManager {
            config_path: dir.join("claude/claude_desktop_config.json"),
            store_path: dir.join("app/disabled/claude-desktop.json"),
            backup_dir: dir.join("app/backups/claude-desktop"),
            servers_path: vec!["mcpServers".into()],
            disabled_list: None,
            restore_mcp_only: false,
        }
    }

    fn write(m: &ConfigManager, v: Value) {
        fs::create_dir_all(m.config_path.parent().unwrap()).unwrap();
        fs::write(&m.config_path, serde_json::to_string_pretty(&v).unwrap()).unwrap();
    }

    fn read(m: &ConfigManager) -> Value {
        serde_json::from_str(&fs::read_to_string(&m.config_path).unwrap()).unwrap()
    }

    fn sample() -> Value {
        json!({
            "globalShortcut": "Cmd+Space",
            "mcpServers": {
                "zeta": {"command": "npx", "args": ["-y", "z"]},
                "alpha": {"command": "uvx", "args": ["a"], "env": {"API_KEY": "secret"}}
            },
            "preferences": {"x": 1}
        })
    }

    #[test]
    fn missing_config_is_empty() {
        let d = tempfile::tempdir().unwrap();
        assert!(mgr(d.path()).list().unwrap().is_empty());
    }

    #[test]
    fn invalid_json_errors_and_is_not_overwritten() {
        let d = tempfile::tempdir().unwrap();
        let m = mgr(d.path());
        fs::create_dir_all(m.config_path.parent().unwrap()).unwrap();
        fs::write(&m.config_path, "{ broken").unwrap();
        assert!(m.list().unwrap_err().contains("not valid JSON"));
        assert!(m.save_server(None, "x", json!({"command": "a"})).is_err());
        assert_eq!(fs::read_to_string(&m.config_path).unwrap(), "{ broken");
    }

    #[test]
    fn toggle_round_trip_preserves_other_keys_and_order() {
        let d = tempfile::tempdir().unwrap();
        let m = mgr(d.path());
        write(&m, sample());

        m.set_enabled("alpha", false).unwrap();
        let cfg = read(&m);
        assert!(cfg["mcpServers"].get("alpha").is_none());
        assert_eq!(cfg["globalShortcut"], "Cmd+Space");
        assert_eq!(cfg["preferences"]["x"], 1);
        let list = m.list().unwrap();
        assert_eq!(list.iter().find(|s| s.name == "alpha").unwrap().enabled, false);
        assert_eq!(list.iter().find(|s| s.name == "alpha").unwrap().entry["env"]["API_KEY"], "secret");

        m.set_enabled("alpha", true).unwrap();
        let cfg = read(&m);
        assert_eq!(cfg["mcpServers"]["alpha"]["env"]["API_KEY"], "secret");
        let top: Vec<_> = cfg.as_object().unwrap().keys().cloned().collect();
        assert_eq!(top, ["globalShortcut", "mcpServers", "preferences"]);
        assert!(m.list().unwrap().iter().all(|s| s.enabled));
    }

    #[test]
    fn enable_conflict_with_manual_entry_keeps_config() {
        let d = tempfile::tempdir().unwrap();
        let m = mgr(d.path());
        write(&m, sample());
        m.set_enabled("zeta", false).unwrap();
        // user re-adds "zeta" by hand
        let mut cfg = read(&m);
        cfg["mcpServers"]["zeta"] = json!({"command": "manual"});
        write(&m, cfg);
        m.set_enabled("zeta", true).unwrap();
        assert_eq!(read(&m)["mcpServers"]["zeta"]["command"], "manual");
        assert_eq!(m.list().unwrap().len(), 2);
    }

    #[test]
    fn save_add_edit_rename_and_duplicates() {
        let d = tempfile::tempdir().unwrap();
        let m = mgr(d.path());
        write(&m, sample());
        m.save_server(None, "new", json!({"command": "node", "args": ["x.js"]})).unwrap();
        assert!(m.save_server(None, "new", json!({"command": "node"})).unwrap_err().contains("already exists"));
        assert!(m.save_server(None, "bad", json!({"args": []})).is_err());
        assert!(m.save_server(None, "bad", json!({"command": "x", "env": {"A": 1}})).is_err());

        // rename keeps position
        m.save_server(Some("zeta"), "zeta2", json!({"command": "npx"})).unwrap();
        let keys: Vec<_> = read(&m)["mcpServers"].as_object().unwrap().keys().cloned().collect();
        assert_eq!(keys, ["zeta2", "alpha", "new"]);

        // editing a disabled server edits the store, not the config
        m.set_enabled("alpha", false).unwrap();
        m.save_server(Some("alpha"), "alpha", json!({"command": "uvx", "args": ["b"]})).unwrap();
        assert!(read(&m)["mcpServers"].get("alpha").is_none());
        let a = m.list().unwrap().into_iter().find(|s| s.name == "alpha").unwrap();
        assert!(!a.enabled);
        assert_eq!(a.entry["args"][0], "b");
    }

    #[test]
    fn delete_from_either_place() {
        let d = tempfile::tempdir().unwrap();
        let m = mgr(d.path());
        write(&m, sample());
        m.set_enabled("alpha", false).unwrap();
        m.delete("alpha").unwrap();
        m.delete("zeta").unwrap();
        assert!(m.list().unwrap().is_empty());
        assert!(m.delete("zeta").is_err());
    }

    #[test]
    fn import_skips_conflicts_and_invalid() {
        let d = tempfile::tempdir().unwrap();
        let m = mgr(d.path());
        write(&m, sample());
        let incoming = json!({"alpha": {"command": "x"}, "b": {"command": "y"}, "c": {"nope": 1}});
        let r = m.import(incoming.as_object().unwrap().clone()).unwrap();
        assert_eq!(r.iter().filter(|r| r.ok).count(), 1);
        assert_eq!(read(&m)["mcpServers"]["b"]["command"], "y");
    }

    #[test]
    fn backups_created_and_restorable() {
        let d = tempfile::tempdir().unwrap();
        let m = mgr(d.path());
        write(&m, sample());
        m.delete("zeta").unwrap();
        let b = m.list_backups().unwrap();
        assert_eq!(b.len(), 1);
        m.restore_backup(&b[0].file_name).unwrap();
        assert!(read(&m)["mcpServers"].get("zeta").is_some());
        assert!(m.restore_backup("../etc/passwd").is_err());
    }

    fn local_scope(dir: &Path, project: &str) -> ConfigManager {
        ConfigManager {
            config_path: dir.join("home/.claude.json"),
            store_path: dir.join("app/disabled/cc-local.json"),
            backup_dir: dir.join("app/backups/cc"),
            servers_path: vec!["projects".into(), project.into(), "mcpServers".into()],
            disabled_list: None,
            restore_mcp_only: true,
        }
    }

    #[test]
    fn nested_path_keeps_other_project_data() {
        let d = tempfile::tempdir().unwrap();
        let m = local_scope(d.path(), "/work/site");
        write(&m, json!({
            "numStartups": 12,
            "projects": {
                "/work/site": {"allowedTools": ["Bash"], "hasTrustDialogAccepted": true},
                "/other": {"mcpServers": {"keep": {"command": "x"}}}
            }
        }));
        m.save_server(None, "wp", json!({"type": "http", "url": "https://s.test/mcp", "headers": {"Authorization": "Basic x"}})).unwrap();
        let cfg = read(&m);
        assert_eq!(cfg["projects"]["/work/site"]["mcpServers"]["wp"]["type"], "http");
        assert_eq!(cfg["projects"]["/work/site"]["allowedTools"][0], "Bash");
        assert_eq!(cfg["projects"]["/other"]["mcpServers"]["keep"]["command"], "x");
        assert_eq!(cfg["numStartups"], 12);
        m.set_enabled("wp", false).unwrap();
        assert!(read(&m)["projects"]["/work/site"]["mcpServers"].get("wp").is_none());
        m.set_enabled("wp", true).unwrap();
        assert_eq!(m.list().unwrap()[0].enabled, true);

        // A brand-new project path is created.
        let n = local_scope(d.path(), "/new/project");
        n.save_server(None, "a", json!({"command": "npx"})).unwrap();
        assert_eq!(read(&n)["projects"]["/new/project"]["mcpServers"]["a"]["command"], "npx");
    }

    #[test]
    fn restore_mcp_only_keeps_other_state() {
        let d = tempfile::tempdir().unwrap();
        let m = local_scope(d.path(), "/p");
        write(&m, json!({"numStartups": 1, "projects": {"/p": {"history": ["old"]}}}));
        m.save_server(None, "a", json!({"command": "x"})).unwrap(); // backup #1: no servers
        // Claude Code keeps working: other state changes, and another server is added.
        let mut cfg = read(&m);
        cfg["numStartups"] = json!(5);
        cfg["projects"]["/p"]["history"] = json!(["old", "new"]);
        write(&m, cfg);
        m.save_server(None, "b", json!({"command": "y"})).unwrap();
        let oldest = m.list_backups().unwrap().last().unwrap().file_name.clone();
        m.restore_backup(&oldest).unwrap();
        let cfg = read(&m);
        assert!(cfg["projects"]["/p"].get("mcpServers").is_none(), "MCP settings restored");
        assert_eq!(cfg["numStartups"], 5, "other state kept");
        assert_eq!(cfg["projects"]["/p"]["history"], json!(["old", "new"]));
    }

    #[test]
    fn vscode_servers_key_and_inputs() {
        let d = tempfile::tempdir().unwrap();
        let m = ConfigManager {
            config_path: d.path().join("Code/User/mcp.json"),
            store_path: d.path().join("app/disabled/vscode.json"),
            backup_dir: d.path().join("app/backups/vscode"),
            servers_path: vec!["servers".into()],
            disabled_list: None,
            restore_mcp_only: false,
        };
        write(&m, json!({"inputs": [{"id": "gh", "type": "promptString", "password": true}], "servers": {}}));
        m.save_server(None, "github", json!({"type": "stdio", "command": "npx", "env": {"TOKEN": "${input:gh}"}})).unwrap();
        let added = m
            .add_inputs(vec![json!({"id": "gh", "type": "promptString"}), json!({"id": "wp", "type": "promptString", "password": true})])
            .unwrap();
        assert_eq!(added, 1);
        let cfg = read(&m);
        assert_eq!(cfg["inputs"].as_array().unwrap().len(), 2);
        assert_eq!(cfg["servers"]["github"]["env"]["TOKEN"], "${input:gh}");
        assert!(cfg.get("mcpServers").is_none());
        m.set_enabled("github", false).unwrap();
        assert!(read(&m)["servers"].get("github").is_none());
        assert_eq!(read(&m)["inputs"].as_array().unwrap().len(), 2, "inputs kept");
    }

    #[test]
    fn gemini_excluded_list_in_same_file() {
        let d = tempfile::tempdir().unwrap();
        let file = d.path().join("home/.gemini/settings.json");
        let m = ConfigManager {
            config_path: file.clone(),
            store_path: d.path().join("app/disabled/gemini.json"),
            backup_dir: d.path().join("app/backups/gemini"),
            servers_path: vec!["mcpServers".into()],
            disabled_list: Some(DisabledList {
                file: file.clone(),
                path: vec!["mcp".into(), "excluded".into()],
                backup_dir: d.path().join("app/backups/gemini"),
            }),
            restore_mcp_only: false,
        };
        write(&m, json!({"theme": "Dracula", "mcp": {"allowed": ["wp"]}, "mcpServers": {}}));
        m.save_server(None, "wp", json!({"httpUrl": "https://s.test/mcp", "headers": {"Authorization": "Basic x"}})).unwrap();
        m.set_enabled("wp", false).unwrap();
        let cfg = read(&m);
        assert_eq!(cfg["mcp"]["excluded"], json!(["wp"]), "uses Gemini's own list");
        assert_eq!(cfg["mcp"]["allowed"], json!(["wp"]), "other mcp settings kept");
        assert_eq!(cfg["mcpServers"]["wp"]["httpUrl"], "https://s.test/mcp", "entry stays in place");
        assert_eq!(cfg["theme"], "Dracula");
        assert!(!m.list().unwrap()[0].enabled);
        m.set_enabled("wp", true).unwrap();
        assert_eq!(read(&m)["mcp"]["excluded"], json!([]));
        assert!(m.list().unwrap()[0].enabled);
    }

    #[test]
    fn refuses_to_overwrite_non_object_parent() {
        let d = tempfile::tempdir().unwrap();
        let m = local_scope(d.path(), "/p");
        write(&m, json!({"projects": "weird"}));
        assert!(m.save_server(None, "a", json!({"command": "x"})).is_err());
        assert_eq!(read(&m)["projects"], "weird");
    }

    #[test]
    fn disabled_list_mode_for_shared_mcp_json() {
        let d = tempfile::tempdir().unwrap();
        let settings = d.path().join("home/.claude.json");
        let m = ConfigManager {
            config_path: d.path().join("repo/.mcp.json"),
            store_path: d.path().join("app/unused.json"),
            backup_dir: d.path().join("app/backups/cc-project"),
            servers_path: vec!["mcpServers".into()],
            disabled_list: Some(DisabledList {
                file: settings.clone(),
                path: vec!["projects".into(), "/repo".into(), "disabledMcpjsonServers".into()],
                backup_dir: d.path().join("app/backups/cc"),
            }),
            restore_mcp_only: false,
        };
        write(&m, json!({"mcpServers": {"forms": {"type": "http", "url": "https://s.test/mcp"}}}));
        fs::create_dir_all(settings.parent().unwrap()).unwrap();
        fs::write(&settings, r#"{"projects": {"/repo": {"enabledMcpjsonServers": []}}, "x": 1}"#).unwrap();
        let shared_before = fs::read_to_string(&m.config_path).unwrap();

        m.set_enabled("forms", false).unwrap();
        assert_eq!(fs::read_to_string(&m.config_path).unwrap(), shared_before, "shared file untouched");
        let s: Value = serde_json::from_str(&fs::read_to_string(&settings).unwrap()).unwrap();
        assert_eq!(s["projects"]["/repo"]["disabledMcpjsonServers"], json!(["forms"]));
        assert_eq!(s["x"], 1);
        assert!(!m.list().unwrap()[0].enabled);

        m.save_server(Some("forms"), "forms2", json!({"type": "http", "url": "https://s.test/mcp"})).unwrap();
        let s: Value = serde_json::from_str(&fs::read_to_string(&settings).unwrap()).unwrap();
        assert_eq!(s["projects"]["/repo"]["disabledMcpjsonServers"], json!(["forms2"]), "rename keeps it off");

        m.set_enabled("forms2", true).unwrap();
        assert!(m.list().unwrap()[0].enabled);
        m.delete("forms2").unwrap();
        assert!(m.list().unwrap().is_empty());
    }

    /// Run with MCPSB_FIDELITY_FILE=/path/to/a/COPY/of/.claude.json to check that adding and
    /// removing a server leaves everything else in a real file identical.
    #[test]
    fn fidelity_on_real_file_copy() {
        let Ok(src) = std::env::var("MCPSB_FIDELITY_FILE") else { return };
        let d = tempfile::tempdir().unwrap();
        let original = fs::read_to_string(&src).unwrap();
        let m = local_scope(d.path(), "/fidelity/test");
        fs::create_dir_all(m.config_path.parent().unwrap()).unwrap();
        fs::write(&m.config_path, &original).unwrap();
        m.save_server(None, "probe", json!({"command": "x"})).unwrap();
        m.delete("probe").unwrap();
        let mut after: Value = read(&m);
        // Our only change: the empty project entry we created.
        after["projects"].as_object_mut().unwrap().shift_remove("/fidelity/test");
        let before: Value = serde_json::from_str(&original).unwrap();
        assert_eq!(after, before, "values changed");
        let text_after = serde_json::to_string_pretty(&after).unwrap();
        let text_before = serde_json::to_string_pretty(&before).unwrap();
        assert_eq!(text_after, text_before);
        // Byte-exact: write the cleaned value back the way we write files and compare.
        atomic_write_json(&m.config_path, &after).unwrap();
        assert_eq!(fs::read_to_string(&m.config_path).unwrap(), original, "bytes differ");
        println!("FIDELITY: byte-identical");
    }

    #[test]
    fn codex_toml_keeps_everything_else() {
        let dir = tempfile::tempdir().unwrap();
        let m = ConfigManager {
            config_path: dir.path().join("config.toml"),
            store_path: dir.path().join("store.json"),
            backup_dir: dir.path().join("backups"),
            servers_path: vec!["mcp_servers".into()],
            disabled_list: None,
            restore_mcp_only: false,
        };
        let original = "# my codex settings\nmodel = \"gpt-5\"  # keep this comment\n\n[mcp_servers.docs]\ncommand = \"npx\"\nargs = [\"-y\", \"docs-mcp\"]\nenv = { API_KEY = \"abc\" }\n\n[profiles.fast]\nmodel = \"gpt-5-mini\"\n";
        fs::write(&m.config_path, original).unwrap();

        let list = m.list().unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].entry["env"]["API_KEY"], "abc");

        // add a remote server, then turn it off and on again
        m.save_server(None, "site", json!({"url": "https://x.test/mcp", "http_headers": {"Authorization": "Basic zz"}})).unwrap();
        let text = fs::read_to_string(&m.config_path).unwrap();
        assert!(text.starts_with("# my codex settings\nmodel = \"gpt-5\"  # keep this comment\n"), "{text}");
        assert!(text.contains("[profiles.fast]") && text.contains("[mcp_servers.site]"), "{text}");
        assert!(text.contains("args = [\"-y\", \"docs-mcp\"]"), "untouched server keeps its formatting: {text}");

        m.set_enabled("site", false).unwrap();
        m.set_enabled("docs", false).unwrap();
        let off = fs::read_to_string(&m.config_path).unwrap();
        assert!(!off.contains("mcp_servers.site") && !off.contains("docs-mcp"), "{off}");
        assert!(off.contains("[profiles.fast]") && off.contains("# keep this comment"), "{off}");

        m.set_enabled("docs", true).unwrap();
        m.set_enabled("site", true).unwrap();
        let back = m.list().unwrap();
        assert!(back.iter().all(|s| s.enabled) && back.len() == 2);
        assert_eq!(back.iter().find(|s| s.name == "site").unwrap().entry["http_headers"]["Authorization"], "Basic zz");

        // backups are .toml and restorable
        let b = m.list_backups().unwrap();
        assert!(b[0].file_name.ends_with(".toml"));
        m.restore_backup(&b.last().unwrap().file_name).unwrap();
        assert_eq!(fs::read_to_string(&m.config_path).unwrap(), original);

        // a broken file is never overwritten
        fs::write(&m.config_path, "model = \"x\"\n[mcp_servers.bad\n").unwrap();
        assert!(m.list().is_err());
        assert!(m.save_server(None, "z", json!({"command": "x"})).is_err());
        assert_eq!(fs::read_to_string(&m.config_path).unwrap(), "model = \"x\"\n[mcp_servers.bad\n");
    }

    #[test]
    fn creates_config_when_missing() {
        let d = tempfile::tempdir().unwrap();
        let m = mgr(d.path());
        m.save_server(None, "fs", json!({"command": "npx"})).unwrap();
        assert_eq!(read(&m)["mcpServers"]["fs"]["command"], "npx");
        assert!(m.list_backups().unwrap().is_empty());
    }
}
