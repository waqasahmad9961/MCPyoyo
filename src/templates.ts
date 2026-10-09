import type { Entry } from "./api";

/** `apps`: only offer the template for these apps (default: all). */
export type Template = { id: string; label: string; hint: string; name: string; entry: Entry; apps?: string[] };

export const TEMPLATES: Template[] = [
  {
    id: "npx",
    label: "Node package (npx)",
    hint: "Most MCP servers are npm packages. Replace the package name; add extra arguments on new lines.",
    name: "",
    entry: { command: "npx", args: ["-y", "@scope/package-name"] },
  },
  {
    id: "uvx",
    label: "Python package (uvx)",
    hint: "Python servers usually run with uvx (from uv). Replace the package name.",
    name: "",
    entry: { command: "uvx", args: ["package-name"] },
  },
  {
    id: "http",
    label: "Remote URL",
    hint: "Claude Code connects to hosted MCP servers directly. For a token, set the Authorization header below.",
    name: "",
    entry: { type: "http", url: "https://example.com/mcp", headers: { Authorization: "Bearer YOUR_TOKEN" } },
    apps: ["claude-code"],
  },
  {
    id: "remote",
    label: "Remote URL (via mcp-remote)",
    apps: ["claude-desktop"],
    hint: "Connects Claude Desktop to a hosted MCP server URL. For a token, keep the --header lines and set AUTH_HEADER below.",
    name: "",
    entry: {
      command: "npx",
      args: ["-y", "mcp-remote", "https://example.com/mcp", "--header", "Authorization:${AUTH_HEADER}"],
      env: { AUTH_HEADER: "Bearer YOUR_TOKEN" },
    },
  },
  {
    id: "docker",
    label: "Docker image",
    hint: "Runs a server from a Docker image. Pass each env variable with “-e”, “NAME” lines before the image.",
    name: "",
    entry: { command: "docker", args: ["run", "-i", "--rm", "image/name"] },
  },
  {
    id: "filesystem",
    label: "Filesystem (official)",
    hint: "Lets Claude read and write files in the folders you list (one folder per line after the package).",
    name: "filesystem",
    entry: { command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", "/Users/you/Documents"] },
  },
  {
    id: "custom",
    label: "Custom command",
    hint: "Any program that speaks MCP over stdio. Use a full path if the command isn't found.",
    name: "",
    entry: { command: "" },
  },
];

/**
 * Understands the shapes people paste: a full config ({"mcpServers": {...}}),
 * a map of servers ({"name": {...}}), or a single entry ({"command": ...}).
 */
export function parsePasted(text: string): { servers?: Record<string, Entry>; single?: Entry; error?: string } {
  if (/^\s*claude\s+mcp\s+add/.test(text)) return parseClaudeCommand(text);
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch (e) {
    try {
      v = JSON.parse(stripTrailingCommas(text));
    } catch {
      return { error: `Not valid JSON: ${(e as Error).message}` };
    }
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return { error: "Expected a JSON object." };
  const obj = v as Record<string, unknown>;
  const looksLikeEntry = (x: unknown) =>
    !!x && typeof x === "object" && ("command" in (x as object) || "url" in (x as object));
  for (const key of ["mcpServers", "servers"]) {
    if (obj[key] && typeof obj[key] === "object") return { servers: obj[key] as Record<string, Entry> };
  }
  if (looksLikeEntry(obj)) return { single: obj as Entry };
  const values = Object.values(obj);
  if (values.length && values.every(looksLikeEntry)) return { servers: obj as Record<string, Entry> };
  return { error: "Couldn't find a server in this JSON. It needs a \"command\" or a \"url\"." };
}

/** READMEs often show snippets with trailing commas; tolerate them. */
function stripTrailingCommas(s: string) {
  return s.trim().replace(/,(\s*[}\]])/g, "$1");
}

/** Splits a shell command line into words, honouring '…', "…" and backslash-newlines. */
export function shellWords(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let has = false;
  let quote: string | null = null;
  const src = line.replace(/\\\r?\n/g, " ");
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quote) {
      if (c === quote) quote = null;
      else if (c === "\\" && quote === '"' && i + 1 < src.length && /["\\$`]/.test(src[i + 1])) cur += src[++i];
      else cur += c;
    } else if (c === "'" || c === '"') {
      quote = c;
      has = true;
    } else if (c === "\\" && i + 1 < src.length) {
      cur += src[++i];
      has = true;
    } else if (/\s/.test(c)) {
      if (has || cur) out.push(cur);
      cur = "";
      has = false;
    } else {
      cur += c;
      has = true;
    }
  }
  if (has || cur) out.push(cur);
  return out;
}

/**
 * `claude mcp add [--transport http|sse|stdio] [--scope s] [-H "K: V"]… [-e K=V]… <name> <url>`
 * `claude mcp add [options] <name> -- <command> [args…]`
 * `claude mcp add-json <name> '<json>'`
 * Plugins (e.g. Elementor's "Claude Code" tab) often hand out one of these.
 */
function parseClaudeCommand(text: string): { servers?: Record<string, Entry>; error?: string } {
  const w = shellWords(text.trim());
  const sub = w[2];
  let i = 3;
  if (sub === "add-json") {
    const rest = w.slice(3).filter((x) => !x.startsWith("-") || x.startsWith("{"));
    const [name, json] = [rest[0], rest[1]];
    try {
      return name && json ? { servers: { [name]: JSON.parse(json) } } : { error: "Couldn't read this claude mcp add-json command." };
    } catch (e) {
      return { error: `The JSON in this command isn't valid: ${(e as Error).message}` };
    }
  }
  if (sub !== "add") return { error: "Only \"claude mcp add\" and \"claude mcp add-json\" commands can be added." };
  let transport = "stdio";
  const headers: Record<string, string> = {};
  const env: Record<string, string> = {};
  const positional: string[] = [];
  let after: string[] | null = null;
  for (; i < w.length; i++) {
    const a = w[i];
    const next = () => w[++i] ?? "";
    const val = (flag: string) => (a.includes("=") && a.startsWith(flag + "=") ? a.slice(flag.length + 1) : next());
    if (a === "--") {
      after = w.slice(i + 1);
      break;
    } else if (a === "-t" || a.startsWith("--transport")) transport = val("--transport");
    else if (a === "-s" || a.startsWith("--scope")) val("--scope"); // the scope picked in the app wins
    else if (a === "-H" || a.startsWith("--header")) {
      const h = val("--header");
      const at = h.indexOf(":");
      if (at > 0) headers[h.slice(0, at).trim()] = h.slice(at + 1).trim();
    } else if (a === "-e" || a.startsWith("--env")) {
      const kv = val("--env");
      const at = kv.indexOf("=");
      if (at > 0) env[kv.slice(0, at)] = kv.slice(at + 1);
    } else if ((a.startsWith("--client-") || a === "--callback-port") && !a.includes("=")) next();
    else if (a.startsWith("-")) continue;
    else positional.push(a);
  }
  const name = positional[0];
  if (!name) return { error: "This command doesn't name the server." };
  if (after) {
    if (!after.length) return { error: "No command after \"--\"." };
    const e: Entry = { type: "stdio", command: after[0], args: after.slice(1) };
    if (Object.keys(env).length) e.env = env;
    return { servers: { [name]: e } };
  }
  const url = positional[1];
  if (!url) return { error: "This command has no server URL." };
  if (transport === "stdio") transport = "http"; // a URL means remote
  const e: Entry = { type: transport === "streamable-http" ? "http" : transport, url };
  if (Object.keys(headers).length) e.headers = headers;
  return { servers: { [name]: e } };
}
