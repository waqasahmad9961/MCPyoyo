mod config;
mod probe;
mod system;

use config::{BackupInfo, ConfigManager, ImportResult, ServerInfo};
use serde::Serialize;
use serde_json::{Map, Value};
use tauri::{AppHandle, Manager};

type Res<T> = Result<T, String>;

/// Supported clients. Only Claude Desktop for now; Claude Code, Cursor and VS Code
/// come in later milestones.
fn manager(app: &AppHandle, client: &str) -> Res<ConfigManager> {
    let data = app.path().app_data_dir().map_err(|e| e.to_string())?;
    match client {
        "claude-desktop" => Ok(ConfigManager {
            config_path: system::claude_desktop_config_path(),
            store_path: data.join("disabled").join("claude-desktop.json"),
            backup_dir: data.join("backups").join("claude-desktop"),
            servers_key: "mcpServers".into(),
        }),
        other => Err(format!("Unknown client \"{other}\"")),
    }
}

/// Runs blocking file/process work off the main thread so the UI never freezes.
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Res<T> + Send + 'static) -> Res<T> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

#[derive(Serialize)]
struct ClientStatus {
    config_path: String,
    config_exists: bool,
    claude_running: bool,
    is_override: bool,
}

#[tauri::command]
async fn client_status(app: AppHandle, client: String) -> Res<ClientStatus> {
    let m = manager(&app, &client)?;
    blocking(move || {
        Ok(ClientStatus {
            config_exists: m.config_path.exists(),
            config_path: m.config_path.display().to_string(),
            claude_running: system::claude_running(),
            is_override: std::env::var("MCPSB_CLAUDE_DESKTOP_CONFIG").is_ok_and(|v| !v.is_empty()),
        })
    })
    .await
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
async fn restart_claude() -> Res<()> {
    blocking(system::restart_claude).await
}

#[tauri::command]
async fn reveal_config(app: AppHandle, client: String) -> Res<()> {
    let m = manager(&app, &client)?;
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            client_status,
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
            reveal_config,
            reveal_backups,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
