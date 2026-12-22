// Dev-only: fake backend so the UI can be previewed in a browser at localhost:1420/?mock.
// Never included in release builds (imported only when import.meta.env.DEV).
type Srv = { name: string; enabled: boolean; entry: Record<string, unknown> };
let access = new URLSearchParams(location.search).get("mock") === "granted";
const byClient: Record<string, Srv[]> = {};
const seed: Record<string, Srv[]> = {
  "claude-code": [
    { name: "github", enabled: true, entry: { type: "http", url: "https://api.githubcopilot.com/mcp/", headers: { Authorization: "Bearer ghp_x" } } },
  ],
  cursor: [
    { name: "github", enabled: true, entry: { url: "https://api.githubcopilot.com/mcp/", headers: { Authorization: "Bearer ghp_x" } } },
    { name: "playwright", enabled: false, entry: { command: "npx", args: ["@playwright/mcp@latest"] } },
  ],
  codex: [{ name: "context7", enabled: true, entry: { command: "npx", args: ["-y", "@upstash/context7-mcp"] } }],
  vscode: [{ name: "playwright", enabled: true, entry: { type: "stdio", command: "npx", args: ["@playwright/mcp@latest"], tools: ["*"] } }],
};
const listFor = (client: string) => (byClient[client] ??= client === "claude-desktop" ? servers : (seed[client] ?? []));
const servers: Srv[] = [
  { name: "filesystem", enabled: true, entry: { command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", "/Users/you/Documents"] } },
  { name: "github", enabled: false, entry: { command: "npx", args: ["-y", "@modelcontextprotocol/server-github"], env: { GITHUB_TOKEN: "ghp_x" } } },
  { name: "my-wordpress-site", enabled: true, entry: { command: "npx", args: ["-y", "mcp-remote", "https://glitz.example/wp-json/mcp/v1", "--header", "Authorization: Basic xxxx"] } },
];
let oldVscode = [
  { name: "context7", enabled: true, entry: { type: "http", url: "https://mcp.context7.com/mcp" }, state: "ready", reason: null },
  { name: "my-shop", enabled: false, entry: { type: "http", url: "https://shop.example/mcp" }, state: "ready", reason: null },
  { name: "github", enabled: true, entry: { type: "http", url: "https://api.githubcopilot.com/mcp/", headers: { Authorization: "Bearer ${input:github_token}" } }, state: "review", reason: "It asks for a password or key when it starts, which the new format can't do." },
];
let polls = 0;
const MOCK_PATHS: Record<string, string> = {
  "claude-desktop": "/Users/you/Library/Application Support/Claude/claude_desktop_config.json",
  "claude-code": "/Users/you/.claude.json",
  cursor: "/Users/you/.cursor/mcp.json",
  vscode: "/Users/you/.copilot/mcp-config.json",
  gemini: "/Users/you/.gemini/settings.json",
  codex: "/Users/you/.codex/config.toml",
};
const mockProjects = ["/Users/you/Sites/glitz"];
const wait = () => new Promise((r) => setTimeout(r, 150));
(window as any).__TAURI_INTERNALS__ = {
  transformCallback: () => 0,
  invoke: async (cmd: string, a: any) => {
    await wait();
    switch (cmd) {
      case "client_status":
        return { config_path: MOCK_PATHS[a.client.split(":")[0]] ?? MOCK_PATHS["claude-desktop"], config_exists: true, claude_running: true, can_restart: ["claude-desktop", "cursor", "vscode", "codex"].includes(a.client.split(":")[0]), is_override: false, access_granted: access, installed: !["gemini", "codex"].includes(a.client.split(":")[0]) };
      case "set_access": access = a.allowed; return null;
      case "list_servers": if (!access) throw "ACCESS_NOT_GRANTED"; return listFor(a.client).map((s) => ({ ...s }));
      case "set_enabled": listFor(a.client).find((s) => s.name === a.name)!.enabled = a.enabled; return null;
      case "claude_code_scopes":
        return {
          user_count: listFor("claude-code").length,
          projects: ["/Users/you/Sites/glitz", "/Users/you/Code/app"].map((path) => ({
            path,
            name: path.split("/").pop(),
            local_count: listFor(`claude-code:local:${path}`).length,
            shared_count: listFor(`claude-code:project:${path}`).length,
            exists: true,
          })),
        };
      case "app_projects":
        return mockProjects.map((path) => ({ path, name: path.split("/").pop(), count: listFor(`${a.appId}:project:${path}`).length, exists: true }));
      case "add_project": {
        const path = "/Users/you/Sites/new-shop";
        if (!mockProjects.includes(path)) mockProjects.push(path);
        return path;
      }
      case "vscode_old_servers":
        if (a.client !== "vscode") return [];
        return oldVscode.map((s) =>
          listFor("vscode").some((x) => x.name === s.name) ? { ...s, state: "exists", reason: "A server with this name is already in the new file." } : s,
        );
      case "vscode_move_servers": {
        const go = oldVscode.filter((s) => s.state === "ready");
        oldVscode = oldVscode.filter((s) => s.state !== "ready");
        go.forEach((s) => listFor("vscode").push({ name: s.name, enabled: s.enabled, entry: { ...s.entry, tools: ["*"] } }));
        return go.map((s) => s.name);
      }
      case "save_server": {
        const servers = listFor(a.client);
        const i = servers.findIndex((s) => s.name === (a.originalName ?? a.name));
        if (i >= 0) servers[i] = { ...servers[i], name: a.name, entry: a.entry };
        else servers.push({ name: a.name, enabled: true, entry: a.entry });
        console.log("[mock] saved", a.client, a.name, JSON.stringify(a.entry));
        return null;
      }
      case "import_servers":
        return Object.entries(a.servers).map(([name, entry]) => (listFor(a.client).push({ name, enabled: true, entry: entry as any }), { name, ok: true, error: null }));
      case "delete_server": if (a.client === "vscode:old") { oldVscode = oldVscode.filter((s) => s.name !== a.name); return null; } { const servers = listFor(a.client); servers.splice(servers.findIndex((s) => s.name === a.name), 1); return null; }
      case "list_backups": return [];
      case "restart_claude": case "restart_app": await new Promise((r) => setTimeout(r, 1500)); return Date.now();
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
