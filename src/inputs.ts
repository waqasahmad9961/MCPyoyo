import { Entry, isSecretKey } from "./api";

/**
 * Finds the values a pasted server still needs from the user (passwords, API keys,
 * site URLs) so we can ask for them in plain fields instead of making people edit JSON.
 */

export type Input =
  | { id: string; kind: "env"; key: string; label: string; secret: boolean; hint?: string; value: string }
  | { id: string; kind: "arg"; index: number; label: string; secret: boolean; hint?: string; value: string }
  | { id: string; kind: "url"; label: string; secret: false; hint?: string; value: string }
  // A remote server's header; `prefix` (e.g. "Bearer ") is kept in front of what the user types.
  | { id: string; kind: "header"; key: string; prefix: string; label: string; secret: boolean; hint?: string; value: string }
  | {
      // "Authorization: Basic <base64(user:pass)>", as WordPress application passwords use.
      id: string;
      kind: "basic";
      target: { index: number } | { envKey: string } | { headerKey: string };
      label: string;
      secret: true;
      hint?: string;
      value: string;
      username: string;
    };

const PLACEHOLDER_RE =
  /\b(your|my)[\s_-]?[a-z]|replace[\s_-]?(me|this|with)|changeme|placeholder|x{4,}|\*{4,}|^<[^>]+>$|^\[[^\]]+\]$|^\{\{.+\}\}$|^\.{3}$|^todo$|(example|yoursite|yourdomain|your-site|mysite)\.(com|org|net)/i;

export const isPlaceholder = (v: string) => !v.trim() || PLACEHOLDER_RE.test(v.trim());

const VAR_RE = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;
const HAS_VAR = /\$\{[A-Za-z_][A-Za-z0-9_]*\}/;
const BASIC_RE = /^(\s*authorization\s*:\s*basic\s+)(.*)$/i;

const prettify = (key: string) =>
  key
    .replace(/[_-]+/g, " ")
    .toLowerCase()
    .replace(/\b(api|url|id|wp|mcp|ssh|jwt)\b/g, (w) => w.toUpperCase())
    .replace(/^./, (c) => c.toUpperCase());

const isWordPressy = (e: Entry) =>
  /wp-json|wordpress|elementor|woocommerce/i.test(JSON.stringify(e)) ||
  Object.keys(e.env ?? {}).some((k) => /^WP_|WORDPRESS/i.test(k));

function hintFor(key: string, e: Entry): string | undefined {
  const wp = isWordPressy(e);
  if (/pass/i.test(key) && wp)
    return "A WordPress application password: WP Admin → Users → Profile → Application Passwords. Not your login password.";
  if (/user/i.test(key) && wp) return "Your WordPress username (the one that created the application password).";
  if (/url|host|site|endpoint/i.test(key)) return "Full address, starting with https://";
  if (isSecretKey(key)) return "Paste the key from the service's dashboard. It's saved only on this Mac.";
  return undefined;
}

export function findInputs(entry: Entry): Input[] {
  const out: Input[] = [];
  const env = entry.env ?? {};
  const args = entry.args ?? [];
  const asked = new Set<string>();

  // Basic auth headers: ask for username + password and encode them ourselves.
  const basicTargets = new Set<string>();
  args.forEach((a, index) => {
    const m = a.match(BASIC_RE);
    if (!m) return;
    const rest = m[2].trim();
    const varName = [...rest.matchAll(VAR_RE)][0]?.[1];
    if (varName) {
      if (isPlaceholder(env[varName] ?? "")) {
        basicTargets.add(varName);
        out.push(basicInput({ envKey: varName }, `basic-env-${varName}`));
      }
    } else if (isPlaceholder(rest)) {
      basicTargets.add(`#${index}`);
      out.push(basicInput({ index }, `basic-arg-${index}`));
    }
  });

  // ${VAR} references in args whose value is missing or a placeholder.
  args.forEach((a) => {
    for (const m of a.matchAll(VAR_RE)) {
      const key = m[1];
      if (basicTargets.has(key) || asked.has(key)) continue;
      if (isPlaceholder(env[key] ?? "")) {
        asked.add(key);
        out.push(envInput(key, entry));
      }
    }
  });

  // Env values that are empty or placeholders.
  for (const [key, value] of Object.entries(env)) {
    if (basicTargets.has(key) || asked.has(key)) continue;
    if (isPlaceholder(value)) {
      asked.add(key);
      out.push(envInput(key, entry));
    }
  }

  // Args that are placeholders (e.g. "https://your-site.com/wp-json/mcp", "<API_KEY>").
  args.forEach((a, index) => {
    if (BASIC_RE.test(a) || HAS_VAR.test(a)) return;
    if (a.startsWith("-") || !isPlaceholder(a)) return;
    const prev = args[index - 1] ?? "";
    const isUrl = /^https?:\/\//i.test(a);
    const label = isUrl ? "Server URL" : prev.startsWith("-") ? prettify(prev.replace(/^-+/, "")) : `Argument ${index + 1}`;
    const secret = isSecretKey(prev) || isSecretKey(a);
    out.push({
      id: `arg-${index}`,
      kind: "arg",
      index,
      label,
      secret,
      hint: isUrl ? "Replace the example address with your real one." : undefined,
      value: isUrl ? a : "",
    });
  });

  // Remote servers (Claude Code "type": "http"): placeholder URL and headers.
  if (entry.url && !entry.command) {
    if (isPlaceholder(entry.url)) {
      out.push({ id: "url", kind: "url", label: "Server URL", secret: false, hint: "Replace the example address with your real one.", value: entry.url });
    }
    for (const [key, raw] of Object.entries(entry.headers ?? {})) {
      const basic = raw.match(/^basic\s+(.*)$/i);
      if (basic && (isPlaceholder(basic[1]) || HAS_VAR.test(basic[1]))) {
        out.push(basicInput({ headerKey: key }, `basic-header-${key}`));
        continue;
      }
      const bearer = raw.match(/^(bearer\s+)(.*)$/i);
      const rest = bearer ? bearer[2] : raw;
      if (isPlaceholder(rest)) {
        out.push({
          id: `header-${key}`,
          kind: "header",
          key,
          prefix: bearer ? bearer[1] : "",
          label: bearer ? `${key} token` : `${key} header`,
          secret: isSecretKey(key) || !!bearer,
          hint: bearer ? "Paste the token only; “Bearer ” is added for you." : hintFor(key, entry),
          value: "",
        });
      }
    }
  }

  return out;

  function envInput(key: string, e: Entry): Input {
    const current = e.env?.[key] ?? "";
    const prefill = /^https?:\/\//i.test(current) ? current : ""; // edit just the domain
    return { id: `env-${key}`, kind: "env", key, label: prettify(key), secret: isSecretKey(key), hint: hintFor(key, e), value: prefill };
  }
  function basicInput(target: { index: number } | { envKey: string } | { headerKey: string }, id: string): Input {
    return {
      id,
      kind: "basic",
      target,
      label: isWordPressy(entry) ? "WordPress login" : "Login",
      secret: true,
      hint: isWordPressy(entry)
        ? "Your WordPress username and an application password (WP Admin → Users → Profile → Application Passwords)."
        : "Username and password for this server. They're encoded into the login header for you.",
      value: "",
      username: "",
    };
  }
}

/** Filled in, and (for non-secrets) no longer an example value. */
export const inputComplete = (i: Input) =>
  i.value.trim() !== "" &&
  (i.secret || !isPlaceholder(i.value)) &&
  (i.kind !== "basic" || i.username.trim() !== "");

/** UTF-8 safe base64. */
const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));

export function applyInputs(entry: Entry, inputs: Input[]): Entry {
  const e: Entry = { ...entry, args: entry.args ? [...entry.args] : undefined, env: entry.env ? { ...entry.env } : undefined };
  for (const i of inputs) {
    const value = i.value.trim();
    if (i.kind === "env") {
      e.env = { ...(e.env ?? {}), [i.key]: value };
    } else if (i.kind === "arg") {
      e.args![i.index] = value;
    } else if (i.kind === "url") {
      e.url = value;
    } else if (i.kind === "header") {
      e.headers = { ...(e.headers ?? {}), [i.key]: i.prefix + value };
    } else {
      const encoded = `Basic ${b64(`${i.username.trim()}:${value}`)}`;
      if ("headerKey" in i.target) {
        e.headers = { ...(e.headers ?? {}), [i.target.headerKey]: encoded };
      } else if ("envKey" in i.target) {
        e.env = { ...(e.env ?? {}), [i.target.envKey]: encoded };
        // "Authorization: Basic ${AUTH}" would double the word "Basic"; point the header at the full value.
        const key = i.target.envKey;
        e.args = e.args!.map((a) => (BASIC_RE.test(a) && a.includes(`\${${key}}`) ? `Authorization: \${${key}}` : a));
      } else {
        e.args![i.target.index] = `Authorization: ${encoded}`;
      }
    }
  }
  if (!e.args) delete e.args;
  if (!e.env) delete e.env;
  return e;
}

/** Hosts this server will talk to, for the review screen. */
export function hostsOf(entry: Entry): string[] {
  const hosts = new Set<string>();
  const texts = [entry.url ?? "", ...(entry.args ?? []), ...Object.values(entry.env ?? {})];
  for (const t of texts)
    for (const m of String(t).matchAll(/https?:\/\/[^\s"'/]+/g)) {
      try {
        hosts.add(new URL(m[0]).host);
      } catch {
        /* ignore */
      }
    }
  return [...hosts];
}
