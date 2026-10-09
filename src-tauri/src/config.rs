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
    /// Key that holds the server map ("mcpServers" for Claude; "servers" for VS Code).
    pub servers_key: String,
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
        read_json_object(&self.config_path, "Config file")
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
        match root.get(&self.servers_key) {
            None | Some(Value::Null) => Ok(Map::new()),
            Some(Value::Object(m)) => Ok(m.clone()),
            Some(_) => Err(format!("\"{}\" in the config file is not an object", self.servers_key)),
        }
    }

    pub fn list(&self) -> Res<Vec<ServerInfo>> {
        let root = self.read_config()?;
        let enabled = self.servers_of(&root)?;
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
        root.insert(self.servers_key.clone(), Value::Object(servers));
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
                self.write_config(root, servers)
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
        Ok(())
    }

    // ---------- backups ----------

    fn backup_current(&self) -> Res<()> {
        if !self.config_path.exists() {
            return Ok(());
        }
        fs::create_dir_all(&self.backup_dir).map_err(|e| format!("Cannot create backup folder: {e}"))?;
        let stem = self.config_path.file_stem().and_then(|s| s.to_str()).unwrap_or("config");
        let ts = chrono::Local::now().format("%Y%m%d-%H%M%S%.3f");
        let dest = self.backup_dir.join(format!("{stem}.{ts}.json"));
        fs::copy(&self.config_path, &dest).map_err(|e| format!("Backup failed, nothing was changed: {e}"))?;
        self.prune_backups();
        Ok(())
    }

    fn prune_backups(&self) {
        if let Ok(mut list) = self.list_backups() {
            for old in list.split_off(MAX_BACKUPS.min(list.len())) {
                let _ = fs::remove_file(self.backup_dir.join(old.file_name));
            }
        }
    }

    /// Newest first.
    pub fn list_backups(&self) -> Res<Vec<BackupInfo>> {
        let rd = match fs::read_dir(&self.backup_dir) {
            Ok(rd) => rd,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(vec![]),
            Err(e) => return Err(e.to_string()),
        };
        let mut out: Vec<BackupInfo> = rd
            .filter_map(|e| e.ok())
            .filter(|e| e.path().extension().is_some_and(|x| x == "json"))
            .filter_map(|e| {
                let meta = e.metadata().ok()?;
                Some(BackupInfo {
                    file_name: e.file_name().to_string_lossy().into_owned(),
                    size: meta.len(),
                    modified_ms: meta
                        .modified()
                        .ok()?
                        .duration_since(std::time::UNIX_EPOCH)
                        .ok()?
                        .as_millis(),
                })
            })
            .collect();
        // Timestamped names sort chronologically.
        out.sort_by(|a, b| b.file_name.cmp(&a.file_name));
        Ok(out)
    }

    pub fn restore_backup(&self, file_name: &str) -> Res<()> {
        if file_name.contains(['/', '\\']) || file_name.starts_with('.') {
            return Err("Invalid backup name".into());
        }
        let src = self.backup_dir.join(file_name);
        if !src.is_file() {
            return Err("Backup not found".into());
        }
        let parsed = read_json_object(&src, "Backup")?;
        self.backup_current()?;
        atomic_write_json(&self.config_path, &Value::Object(parsed))
    }
}

// ---------- helpers ----------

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
    let dir = path.parent().ok_or("Config path has no parent folder")?;
    fs::create_dir_all(dir).map_err(|e| format!("Cannot create folder {}: {e}", dir.display()))?;
    let mut text = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
    text.push('\n');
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
    let has_url = obj.get("url").is_some_and(|c| c.as_str().is_some_and(|s| !s.trim().is_empty()));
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
            servers_key: "mcpServers".into(),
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

    #[test]
    fn creates_config_when_missing() {
        let d = tempfile::tempdir().unwrap();
        let m = mgr(d.path());
        m.save_server(None, "fs", json!({"command": "npx"})).unwrap();
        assert_eq!(read(&m)["mcpServers"]["fs"]["command"], "npx");
        assert!(m.list_backups().unwrap().is_empty());
    }
}
