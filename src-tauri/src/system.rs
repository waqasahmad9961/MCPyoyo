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
    std::env::var("MCPSB_CLAUDE_DESKTOP_CONFIG").is_ok_and(|v| !v.is_empty())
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

/// Quit Claude gracefully, wait for it to exit, then open it again.
pub fn restart_claude() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        if claude_running() {
            Command::new("osascript")
                .args(["-e", "tell application \"Claude\" to quit"])
                .output()
                .map_err(|e| e.to_string())?;
            let deadline = Instant::now() + Duration::from_secs(15);
            while claude_running() {
                if Instant::now() > deadline {
                    return Err("Claude didn't quit within 15 seconds. Quit it manually and reopen it.".into());
                }
                std::thread::sleep(Duration::from_millis(250));
            }
        }
        let out = Command::new("open").args(["-a", "Claude"]).output().map_err(|e| e.to_string())?;
        if !out.status.success() {
            return Err("Couldn't open Claude. Is the Claude desktop app installed?".into());
        }
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (Instant::now(), Duration::from_secs(0));
        Err("Restarting Claude isn't supported on this OS yet. Please restart it manually.".into())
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
