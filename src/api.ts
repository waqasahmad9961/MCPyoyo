import { invoke } from "@tauri-apps/api/core";

export type Entry = {
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  /** Claude Code: "stdio" | "http" | "sse" | "ws". */
  type?: string;
  headers?: Record<string, string>;
  [key: string]: unknown;
};

export type ServerInfo = { name: string; enabled: boolean; entry: Entry };
/** A server still in VS Code's old file; `reason` says why it can't simply be moved. */
export type OldServer = ServerInfo & { state: "ready" | "review" | "exists"; reason: string | null };
export type BackupInfo = { file_name: string; size: number; modified_ms: number };
export type ImportResult = { name: string; ok: boolean; error: string | null };
export type ClientStatus = {
  config_path: string;
  config_exists: boolean;
  /** The app's window is open (apps MCPyoyo can restart: Claude, Cursor, VS Code, Codex). */
  claude_running: boolean;
  /** MCPyoyo can quit and reopen this app. False for terminal tools (Claude Code, Gemini CLI). */
  can_restart: boolean;
  is_override: boolean;
  access_granted: boolean;
  /** The app seems to be on this Mac. */
  installed: boolean;
};
export type ProjectScope = { path: string; name: string; local_count: number; shared_count: number; exists: boolean };
export type AppProject = { path: string; name: string; count: number; exists: boolean };
export type CodeScopes = { user_count: number; projects: ProjectScope[] };
export type Connection = { name: string; state: "connected" | "failed" | "starting" | "waiting"; detail: string | null };
export type ProbeResult = {
  ok: boolean;
  server_name: string | null;
  server_version: string | null;
  tools: string[];
  error: string | null;
  stderr: string;
  elapsed_ms: number;
};

/** False when the UI is opened in a normal browser (e.g. localhost:1420) instead of the app. */
export const inApp = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export const api = {
  status: (client: string) => invoke<ClientStatus>("client_status", { client }),
  setAccess: (client: string, allowed: boolean) => invoke<void>("set_access", { client, allowed }),
  list: (client: string) => invoke<ServerInfo[]>("list_servers", { client }),
  setEnabled: (client: string, name: string, enabled: boolean) =>
    invoke<void>("set_enabled", { client, name, enabled }),
  save: (client: string, originalName: string | null, name: string, entry: Entry) =>
    invoke<void>("save_server", { client, originalName, name, entry }),
  import: (client: string, servers: Record<string, Entry>) =>
    invoke<ImportResult[]>("import_servers", { client, servers }),
  remove: (client: string, name: string) => invoke<void>("delete_server", { client, name }),
  backups: (client: string) => invoke<BackupInfo[]>("list_backups", { client }),
  restore: (client: string, fileName: string) => invoke<void>("restore_backup", { client, fileName }),
  test: (entry: Entry) => invoke<ProbeResult>("test_server", { entry }),
  log: (name: string) => invoke<string>("read_server_log", { name }),
  /** Returns the time Claude was reopened (ms), for connectionStatus. */
  restartClaude: () => invoke<number>("restart_claude"),
  /** Quit and reopen a desktop app ("claude-desktop", "cursor", "vscode", "codex"). Returns the reopen time (ms). */
  restartApp: (app: string) => invoke<number>("restart_app", { app }),
  connectionStatus: (names: string[], sinceMs: number) =>
    invoke<Connection[]>("claude_connection_status", { names, sinceMs }),
  codeScopes: () => invoke<CodeScopes>("claude_code_scopes"),
  appProjects: (appId: string) => invoke<AppProject[]>("app_projects", { appId }),
  /** Opens a folder picker; resolves to the chosen path, or null if cancelled. */
  addProject: (appId: string) => invoke<string | null>("add_project", { appId }),
  forgetProject: (appId: string, path: string) => invoke<void>("forget_project", { appId, path }),
  vscodeOld: (client: string) => invoke<OldServer[]>("vscode_old_servers", { client }),
  /** Moves what can be moved to the new file; resolves to the names that moved. */
  vscodeMove: (client: string) => invoke<string[]>("vscode_move_servers", { client }),
  revealConfig: (client: string) => invoke<void>("reveal_config", { client }),
  revealBackups: (client: string) => invoke<void>("reveal_backups", { client }),
};

export const errText = (e: unknown) => (typeof e === "string" ? e : e instanceof Error ? e.message : JSON.stringify(e));

const SECRET_RE = /(key|token|secret|pass|pwd|auth|credential|cookie|session|bearer|private)/i;
export const isSecretKey = (k: string) => SECRET_RE.test(k);

/** Short label for what kind of server this is. */
export function kindOf(e: Entry): string {
  if (e.httpUrl && !e.command) return "remote";
  if (e.url && !e.command) return e.type === "sse" ? "remote · sse" : "remote";
  const cmd = (e.command ?? "").split(/[\\/]/).pop() ?? "";
  if ((e.args ?? []).includes("mcp-remote")) return "remote";
  if (["npx", "npx.cmd", "node", "bunx"].includes(cmd)) return "node";
  if (["uvx", "uv", "python", "python3", "pipx"].includes(cmd)) return "python";
  if (cmd === "docker") return "docker";
  return "custom";
}

/** One-line command summary with likely secrets hidden. */
export function summary(e: Entry): string {
  if (e.httpUrl && !e.url && !e.command) e = { ...e, url: e.httpUrl as string };
  if (e.url && !e.command) {
    const h = Object.keys(e.headers ?? {});
    return h.length ? `${e.url}  (${h.map((k) => (isSecretKey(k) ? `${k}: ••••` : k)).join(", ")})` : e.url;
  }
  const args = (e.args ?? []).map((a, i, all) => {
    const prev = all[i - 1] ?? "";
    if (/^--?[\w-]*(token|key|secret|password)[\w-]*=/i.test(a)) return a.replace(/=.*/, "=••••");
    if (/^--?[\w-]*(token|key|secret|password)/i.test(prev) || /^bearer\s/i.test(a) || /authorization:/i.test(a))
      return "••••";
    return /\s/.test(a) ? JSON.stringify(a) : a;
  });
  return [e.command, ...args].join(" ");
}

/** Things the user should revoke/clean up when removing a server for good. */
export function cleanupHints(e: Entry): { secrets: string[]; hosts: string[] } {
  const secrets = [
    ...Object.keys(e.env ?? {}).filter(isSecretKey),
    ...Object.keys(e.headers ?? {}).filter(isSecretKey).map((k) => `${k} header`),
  ];
  const hosts = new Set<string>();
  const texts = [e.url ?? "", ...(e.args ?? []), ...Object.values(e.env ?? {})];
  for (const t of texts) {
    for (const m of String(t).matchAll(/https?:\/\/[^\s"'/]+/g)) {
      try {
        hosts.add(new URL(m[0]).host);
      } catch {
        /* ignore */
      }
    }
  }
  (e.args ?? []).forEach((a, i, all) => {
    if (/authorization/i.test(a)) secrets.push("Authorization header");
    else if (/^--?[\w-]*(token|key|secret|password)/i.test(a) && i + 1 < all.length) secrets.push(a.split("=")[0]);
  });
  return { secrets: [...new Set(secrets)], hosts: [...hosts] };
}
