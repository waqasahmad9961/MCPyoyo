//! OS-specific bits: where client files live, restarting Claude, logs, PATH.

use std::path::PathBuf;
use std::process::Command;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

fn home() -> PathBuf {
    dirs::home_dir().unwrap_or_else(|| PathBuf::from("."))
}

/// True when running against a test copy instead of the real Claude config.
pub fn is_test_mode() -> bool {
    test_env_root().is_some()
}

const TEST_ENV: [&str; 5] = [
    "MCPSB_CLAUDE_DESKTOP_CONFIG",
    "MCPSB_CLAUDE_CODE_CONFIG",
    "MCPSB_CURSOR_CONFIG",
    "MCPSB_VSCODE_CONFIG",
    "MCPSB_GEMINI_CONFIG",
];

/// In test mode, the folder holding the test copies (used for project files too).
fn test_env_root() -> Option<PathBuf> {
    TEST_ENV.iter().find_map(|k| match std::env::var(k) {
        Ok(p) if !p.is_empty() => Some(PathBuf::from(p).parent().unwrap_or(std::path::Path::new(".")).to_path_buf()),
        _ => None,
    })
}

fn env_path(key: &str) -> Option<PathBuf> {
    std::env::var(key).ok().filter(|p| !p.is_empty()).map(PathBuf::from)
}

/// Cursor's global MCP file. `MCPSB_CURSOR_CONFIG` overrides it.
pub fn cursor_config_path() -> PathBuf {
    env_path("MCPSB_CURSOR_CONFIG").unwrap_or_else(|| home().join(".cursor").join("mcp.json"))
}

/// Gemini CLI's user settings (MCP servers live under "mcpServers"). `MCPSB_GEMINI_CONFIG` overrides it.
pub fn gemini_config_path() -> PathBuf {
    env_path("MCPSB_GEMINI_CONFIG").unwrap_or_else(|| home().join(".gemini").join("settings.json"))
}

/// VS Code's user-profile MCP file. `MCPSB_VSCODE_CONFIG` overrides it.
pub fn vscode_config_path() -> PathBuf {
    if let Some(p) = env_path("MCPSB_VSCODE_CONFIG") {
        return p;
    }
    #[cfg(target_os = "macos")]
    let base = home().join("Library/Application Support");
    #[cfg(not(target_os = "macos"))]
    let base = dirs::config_dir().unwrap_or_else(home); // %APPDATA% on Windows, ~/.config on Linux
    base.join("Code").join("User").join("mcp.json")
}

/// A file inside a project (e.g. ".cursor/mcp.json"). In test mode it lives next to the
/// test copies, never inside the real project folder.
pub fn project_file(project: &str, rel: &str) -> PathBuf {
    match test_env_root() {
        Some(root) => root.join("projects").join(short_hash(project)).join(rel),
        None => PathBuf::from(project).join(rel),
    }
}

/// Claude Code's main file (user + local scopes). `MCPSB_CLAUDE_CODE_CONFIG` overrides it.
pub fn claude_code_config_path() -> PathBuf {
    match std::env::var("MCPSB_CLAUDE_CODE_CONFIG") {
        Ok(p) if !p.is_empty() => PathBuf::from(p),
        _ => home().join(".claude.json"),
    }
}

/// A project's shared `.mcp.json`. In test mode it lives next to the test copy, never
/// inside the real project folder.
pub fn project_mcp_json(project: &str) -> PathBuf {
    project_file(project, ".mcp.json")
}

/// Stable short id for a path (FNV-1a), for file names.
pub fn short_hash(s: &str) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in s.bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{h:016x}")[..12].to_string()
}

/// Claude Desktop's config file. `MCPSB_CLAUDE_DESKTOP_CONFIG` overrides it so we can
/// develop against a copy instead of the user's real file.
pub fn claude_desktop_config_path() -> PathBuf {
    if let Ok(p) = std::env::var("MCPSB_CLAUDE_DESKTOP_CONFIG") {
        if !p.is_empty() {
            return PathBuf::from(p);
        }
    }
    claude_desktop_dir().join("claude_desktop_config.json")
}

fn claude_desktop_dir() -> PathBuf {
    #[cfg(target_os = "macos")]
    return home().join("Library/Application Support/Claude");
    #[cfg(windows)]
    return dirs::config_dir().unwrap_or_else(home).join("Claude"); // %APPDATA%\Claude
    #[cfg(all(unix, not(target_os = "macos")))]
    return dirs::config_dir().unwrap_or_else(home).join("Claude");
}

pub fn claude_logs_dir() -> PathBuf {
    #[cfg(target_os = "macos")]
    return home().join("Library/Logs/Claude");
    #[cfg(not(target_os = "macos"))]
    return claude_desktop_dir().join("logs");
}

/// Last `max_bytes` of Claude's log for one MCP server.
pub fn read_server_log(name: &str, max_bytes: u64) -> Result<String, String> {
    if name.contains(['/', '\\']) || name.starts_with('.') {
        return Err("Invalid server name".into());
    }
    let path = claude_logs_dir().join(format!("mcp-server-{name}.log"));
    let data = match std::fs::read(&path) {
        Ok(d) => d,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return Ok(format!(
                "No log yet for \"{name}\".\nClaude writes {} after it starts this server.",
                path.display()
            ))
        }
        Err(e) => return Err(e.to_string()),
    };
    let start = data.len().saturating_sub(max_bytes as usize);
    Ok(String::from_utf8_lossy(&data[start..]).into_owned())
}

/// GUI apps on macOS start with a minimal PATH, so `npx`/`uvx` often aren't found.
/// Use the login shell's PATH plus common install locations.
pub fn augmented_path() -> String {
    static PATH: OnceLock<String> = OnceLock::new();
    PATH.get_or_init(|| {
        let sep = if cfg!(windows) { ";" } else { ":" };
        let mut parts: Vec<String> = Vec::new();
        #[cfg(unix)]
        {
            let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
            if let Ok(out) = Command::new(shell).args(["-lc", "printf %s \"$PATH\""]).output() {
                parts.extend(String::from_utf8_lossy(&out.stdout).split(':').map(String::from));
            }
            let h = home();
            for p in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"] {
                parts.push(p.into());
            }
            for p in [".local/bin", ".cargo/bin", ".volta/bin", ".bun/bin"] {
                parts.push(h.join(p).to_string_lossy().into_owned());
            }
        }
        if let Ok(p) = std::env::var("PATH") {
            parts.extend(p.split(sep).map(String::from));
        }
        let mut seen = std::collections::HashSet::new();
        parts.retain(|p| !p.is_empty() && seen.insert(p.clone()));
        parts.join(sep)
    })
    .clone()
}

pub fn claude_running() -> bool {
    #[cfg(target_os = "macos")]
    return Command::new("pgrep").args(["-x", "Claude"]).output().is_ok_and(|o| o.status.success());
    #[cfg(windows)]
    return Command::new("tasklist")
        .args(["/FI", "IMAGENAME eq Claude.exe", "/NH"])
        .output()
        .is_ok_and(|o| String::from_utf8_lossy(&o.stdout).contains("Claude.exe"));
    #[cfg(all(unix, not(target_os = "macos")))]
    return false;
}

/// Quit Claude completely (like Cmd+Q), wait for it to exit, then open it again.
/// Returns the time (ms since epoch) just before Claude was reopened, so callers can
/// read only the log lines written by the new session.
pub fn restart_claude() -> Result<u64, String> {
    #[cfg(target_os = "macos")]
    {
        if claude_running() {
            // A normal quit via Apple Events. The first time, macOS asks the user to allow
            // MCPyoyo to control Claude.
            let asked = Command::new("osascript")
                .args(["-e", "tell application id \"com.anthropic.claudefordesktop\" to quit"])
                .output()
                .map_err(|e| e.to_string())?;
            if !wait_until_quit(Duration::from_secs(20)) {
                if !asked.status.success() {
                    // Automation permission was declined: fall back to a polite terminate signal.
                    let _ = Command::new("pkill").args(["-TERM", "-x", "Claude"]).status();
                }
                if !wait_until_quit(Duration::from_secs(10)) {
                    return Err("Claude didn't quit. It may be asking you something; check its window, or quit it with Cmd+Q.".into());
                }
            }
            std::thread::sleep(Duration::from_millis(600)); // let it release its files
        }
        let since = now_ms();
        let out = Command::new("open").args(["-b", "com.anthropic.claudefordesktop"]).output().map_err(|e| e.to_string())?;
        if !out.status.success() {
            let out = Command::new("open").args(["-a", "Claude"]).output().map_err(|e| e.to_string())?;
            if !out.status.success() {
                return Err("Couldn't open Claude. Is the Claude desktop app installed?".into());
            }
        }
        Ok(since)
    }
    #[cfg(windows)]
    {
        // Ask Claude to close (no /F), wait, then start it again from its usual install folder.
        if claude_running() {
            let _ = Command::new("taskkill").args(["/IM", "Claude.exe"]).output();
            let deadline = Instant::now() + Duration::from_secs(20);
            while claude_running() {
                if Instant::now() > deadline {
                    return Err("Claude didn't close. Close it from the system tray, then open it again.".into());
                }
                std::thread::sleep(Duration::from_millis(300));
            }
            std::thread::sleep(Duration::from_millis(600));
        }
        let since = now_ms();
        let exe = dirs::data_local_dir().map(|d| d.join("AnthropicClaude").join("claude.exe"));
        match exe {
            Some(p) if p.exists() => {
                Command::new(p).spawn().map_err(|e| format!("Couldn't open Claude: {e}"))?;
                Ok(since)
            }
            _ => Err("Claude was closed but couldn't be reopened automatically. Open it from the Start menu.".into()),
        }
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let _ = (Instant::now(), Duration::from_secs(0));
        Err("Restarting Claude isn't supported on this system. Please restart it manually.".into())
    }
}

#[cfg(target_os = "macos")]
fn wait_until_quit(timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    while claude_running() {
        if Instant::now() > deadline {
            return false;
        }
        std::thread::sleep(Duration::from_millis(250));
    }
    true
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[derive(serde::Serialize, Debug, PartialEq)]
pub struct Connection {
    pub name: String,
    /// "connected" | "failed" | "starting" | "waiting"
    pub state: &'static str,
    pub detail: Option<String>,
}

/// Whether Claude has connected to each server since `since_ms`, judged from Claude's
/// own per-server log (`mcp-server-<name>.log`).
pub fn connection_status(names: &[String], since_ms: u64) -> Vec<Connection> {
    let since = chrono::DateTime::from_timestamp_millis(since_ms as i64)
        .map(|t| t.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string())
        .unwrap_or_default();
    names
        .iter()
        .map(|name| {
            let log = read_server_log(name, 512 * 1024).unwrap_or_default();
            let (state, detail) = judge_log(&log, &since);
            Connection { name: name.clone(), state, detail }
        })
        .collect()
}

/// Lines look like `2026-10-09T22:18:01.121Z [name] [info] Message from server: id=0 result …`.
/// ISO-8601 UTC timestamps compare correctly as strings.
fn judge_log(log: &str, since_iso: &str) -> (&'static str, Option<String>) {
    let mut state = "waiting";
    let mut detail = None;
    for line in log.lines() {
        let Some(ts) = line.get(..24) else { continue };
        if !ts.ends_with('Z') || ts < since_iso {
            continue;
        }
        if line.contains("Message from server: id=0 result") {
            return ("connected", None);
        }
        if line.contains("Initializing server") && state == "waiting" {
            state = "starting";
        }
        // "Couldn't start for Cowork and Code sessions" doesn't affect normal chats.
        let is_error = (line.contains("[error]") && !line.contains("Cowork and Code"))
            || line.contains("transport closed unexpectedly")
            || line.contains("Server disconnected");
        if is_error {
            state = "failed";
            detail = Some(redact(line.get(25..).unwrap_or(line)));
        }
    }
    (state, detail)
}

/// Hide credentials that might appear in an error line.
fn redact(line: &str) -> String {
    let mut out: Vec<String> = Vec::new();
    let mut hide_next = false;
    for w in line.split(' ') {
        if hide_next {
            out.push("••••".into());
            hide_next = false;
            continue;
        }
        hide_next = matches!(w.to_ascii_lowercase().as_str(), "basic" | "bearer" | "\"basic" | "\"bearer");
        out.push(w.into());
    }
    let s = out.join(" ");
    if s.len() > 400 { format!("{}…", &s[..s.floor_char_boundary(400)]) } else { s }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn judges_claude_log() {
        let log = "2026-10-09T22:00:00.000Z [x] [info] Message from server: id=0 result {}\n\
                   2026-10-09T22:18:01.074Z [x] [info] Initializing server... { metadata: undefined }\n\
                   2026-10-09T22:18:01.100Z [x] [error] Couldn't start for Cowork and Code sessions. Error: Connection closed\n";
        let since = "2026-10-09T22:18:00.000Z";
        assert_eq!(judge_log(log, since).0, "starting"); // old success is ignored
        let ok = format!("{log}2026-10-09T22:18:03.000Z [x] [info] Message from server: id=0 result {{}}\n");
        assert_eq!(judge_log(&ok, since).0, "connected");
        let bad = format!("{log}2026-10-09T22:18:03.000Z [x] [error] spawn npx ENOENT Authorization: Basic c2VjcmV0\n");
        let (state, detail) = judge_log(&bad, since);
        assert_eq!(state, "failed");
        assert!(!detail.unwrap().contains("c2VjcmV0"));
        assert_eq!(judge_log("", since).0, "waiting");
    }
}

/// Show a file in Finder / Explorer.
pub fn reveal(path: &std::path::Path) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    let r = Command::new("open").arg("-R").arg(path).status();
    #[cfg(windows)]
    let r = Command::new("explorer").arg(format!("/select,{}", path.display())).status();
    #[cfg(all(unix, not(target_os = "macos")))]
    let r = Command::new("xdg-open").arg(path.parent().unwrap_or(path)).status();
    r.map(|_| ()).map_err(|e| e.to_string())
}
