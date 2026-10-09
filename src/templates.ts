import type { Entry } from "./api";

export type Template = { id: string; label: string; hint: string; name: string; entry: Entry };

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
    id: "remote",
    label: "Remote URL (via mcp-remote)",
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
