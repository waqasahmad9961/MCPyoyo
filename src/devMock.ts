// Dev-only: fake backend so the UI can be previewed in a browser at localhost:1420/?mock.
// Never included in release builds (imported only when import.meta.env.DEV).
type Srv = { name: string; enabled: boolean; entry: Record<string, unknown> };
let access = new URLSearchParams(location.search).get("mock") === "granted";
const servers: Srv[] = [
  { name: "filesystem", enabled: true, entry: { command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", "/Users/you/Documents"] } },
  { name: "github", enabled: false, entry: { command: "npx", args: ["-y", "@modelcontextprotocol/server-github"], env: { GITHUB_TOKEN: "ghp_x" } } },
];
let polls = 0;
const wait = () => new Promise((r) => setTimeout(r, 150));
(window as any).__TAURI_INTERNALS__ = {
  transformCallback: () => 0,
  invoke: async (cmd: string, a: any) => {
    await wait();
    switch (cmd) {
      case "client_status":
        return { config_path: "/Users/you/Library/Application Support/Claude/claude_desktop_config.json", config_exists: true, claude_running: true, is_override: false, access_granted: access };
      case "set_access": access = a.allowed; return null;
      case "list_servers": if (!access) throw "ACCESS_NOT_GRANTED"; return servers.map((s) => ({ ...s }));
      case "set_enabled": servers.find((s) => s.name === a.name)!.enabled = a.enabled; return null;
      case "save_server": {
        const i = servers.findIndex((s) => s.name === (a.originalName ?? a.name));
        if (i >= 0) servers[i] = { ...servers[i], name: a.name, entry: a.entry };
        else servers.push({ name: a.name, enabled: true, entry: a.entry });
        console.log("[mock] saved", a.name, JSON.stringify(a.entry));
        return null;
      }
      case "import_servers":
        return Object.entries(a.servers).map(([name, entry]) => (servers.push({ name, enabled: true, entry: entry as any }), { name, ok: true, error: null }));
      case "delete_server": servers.splice(servers.findIndex((s) => s.name === a.name), 1); return null;
      case "list_backups": return [];
      case "restart_claude": await new Promise((r) => setTimeout(r, 1500)); return Date.now();
      case "claude_connection_status": {
        polls++;
        return a.names.map((name: string) => ({ name, state: polls < 2 ? "starting" : "connected", detail: null }));
      }
      case "plugin:clipboard-manager|read_text":
        return JSON.stringify({ mcpServers: { "demo-site-elementor": { command: "npx", args: ["-y", "mcp-remote", "https://demo.example.org/wp-json/elementor/mcp/", "--header", "Authorization: Basic ZGVtbzpkZW1v"] } } }, null, 2);
      case "test_server": return { ok: true, server_name: "mock", server_version: "1.0", tools: ["one", "two"], error: null, stderr: "", elapsed_ms: 900 };
      default: return null;
    }
  },
};
export {};
