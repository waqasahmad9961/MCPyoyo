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
    if entry.to_string().contains("${input:") {
        return Err(fail(
            "This server uses a VS Code password prompt (${input:…}). VS Code asks for it when the server starts, so it can't be tested here. Start it from VS Code's MCP: List Servers.",
        ));
    }
    if entry.get("command").is_none() {
        // "httpUrl" is Gemini CLI's name for a Streamable HTTP endpoint.
        if let Some(url) = entry.get("url").or_else(|| entry.get("httpUrl")).and_then(Value::as_str) {
            return probe_http(url, entry);
        }
    }
    let command = entry.get("command").and_then(Value::as_str).ok_or_else(|| fail("No command"))?;
    let command = expand_editor_vars(command);
    let args: Vec<String> = entry
        .get("args")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|v| v.as_str().map(expand_editor_vars)).collect())
        .unwrap_or_default();

    if crate::system::find_program(&command).is_none() {
        return Err(fail(&missing_hint(&command)));
    }
    let mut cmd = shell_command(&command);
    cmd.args(&args)
        .env("PATH", crate::system::augmented_path())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(env) = entry.get("env").and_then(Value::as_object) {
        for (k, v) in env {
            if let Some(v) = v.as_str() {
                cmd.env(k, expand_editor_vars(v));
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
            missing_hint(&command)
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
                "clientInfo": {"name": "mcpyoyo", "version": env!("CARGO_PKG_VERSION")}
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
        // Windows' own wording when cmd can't find the program.
        Err(_) if stderr_text.contains("is not recognized as an internal or external command") => {
            Err((missing_hint(&command), result.stderr))
        }
        Err(e) => Err((e, result.stderr)),
    }
}

/// Remote server over Streamable HTTP (Claude Code's `"type": "http"`).
fn probe_http(url: &str, entry: &Value) -> Result<ProbeResult, Fail> {
    let fail = |m: String| (m, String::new());
    match entry.get("type").and_then(Value::as_str) {
        Some("sse") => return Err(fail("Testing SSE servers isn't supported. SSE is deprecated; use \"type\": \"http\" if the server offers it.".into())),
        Some("ws") => return Err(fail("Testing WebSocket servers isn't supported yet.".into())),
        _ => {}
    }
    let url = expand_env(url);
    let headers: Vec<(String, String)> = entry
        .get("headers")
        .and_then(Value::as_object)
        .map(|h| h.iter().filter_map(|(k, v)| Some((k.clone(), expand_env(v.as_str()?)))).collect())
        .unwrap_or_default();
    let agent = ureq::AgentBuilder::new().timeout(Duration::from_secs(25)).build();
    let mut session: Option<String> = None;

    let mut call = |body: Value, expect_id: Option<i64>| -> Result<Option<Value>, String> {
        let mut req = agent
            .post(&url)
            .set("Content-Type", "application/json")
            .set("Accept", "application/json, text/event-stream")
            .set("MCP-Protocol-Version", "2025-06-18");
        for (k, v) in &headers {
            req = req.set(k, v);
        }
        if let Some(sid) = &session {
            req = req.set("Mcp-Session-Id", sid);
        }
        let resp = match req.send_string(&body.to_string()) {
            Ok(r) => r,
            Err(ureq::Error::Status(401 | 403, r)) => {
                return Err(format!(
                    "The server refused the login (HTTP {}). Check the password, token or application password.",
                    r.status()
                ))
            }
            Err(ureq::Error::Status(code, r)) => {
                let text = r.into_string().unwrap_or_default();
                return Err(format!("The server answered HTTP {code}. {}", tail(&text, 300)));
            }
            Err(e) => return Err(format!("Couldn't reach {url}: {e}")),
        };
        if let Some(sid) = resp.header("mcp-session-id") {
            session = Some(sid.to_string());
        }
        let Some(id) = expect_id else { return Ok(None) };
        let is_sse = resp.content_type().contains("event-stream");
        let reader = BufReader::new(resp.into_reader());
        for line in reader.lines().map_while(Result::ok) {
            let json = if is_sse { line.strip_prefix("data:").map(str::trim) } else { Some(line.as_str()) };
            if let Some(v) = json.and_then(|j| serde_json::from_str::<Value>(j).ok()) {
                if v.get("id").and_then(Value::as_i64) == Some(id) {
                    return Ok(Some(v));
                }
            }
        }
        Err("The server's reply didn't contain an MCP response.".into())
    };

    let init = call(
        json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
            "protocolVersion": "2025-06-18",
            "capabilities": {},
            "clientInfo": {"name": "mcpyoyo", "version": env!("CARGO_PKG_VERSION")}
        }}),
        Some(1),
    )
    .map_err(fail)?
    .unwrap();
    if let Some(err) = init.get("error") {
        return Err(fail(format!("Server rejected initialize: {err}")));
    }
    let info = &init["result"]["serverInfo"];
    let mut result = ProbeResult {
        server_name: info["name"].as_str().map(String::from),
        server_version: info["version"].as_str().map(String::from),
        ..Default::default()
    };
    let _ = call(json!({"jsonrpc": "2.0", "method": "notifications/initialized"}), None);
    if init["result"]["capabilities"].get("tools").is_some() {
        if let Ok(Some(tools)) = call(json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}}), Some(2)) {
            result.tools = tools["result"]["tools"]
                .as_array()
                .map(|a| a.iter().filter_map(|t| t["name"].as_str().map(String::from)).collect())
                .unwrap_or_default();
        }
    }
    result.ok = true;
    Ok(result)
}

/// Cursor / VS Code variables: `${env:NAME}`, `${userHome}`, `${pathSeparator}`, `${/}`.
/// Plain `${VAR}` is left alone: Claude Desktop passes it through and tools like
/// mcp-remote expand it themselves.
fn expand_editor_vars(s: &str) -> String {
    if !s.contains("${") {
        return s.to_string();
    }
    let home = dirs::home_dir().map(|h| h.to_string_lossy().into_owned()).unwrap_or_default();
    let sep = std::path::MAIN_SEPARATOR.to_string();
    let mut out = s.replace("${userHome}", &home).replace("${pathSeparator}", &sep).replace("${/}", &sep);
    while let Some(start) = out.find("${env:") {
        let Some(len) = out[start..].find('}') else { break };
        let name = out[start + 6..start + len].to_string();
        let value = std::env::var(&name).unwrap_or_default();
        out.replace_range(start..start + len + 1, &value);
    }
    out
}

/// `${VAR}` and `${VAR:-default}` (Claude Code), plus `${env:VAR}` (Cursor/VS Code), in
/// remote URLs and headers.
fn expand_env(s: &str) -> String {
    let expanded = expand_editor_vars(s);
    let s = expanded.as_str();
    let mut out = String::new();
    let mut rest = s;
    while let Some(start) = rest.find("${") {
        out.push_str(&rest[..start]);
        let Some(end) = rest[start..].find('}') else { break };
        let inner = &rest[start + 2..start + end];
        let (name, default) = inner.split_once(":-").map_or((inner, None), |(n, d)| (n, Some(d)));
        match (std::env::var(name), default) {
            (Ok(v), _) if !v.is_empty() => out.push_str(&v),
            (_, Some(d)) => out.push_str(d),
            _ => out.push_str(&rest[start..start + end + 1]),
        }
        rest = &rest[start + end + 1..];
    }
    out.push_str(rest);
    out
}

/// What to tell the user when the server's program isn't on this computer.
fn missing_hint(command: &str) -> String {
    let name = std::path::Path::new(command)
        .file_stem()
        .map(|s| s.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    match name.as_str() {
        "npx" | "npm" | "node" => format!(
            "Node.js isn't installed on this computer (or MCPyoyo can't find it). Servers that start with \"{command}\" need it, and so does the AI app. Install the LTS version from nodejs.org, then quit and reopen MCPyoyo and the AI app."
        ),
        "uvx" | "uv" => format!(
            "uv isn't installed on this computer. Servers that start with \"{command}\" need it. Install it from docs.astral.sh/uv, then quit and reopen MCPyoyo and the AI app."
        ),
        "docker" => "Docker isn't installed on this computer, or isn't on its PATH. Install Docker Desktop and start it, then try again.".into(),
        _ => format!("Command \"{command}\" was not found. Install it, or use its full path."),
    }
}

/// On Windows, `npx`, `uvx` and friends are .cmd scripts that only `cmd` can start,
/// which is also how Claude Desktop launches them there.
fn shell_command(command: &str) -> Command {
    #[cfg(windows)]
    {
        let has_ext = std::path::Path::new(command).extension().is_some();
        if !has_ext {
            let mut c = Command::new("cmd");
            c.args(["/C", command]);
            return c;
        }
    }
    Command::new(command)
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
    fn missing_node_explains_what_to_install() {
        let e = missing_hint("npx");
        assert!(e.contains("Node.js") && e.contains("nodejs.org"));
    }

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

    /// Minimal Streamable-HTTP MCP server on localhost: answers initialize (as SSE),
    /// accepts the notification, and answers tools/list (as JSON). Checks the auth header.
    fn fake_http_server() -> String {
        use std::io::{Read as _, Write as _};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        std::thread::spawn(move || {
            for stream in listener.incoming().take(3) {
                let mut stream = stream.unwrap();
                // Read headers, then exactly Content-Length bytes of body.
                let mut data = Vec::new();
                let mut buf = [0u8; 4096];
                let req = loop {
                    let n = stream.read(&mut buf).unwrap();
                    data.extend_from_slice(&buf[..n]);
                    let text = String::from_utf8_lossy(&data).to_string();
                    if let Some(h) = text.find("\r\n\r\n") {
                        let len = text[..h]
                            .lines()
                            .find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0)))
                            .unwrap_or(0);
                        if data.len() >= h + 4 + len || n == 0 {
                            break text;
                        }
                    }
                    if n == 0 {
                        break text;
                    }
                };
                let authed = req.contains("Authorization: Basic dTpw") || req.contains("authorization: Basic dTpw");
                let reply = if !authed {
                    "HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_string()
                } else if req.contains("\"initialize\"") {
                    let body = "event: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{\"capabilities\":{\"tools\":{}},\"serverInfo\":{\"name\":\"fake-http\",\"version\":\"2\"}}}\n\n";
                    format!("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nMcp-Session-Id: abc\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len())
                } else if req.contains("tools/list") {
                    let body = "{\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{\"tools\":[{\"name\":\"a\"},{\"name\":\"b\"}]}}";
                    format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len())
                } else {
                    "HTTP/1.1 202 Accepted\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_string()
                };
                stream.write_all(reply.as_bytes()).unwrap();
            }
        });
        format!("http://{addr}/mcp")
    }

    #[test]
    fn http_server_handshake() {
        let url = fake_http_server();
        let r = probe(&json!({"type": "http", "url": url, "headers": {"Authorization": "Basic dTpw"}}));
        assert!(r.ok, "{:?}", r.error);
        assert_eq!(r.server_name.as_deref(), Some("fake-http"));
        assert_eq!(r.tools, ["a", "b"]);
    }

    #[test]
    fn http_server_bad_login() {
        let url = fake_http_server();
        let r = probe(&json!({"type": "http", "url": url, "headers": {"Authorization": "Basic wrong"}}));
        assert!(!r.ok);
        assert!(r.error.unwrap().contains("refused the login"));
    }

    #[test]
    fn env_expansion() {
        unsafe { std::env::set_var("MCPSB_T_HOST", "h.test") };
        assert_eq!(expand_env("https://${env:MCPSB_T_HOST}/x"), "https://h.test/x");
        assert_eq!(expand_editor_vars("Authorization:${AUTH}"), "Authorization:${AUTH}", "plain variables are left alone");
        assert!(expand_editor_vars("${userHome}/a").ends_with("/a") && !expand_editor_vars("${userHome}/a").contains('$'));
        let r = probe(&json!({"command": "npx", "env": {"T": "${input:tok}"}}));
        assert!(r.error.unwrap().contains("password prompt"));
        assert_eq!(expand_env("https://${MCPSB_T_HOST}/x"), "https://h.test/x");
        assert_eq!(expand_env("${MCPSB_T_MISSING:-d}/y"), "d/y");
        assert_eq!(expand_env("${MCPSB_T_MISSING}"), "${MCPSB_T_MISSING}");
    }

    #[test]
    fn early_exit_reports_stderr() {
        let r = probe(&json!({"command": "/bin/sh", "args": ["-c", "echo boom >&2; exit 1"]}));
        assert!(!r.ok);
        assert!(r.stderr.contains("boom"));
    }
}

#[cfg(all(test, windows))]
mod windows_tests {
    use super::*;

    #[test]
    fn missing_node_explains_what_to_install() {
        let r = probe(&json!({"command": "definitely-not-a-real-cmd-xyz"}));
        assert!(!r.ok);
        assert!(r.error.unwrap().contains("was not found"));
        assert!(missing_hint("npx").contains("nodejs.org"));
    }

    /// Runs on GitHub's Windows machines (Node.js is installed there): npx must be found
    /// through PATH + PATHEXT and a real server must start through cmd with no window.
    #[test]
    #[ignore = "downloads a server from npm; run with --include-ignored"]
    fn windows_npx_server_starts() {
        assert!(crate::system::find_program("npx").is_some(), "npx not found in {}", crate::system::augmented_path());
        let r = probe(&json!({"command": "npx", "args": ["-y", "@modelcontextprotocol/server-everything"]}));
        assert!(r.ok, "probe failed: {:?} / {}", r.error, r.stderr);
        assert!(!r.tools.is_empty());
    }
}
