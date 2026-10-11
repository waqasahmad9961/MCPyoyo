//! App settings (app-data/settings.json). Holds the user's permission for each client:
//! we never read or change a client's config until the user has allowed it.

use serde_json::{Map, Value};
use std::path::{Path, PathBuf};

fn path(data_dir: &Path) -> PathBuf {
    data_dir.join("settings.json")
}

fn read(data_dir: &Path) -> Map<String, Value> {
    std::fs::read_to_string(path(data_dir))
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default()
}

pub fn access_granted(data_dir: &Path, client: &str) -> bool {
    read(data_dir)
        .get("access")
        .and_then(|a| a.get(client))
        .and_then(Value::as_bool)
        .unwrap_or(false)
}

pub fn set_access(data_dir: &Path, client: &str, allowed: bool) -> Result<(), String> {
    let mut root = read(data_dir);
    let access = root.entry("access").or_insert_with(|| Value::Object(Map::new()));
    if !access.is_object() {
        *access = Value::Object(Map::new());
    }
    access.as_object_mut().unwrap().insert(client.into(), Value::Bool(allowed));
    crate::config::atomic_write_json(&path(data_dir), &Value::Object(root))
}

/// Project folders the user chose for an app (Cursor and VS Code don't keep a list).
pub fn projects(data_dir: &Path, app: &str) -> Vec<String> {
    read(data_dir)
        .get("projects")
        .and_then(|p| p.get(app))
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect())
        .unwrap_or_default()
}

pub fn set_projects(data_dir: &Path, app: &str, list: Vec<String>) -> Result<(), String> {
    let mut root = read(data_dir);
    let projects = root.entry("projects").or_insert_with(|| Value::Object(Map::new()));
    if !projects.is_object() {
        *projects = Value::Object(Map::new());
    }
    projects
        .as_object_mut()
        .unwrap()
        .insert(app.into(), Value::Array(list.into_iter().map(Value::String).collect()));
    crate::config::atomic_write_json(&path(data_dir), &Value::Object(root))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn access_defaults_off_and_persists() {
        let d = tempfile::tempdir().unwrap();
        assert!(!access_granted(d.path(), "claude-desktop"));
        set_access(d.path(), "claude-desktop", true).unwrap();
        assert!(access_granted(d.path(), "claude-desktop"));
        assert!(!access_granted(d.path(), "cursor"));
        set_access(d.path(), "claude-desktop", false).unwrap();
        assert!(!access_granted(d.path(), "claude-desktop"));
        set_projects(d.path(), "cursor", vec!["/a".into(), "/b".into()]).unwrap();
        assert_eq!(projects(d.path(), "cursor"), ["/a", "/b"]);
        assert!(projects(d.path(), "vscode").is_empty());
        assert!(!access_granted(d.path(), "claude-desktop"), "projects don't touch access");
    }
}
