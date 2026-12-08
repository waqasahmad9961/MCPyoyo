mod config;
mod probe;
mod settings;
mod system;

use config::{BackupInfo, ConfigManager, ImportResult, ServerInfo};
use serde::Serialize;
use serde_json::{Map, Value};
use tauri::{AppHandle, Manager};

type Res<T> = Result<T, String>;

pub const ACCESS_DENIED: &str = "ACCESS_NOT_GRANTED";

fn data_dir(app: &AppHandle) -> Res<std::path::PathBuf> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}

/// Client ids:
/// - "claude-desktop"
/// - "claude-code" (user scope: all projects)
/// - "claude-code:local:<abs project path>" (private to you, in ~/.claude.json)
/// - "claude-code:project:<abs project path>" (shared `.mcp.json` in the project)
/// - "cursor" (~/.cursor/mcp.json), "cursor:project:<path>" (<path>/.cursor/mcp.json)
/// - "vscode" (user mcp.json, key "servers"), "vscode:project:<path>" (<path>/.vscode/mcp.json)
/// - "gemini" (~/.gemini/settings.json), "gemini:project:<path>" (<path>/.gemini/settings.json)
/// - "codex" (~/.codex/config.toml, TOML, table "mcp_servers"; shared by the Codex app, CLI and IDE extension)
///
/// Permission is per app ("claude-code" covers all its scopes). Test mode keeps its own
/// permission, store and backups, so test data never mixes with the real config and
/// allowing the test copy doesn't count as allowing the real file.
fn slot(client: &str) -> String {
    let app = client.split(':').next().unwrap_or(client);
    if system::is_test_mode() { format!("{app}-test") } else { app.to_string() }
}

/// Splits "claude-code:local:/path" into ("local", "/path"), checking the path.
fn code_scope(client: &str) -> Res<(&str, &str)> {
    let rest = client.split_once(':').map(|(_, r)| r).ok_or("Unknown client")?;
    let (scope, path) = rest.split_once(':').ok_or("Missing project path")?;
    if !std::path::Path::new(path).is_absolute() || path.contains("..") {
        return Err(format!("Invalid project path \"{path}\""));
    }
    if scope == "project" && !system::is_test_mode() && !std::path::Path::new(path).is_dir() {
        return Err(format!("The project folder {path} doesn't exist anymore"));
    }
    Ok((scope, path))
}

/// Like `manager_unchecked`, but refuses until the user has allowed access to this client.
fn manager(app: &AppHandle, client: &str) -> Res<ConfigManager> {
    if !settings::access_granted(&data_dir(app)?, &slot(client)) {
        return Err(ACCESS_DENIED.into());
    }
    manager_unchecked(app, client)
}

/// The project file each app reads, relative to the project folder.
fn project_rel(app: &str) -> Option<&'static str> {
    match app {
        "claude-code" => Some(".mcp.json"),
        "cursor" => Some(".cursor/mcp.json"),
        "vscode" => Some(".vscode/mcp.json"),
        "gemini" => Some(".gemini/settings.json"),
        _ => None,
    }
}

/// Supported clients.
fn manager_unchecked(app: &AppHandle, client: &str) -> Res<ConfigManager> {
    let data = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let slot = slot(client);
    let s = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();
    match client {
        "claude-desktop" => Ok(ConfigManager {
            config_path: system::claude_desktop_config_path(),
            store_path: data.join("disabled").join(format!("{slot}.json")),
            backup_dir: data.join("backups").join(&slot),
            servers_path: s(&["mcpServers"]),
            disabled_list: None,
            restore_mcp_only: false,
        }),
        "claude-code" => Ok(ConfigManager {
            config_path: system::claude_code_config_path(),
            store_path: data.join("disabled").join(format!("{slot}-user.json")),
            backup_dir: data.join("backups").join(&slot),
            servers_path: s(&["mcpServers"]),
            disabled_list: None,
            restore_mcp_only: true,
        }),
        c if c.starts_with("claude-code:") => {
            let (scope, path) = code_scope(c)?;
            let id = system::short_hash(path);
            match scope {
                "local" => Ok(ConfigManager {
                    config_path: system::claude_code_config_path(),
                    store_path: data.join("disabled").join(format!("{slot}-local-{id}.json")),
                    backup_dir: data.join("backups").join(&slot),
                    servers_path: s(&["projects", path, "mcpServers"]),
                    disabled_list: None,
                    restore_mcp_only: true,
                }),
                "project" => Ok(ConfigManager {
                    config_path: system::project_mcp_json(path),
                    store_path: data.join("disabled").join(format!("{slot}-project-{id}.json")),
                    backup_dir: data.join("backups").join(format!("{slot}-project-{id}")),
                    servers_path: s(&["mcpServers"]),
                    // Turning a shared server off is personal: use Claude Code's own list
                    // in ~/.claude.json, so the team's .mcp.json isn't edited.
                    disabled_list: Some(config::DisabledList {
                        file: system::claude_code_config_path(),
                        path: s(&["projects", path, "disabledMcpjsonServers"]),
                        backup_dir: data.join("backups").join(&slot),
                    }),
                    restore_mcp_only: false,
                }),
                other => Err(format!("Unknown Claude Code scope \"{other}\"")),
            }
        }
        "cursor" | "vscode" => {
            let vscode = client == "vscode";
            Ok(ConfigManager {
                config_path: if vscode { system::vscode_config_path() } else { system::cursor_config_path() },
                store_path: data.join("disabled").join(format!("{slot}.json")),
                backup_dir: data.join("backups").join(&slot),
                servers_path: s(&[if vscode { "servers" } else { "mcpServers" }]),
                disabled_list: None,
                restore_mcp_only: false,
            })
        }
        "codex" => Ok(ConfigManager {
            config_path: system::codex_config_path(),
            store_path: data.join("disabled").join(format!("{slot}.json")),
            backup_dir: data.join("backups").join(&slot),
            servers_path: s(&["mcp_servers"]),
            disabled_list: None,
            restore_mcp_only: false,
        }),
        // Gemini keeps servers and its own "turned off" list (mcp.excluded) in the same
        // settings file, so the switch uses Gemini's native list.
        "gemini" => {
            let file = system::gemini_config_path();
            Ok(ConfigManager {
                config_path: file.clone(),
                store_path: data.join("disabled").join(format!("{slot}.json")),
                backup_dir: data.join("backups").join(&slot),
                servers_path: s(&["mcpServers"]),
                disabled_list: Some(config::DisabledList {
                    file,
                    path: s(&["mcp", "excluded"]),
                    backup_dir: data.join("backups").join(&slot),
                }),
                restore_mcp_only: false,
            })
        }
        c if c.starts_with("gemini:") => {
            let (scope, path) = code_scope(c)?;
            if scope != "project" {
                return Err(format!("Unknown scope \"{scope}\""));
            }
            let id = system::short_hash(path);
            let file = system::project_file(path, ".gemini/settings.json");
            let backups = data.join("backups").join(format!("{slot}-project-{id}"));
            Ok(ConfigManager {
                config_path: file.clone(),
                store_path: data.join("disabled").join(format!("{slot}-project-{id}.json")),
                backup_dir: backups.clone(),
                servers_path: s(&["mcpServers"]),
                disabled_list: Some(config::DisabledList { file, path: s(&["mcp", "excluded"]), backup_dir: backups }),
                restore_mcp_only: false,
            })
        }
        c if c.starts_with("cursor:") || c.starts_with("vscode:") => {
            let app_id = c.split(':').next().unwrap();
            let (scope, path) = code_scope(c)?;
            if scope != "project" {
                return Err(format!("Unknown scope \"{scope}\""));
            }
            let id = system::short_hash(path);
            Ok(ConfigManager {
                config_path: system::project_file(path, project_rel(app_id).unwrap()),
                store_path: data.join("disabled").join(format!("{slot}-project-{id}.json")),
                backup_dir: data.join("backups").join(format!("{slot}-project-{id}")),
                servers_path: s(&[if app_id == "vscode" { "servers" } else { "mcpServers" }]),
                disabled_list: None,
                restore_mcp_only: false,
            })
        }
        other => Err(format!("Unknown client \"{other}\"")),
    }
}

#[derive(Serialize)]
struct AppProject {
    path: String,
    name: String,
    count: usize,
    exists: bool,
}

fn folder_name(path: &str) -> String {
    std::path::Path::new(path).file_name().map_or(path.to_string(), |n| n.to_string_lossy().into_owned())
}

/// Project folders for Cursor / VS Code: the ones the user chose, plus Claude Code's known
/// projects that already have this app's MCP file.
#[tauri::command]
async fn app_projects(app: AppHandle, app_id: String) -> Res<Vec<AppProject>> {
    manager(&app, &app_id)?; // permission check
    let rel = project_rel(&app_id).ok_or("This app has no project files")?;
    let chosen = settings::projects(&data_dir(&app)?, &format!("{}-projects", slot(&app_id)));
    blocking(move || {
        let known: Vec<String> = std::fs::read_to_string(system::claude_code_config_path())
            .ok()
            .and_then(|t| serde_json::from_str::<Value>(&t).ok())
            .and_then(|v| v["projects"].as_object().map(|m| m.keys().cloned().collect()))
            .unwrap_or_default();
        let mut paths = chosen.clone();
        for p in known {
            if !paths.contains(&p) && system::project_file(&p, rel).is_file() {
                paths.push(p);
            }
        }
        let mut out: Vec<AppProject> = paths
            .into_iter()
            .map(|path| {
                let file = system::project_file(&path, rel);
                let count = std::fs::read_to_string(&file)
                    .ok()
                    .and_then(|t| serde_json::from_str::<Value>(&t).ok())
                    .map_or(0, |v| {
                        let key = if app_id == "vscode" { "servers" } else { "mcpServers" };
                        v[key].as_object().map_or(0, |m| m.len())
                    });
                AppProject {
                    name: folder_name(&path),
                    exists: system::is_test_mode() || std::path::Path::new(&path).is_dir(),
                    count,
                    path,
                }
            })
            .collect();
        out.sort_by_key(|p| p.name.to_lowercase());
        Ok(out)
    })
    .await
}

/// Opens a folder picker and remembers the chosen project. Returns its path, or None if cancelled.
#[tauri::command]
async fn add_project(app: AppHandle, app_id: String) -> Res<Option<String>> {
    use tauri_plugin_dialog::DialogExt;
    manager(&app, &app_id)?;
    let key = format!("{}-projects", slot(&app_id));
    let data = data_dir(&app)?;
    let picked = app.dialog().file().set_title("Choose a project folder").blocking_pick_folder();
    let Some(folder) = picked.and_then(|f| f.into_path().ok()) else { return Ok(None) };
    let path = folder.to_string_lossy().into_owned();
    let mut list = settings::projects(&data, &key);
    if !list.contains(&path) {
        list.push(path.clone());
        settings::set_projects(&data, &key, list)?;
    }
    Ok(Some(path))
}

#[tauri::command]
async fn forget_project(app: AppHandle, app_id: String, path: String) -> Res<()> {
    let key = format!("{}-projects", slot(&app_id));
    let data = data_dir(&app)?;
    let list = settings::projects(&data, &key).into_iter().filter(|p| p != &path).collect();
    settings::set_projects(&data, &key, list)
}

/// VS Code: copy `${input:…}` definitions that pasted servers rely on.
#[tauri::command]
async fn add_vscode_inputs(app: AppHandle, client: String, inputs: Vec<Value>) -> Res<usize> {
    if !client.starts_with("vscode") {
        return Ok(0);
    }
    let m = manager(&app, &client)?;
    blocking(move || m.add_inputs(inputs)).await
}

#[derive(Serialize)]
struct ProjectScope {
    path: String,
    name: String,
    local_count: usize,
    shared_count: usize,
    exists: bool,
}

#[derive(Serialize)]
struct CodeScopes {
    user_count: usize,
    projects: Vec<ProjectScope>,
}

/// The projects Claude Code knows about, with how many servers each scope has.
#[tauri::command]
async fn claude_code_scopes(app: AppHandle) -> Res<CodeScopes> {
    manager(&app, "claude-code")?; // permission check
    blocking(|| {
        let text = std::fs::read_to_string(system::claude_code_config_path()).unwrap_or_else(|_| "{}".into());
        let root: Value = serde_json::from_str(&text).map_err(|e| format!("~/.claude.json is not valid JSON: {e}"))?;
        let count = |v: &Value| v.as_object().map_or(0, |m| m.len());
        let mut projects: Vec<ProjectScope> = root["projects"]
            .as_object()
            .map(|m| {
                m.iter()
                    .map(|(path, p)| {
                        let shared = std::fs::read_to_string(system::project_mcp_json(path))
                            .ok()
                            .and_then(|t| serde_json::from_str::<Value>(&t).ok())
                            .map_or(0, |v| count(&v["mcpServers"]));
                        ProjectScope {
                            name: std::path::Path::new(path)
                                .file_name()
                                .map_or(path.clone(), |n| n.to_string_lossy().into_owned()),
                            local_count: count(&p["mcpServers"]),
                            shared_count: shared,
                            exists: system::is_test_mode() || std::path::Path::new(path).is_dir(),
                            path: path.clone(),
                        }
                    })
                    .collect()
            })
            .unwrap_or_default();
        projects.sort_by_key(|p| p.name.to_lowercase());
        Ok(CodeScopes { user_count: count(&root["mcpServers"]), projects })
    })
    .await
}

/// Runs blocking file/process work off the main thread so the UI never freezes.
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Res<T> + Send + 'static) -> Res<T> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

#[derive(Serialize)]
struct ClientStatus {
    config_path: String,
    config_exists: bool,
    /// Whether the app's window is open (for apps MCPyoyo can restart).
    claude_running: bool,
    /// MCPyoyo can quit and reopen this app (it has a window and is installed).
    can_restart: bool,
    is_override: bool,
    access_granted: bool,
}

#[tauri::command]
async fn client_status(app: AppHandle, client: String) -> Res<ClientStatus> {
    let m = manager_unchecked(&app, &client)?;
    let client_id = client.clone();
    let access_granted = settings::access_granted(&data_dir(&app)?, &slot(&client));
    blocking(move || {
        Ok(ClientStatus {
            access_granted,
            config_exists: m.config_path.exists(),
            config_path: m.config_path.display().to_string(),
            claude_running: system::desktop_app(&client_id).is_some_and(|a| system::app_running(&a)),
            can_restart: system::desktop_app(&client_id).is_some_and(|a| system::can_restart(&a)),
            is_override: system::is_test_mode(),
        })
    })
    .await
}

#[tauri::command]
async fn set_access(app: AppHandle, client: String, allowed: bool) -> Res<()> {
    manager_unchecked(&app, &client)?; // validates the client id
    settings::set_access(&data_dir(&app)?, &slot(&client), allowed)
}

#[tauri::command]
async fn list_servers(app: AppHandle, client: String) -> Res<Vec<ServerInfo>> {
    let m = manager(&app, &client)?;
    blocking(move || m.list()).await
}

#[tauri::command]
async fn set_enabled(app: AppHandle, client: String, name: String, enabled: bool) -> Res<()> {
    let m = manager(&app, &client)?;
    blocking(move || m.set_enabled(&name, enabled)).await
}

#[tauri::command]
async fn save_server(
    app: AppHandle,
    client: String,
    original_name: Option<String>,
    name: String,
    entry: Value,
) -> Res<()> {
    let m = manager(&app, &client)?;
    blocking(move || m.save_server(original_name.as_deref(), &name, entry)).await
}

#[tauri::command]
async fn import_servers(app: AppHandle, client: String, servers: Map<String, Value>) -> Res<Vec<ImportResult>> {
    let m = manager(&app, &client)?;
    blocking(move || m.import(servers)).await
}

#[tauri::command]
async fn delete_server(app: AppHandle, client: String, name: String) -> Res<()> {
    let m = manager(&app, &client)?;
    blocking(move || m.delete(&name)).await
}

#[tauri::command]
async fn list_backups(app: AppHandle, client: String) -> Res<Vec<BackupInfo>> {
    let m = manager(&app, &client)?;
    blocking(move || m.list_backups()).await
}

#[tauri::command]
async fn restore_backup(app: AppHandle, client: String, file_name: String) -> Res<()> {
    let m = manager(&app, &client)?;
    blocking(move || m.restore_backup(&file_name)).await
}

#[tauri::command]
async fn test_server(entry: Value) -> Res<probe::ProbeResult> {
    blocking(move || Ok(probe::probe(&entry))).await
}

#[tauri::command]
async fn read_server_log(name: String) -> Res<String> {
    blocking(move || system::read_server_log(&name, 64 * 1024)).await
}

#[tauri::command]
async fn restart_claude() -> Res<u64> {
    blocking(system::restart_claude).await
}

/// Quit and reopen any desktop AI app (Claude, Cursor, VS Code, Codex).
#[tauri::command]
async fn restart_app(app: String) -> Res<u64> {
    blocking(move || system::restart_app(&app)).await
}

#[tauri::command]
async fn claude_connection_status(names: Vec<String>, since_ms: u64) -> Res<Vec<system::Connection>> {
    blocking(move || Ok(system::connection_status(&names, since_ms))).await
}

#[tauri::command]
async fn reveal_config(app: AppHandle, client: String) -> Res<()> {
    let m = manager_unchecked(&app, &client)?;
    blocking(move || {
        let p = if m.config_path.exists() { m.config_path } else { m.config_path.parent().unwrap().to_path_buf() };
        system::reveal(&p)
    })
    .await
}

#[tauri::command]
async fn reveal_backups(app: AppHandle, client: String) -> Res<()> {
    let m = manager(&app, &client)?;
    blocking(move || {
        std::fs::create_dir_all(&m.backup_dir).map_err(|e| e.to_string())?;
        system::reveal(&m.backup_dir)
    })
    .await
}

/// The app was called "MCP Switchboard" (com.mcpswitchboard.app) before. Copy its data
/// (permissions, backups, turned-off servers) on first launch so nothing is lost. The old
/// folder is left in place as a fallback.
fn migrate_old_data(app: &AppHandle) {
    let Ok(new) = app.path().app_data_dir() else { return };
    let Some(old) = new.parent().map(|p| p.join("com.mcpswitchboard.app")) else { return };
    if !old.is_dir() || new.join("settings.json").exists() {
        return;
    }
    fn copy_dir(from: &std::path::Path, to: &std::path::Path) -> std::io::Result<()> {
        std::fs::create_dir_all(to)?;
        for entry in std::fs::read_dir(from)? {
            let entry = entry?;
            let dest = to.join(entry.file_name());
            if entry.file_type()?.is_dir() {
                copy_dir(&entry.path(), &dest)?;
            } else if !dest.exists() {
                std::fs::copy(entry.path(), &dest)?;
            }
        }
        Ok(())
    }
    let _ = copy_dir(&old, &new);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            migrate_old_data(app.handle());
            Ok(())
        })
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            client_status,
            set_access,
            list_servers,
            set_enabled,
            save_server,
            import_servers,
            delete_server,
            list_backups,
            restore_backup,
            test_server,
            read_server_log,
            restart_claude,
            restart_app,
            claude_code_scopes,
            app_projects,
            add_project,
            forget_project,
            add_vscode_inputs,
            claude_connection_status,
            reveal_config,
            reveal_backups,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
