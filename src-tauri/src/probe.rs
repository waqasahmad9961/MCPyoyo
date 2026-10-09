//! "Test" a stdio MCP server: spawn it, do the initialize handshake, list its tools,
//! then shut it down. Mirrors what the client app does at startup so users can see
//! failures (missing npx, bad package name, bad credentials) before restarting Claude.

use serde::Serialize;
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

const INIT_TIMEOUT: Duration = Duration::from_secs(45); // first `npx -y` run downloads the package
const TOOLS_TIMEOUT: Duration = Duration::from_secs(10);
const STDERR_TAIL: usize = 4000;

#[derive(Debug, Serialize, Default)]
pub struct ProbeResult {
    pub ok: bool,
    pub server_name: Option<String>,
    pub server_version: Option<String>,
    pub tools: Vec<String>,
    pub error: Option<String>,
    pub stderr: String,
    pub elapsed_ms: u128,
}

pub fn probe(entry: &Value) -> ProbeResult {
    let start = Instant::now();
    let mut res = run(entry).unwrap_or_else(|(error, stderr)| ProbeResult {
        error: Some(error),
        stderr,
        ..Default::default()
    });
    res.elapsed_ms = start.elapsed().as_millis();
    res
}

type Fail = (String, String);

fn run(entry: &Value) -> Result<ProbeResult, Fail> {
    let fail = |m: &str| (m.to_string(), String::new());
    if entry.get("url").is_some() && entry.get("command").is_none() {
        return Err(fail("Testing remote (URL) servers isn't supported yet. Enable it and check Claude's logs."));
    }
    let command = entry.get("command").and_then(Value::as_str).ok_or_else(|| fail("No command"))?;
    let args: Vec<String> = entry
        .get("args")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect())
        .unwrap_or_default();

    let mut cmd = Command::new(command);
    cmd.args(&args)
        .env("PATH", crate::system::augmented_path())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(env) = entry.get("env").and_then(Value::as_object) {
        for (k, v) in env {
            if let Some(v) = v.as_str() {
                cmd.env(k, v);
            }
        }
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0); // so we can kill npx *and* the node process it spawns
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }

    let mut child = cmd.spawn().map_err(|e| {
        let hint = if e.kind() == std::io::ErrorKind::NotFound {
            format!(
                "Command \"{command}\" was not found. Install it (e.g. Node.js for npx, uv for uvx) or use its full path."
            )
        } else {
            format!("Could not start \"{command}\": {e}")
        };
        fail(&hint)
    })?;

    let mut stdin = child.stdin.take().unwrap();
    let stdout = child.stdout.take().unwrap();
    let mut stderr = child.stderr.take().unwrap();

    let (tx, rx) = mpsc::channel::<Value>();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if let Ok(v) = serde_json::from_str::<Value>(&line) {
                if tx.send(v).is_err() {
                    break;
                }
            }
        }
    });
    let (etx, erx) = mpsc::channel::<String>();
    std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stderr.read_to_end(&mut buf);
        let _ = etx.send(String::from_utf8_lossy(&buf).into_owned());
    });

    let send = |stdin: &mut std::process::ChildStdin, v: Value| -> std::io::Result<()> {
        writeln!(stdin, "{v}")?;
        stdin.flush()
    };

    let mut result = ProbeResult::default();
    let outcome: Result<(), String> = (|| {
        send(
            &mut stdin,
            json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
                "protocolVersion": "2025-06-18",
                "capabilities": {},
                "clientInfo": {"name": "mcp-switchboard", "version": env!("CARGO_PKG_VERSION")}
            }}),
        )
        .map_err(|e| format!("Server closed its input immediately ({e})"))?;

        let init = wait_for_id(&rx, 1, INIT_TIMEOUT)?;
        if let Some(err) = init.get("error") {
            return Err(format!("Server rejected initialize: {err}"));
        }
        let info = &init["result"]["serverInfo"];
        result.server_name = info["name"].as_str().map(String::from);
        result.server_version = info["version"].as_str().map(String::from);

        let _ = send(&mut stdin, json!({"jsonrpc": "2.0", "method": "notifications/initialized"}));
        if init["result"]["capabilities"].get("tools").is_some() {
            let _ = send(&mut stdin, json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}}));
            if let Ok(tools) = wait_for_id(&rx, 2, TOOLS_TIMEOUT) {
                result.tools = tools["result"]["tools"]
                    .as_array()
                    .map(|a| a.iter().filter_map(|t| t["name"].as_str().map(String::from)).collect())
                    .unwrap_or_default();
            }
        }
        Ok(())
    })();

    drop(stdin);
    kill_tree(&mut child);
    let stderr_text = erx.recv_timeout(Duration::from_secs(2)).unwrap_or_default();
    result.stderr = tail(&stderr_text, STDERR_TAIL);

    match outcome {
        Ok(()) => {
            result.ok = true;
            Ok(result)
        }
        Err(e) => Err((e, result.stderr)),
    }
}

fn wait_for_id(rx: &mpsc::Receiver<Value>, id: i64, timeout: Duration) -> Result<Value, String> {
    let deadline = Instant::now() + timeout;
    loop {
        let left = deadline.saturating_duration_since(Instant::now());
        match rx.recv_timeout(left) {
            Ok(v) if v.get("id").and_then(Value::as_i64) == Some(id) => return Ok(v),
            Ok(_) => continue, // notifications / logs
            Err(mpsc::RecvTimeoutError::Timeout) => {
                return Err(format!("No response after {}s. See the error output below.", timeout.as_secs()))
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                return Err("The server exited before answering. See the error output below.".into())
            }
        }
    }
}

fn kill_tree(child: &mut std::process::Child) {
    #[cfg(unix)]
    unsafe {
        libc::killpg(child.id() as i32, libc::SIGTERM);
    }
    let deadline = Instant::now() + Duration::from_millis(1500);
    while Instant::now() < deadline {
        if let Ok(Some(_)) = child.try_wait() {
            return;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    #[cfg(unix)]
    unsafe {
        libc::killpg(child.id() as i32, libc::SIGKILL);
    }
    let _ = child.kill();
    let _ = child.wait();
}

fn tail(s: &str, n: usize) -> String {
    if s.len() <= n {
        return s.to_string();
    }
    let mut i = s.len() - n;
    while !s.is_char_boundary(i) {
        i += 1;
    }
    format!("…{}", &s[i..])
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn missing_command_gives_hint() {
        let r = probe(&json!({"command": "definitely-not-a-real-cmd-xyz"}));
        assert!(!r.ok);
        assert!(r.error.unwrap().contains("not found"));
    }

    #[test]
    fn handshake_with_fake_server() {
        // A tiny shell "server" that answers initialize and tools/list.
        let script = r#"read l; echo '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-06-18","capabilities":{"tools":{}},"serverInfo":{"name":"fake","version":"1.2"}}}'; read n; read t; echo '{"jsonrpc":"2.0","id":2,"result":{"tools":[{"name":"hello"}]}}'; sleep 5"#;
        let r = probe(&json!({"command": "/bin/sh", "args": ["-c", script]}));
        assert!(r.ok, "{:?}", r.error);
        assert_eq!(r.server_name.as_deref(), Some("fake"));
        assert_eq!(r.tools, ["hello"]);
    }

    #[test]
    fn early_exit_reports_stderr() {
        let r = probe(&json!({"command": "/bin/sh", "args": ["-c", "echo boom >&2; exit 1"]}));
        assert!(!r.ok);
        assert!(r.stderr.contains("boom"));
    }
}
