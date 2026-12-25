// The two forms on mcpyoyo.com/beta: "Join the beta" and "Send feedback".
// Answers go to a private D1 database. IP addresses are used only to limit how often someone can send;
// they are never saved with the answers. Nothing a visitor types is written to the logs.

const MAX_BODY = 24_000;
const PER_EMAIL_PER_DAY = 20;

const COMPUTERS = ["mac-apple-silicon", "mac-intel", "windows", "linux"];
const APPS = ["claude-desktop", "claude-code", "vscode", "gemini", "codex", "cursor", "other"];
const KINDS = ["bug", "confusing", "idea", "test"];
const REACHED = ["all", "1", "2", "3", "4", "5"];
const MINUTES = ["under-5", "5-15", "15-30", "over-30", "never"];
const DISAPPOINTED = ["very", "a-little", "not"];

class FormError extends Error {
  constructor(message, field) {
    super(message);
    this.field = field;
  }
}
class FormErrors extends Error {
  constructor(list) {
    super("The form has mistakes.");
    this.fields = Object.fromEntries(list.map((e) => [e.field, e.message]));
  }
}
// Check every field, in page order, so people see all their mistakes at once.
function check(fields) {
  const row = {};
  const errors = [];
  for (const [name, read] of Object.entries(fields)) {
    try {
      row[name] = read();
      if (typeof row[name] === "string" && name !== "email" && looksSecret(row[name])) {
        throw new FormError("This looks like it contains a password or key. Please remove it, then send again. Nothing was saved.", name);
      }
    } catch (e) {
      if (!(e instanceof FormError)) throw e;
      errors.push(e);
    }
  }
  if (errors.length) throw new FormErrors(errors);
  return row;
}

const text = (v) => (typeof v === "string" ? v.replace(/\r\n/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim() : "");

function required(data, field, max, message) {
  const v = text(data[field]);
  if (!v) throw new FormError(message, field);
  return limited(v, field, max);
}
function limited(v, field, max) {
  if (v.length > max) throw new FormError(`Please shorten this to ${max} characters.`, field);
  return v;
}
function choice(data, field, allowed, message) {
  const v = text(data[field]);
  if (!allowed.includes(v)) throw new FormError(message, field);
  return v;
}
function email(data) {
  const v = required(data, "email", 200, "Enter your email address.").toLowerCase();
  if (!/^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]{2,}$/.test(v)) throw new FormError("Check your email address. It should look like name@example.com.", "email");
  return v;
}

// People paste error messages and settings here, so refuse anything that looks like a key before it is saved.
const SECRET = [
  /\b(?:sk|pk|rk)[-_][A-Za-z0-9_-]{16,}/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}/,
  /\bshp(?:at|ss|ca|pa)_[A-Za-z0-9]{16,}|\bfigd_[A-Za-z0-9_-]{16,}|\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /\bAKIA[A-Z0-9]{16}\b|\bAIza[A-Za-z0-9_-]{30,}/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
  /\b(?:basic|bearer)\s+[A-Za-z0-9+/_.~-]{16,}={0,2}/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
];
export function looksSecret(v) {
  if (SECRET.some((re) => re.test(v))) return true;
  // WordPress application password: six groups of four. The digit check keeps ordinary four-letter words out.
  const wp = v.match(/\b(?:[A-Za-z0-9]{4} ){5}[A-Za-z0-9]{4}\b/g) || [];
  return wp.some((m) => /\d/.test(m));
}

export function readJoin(data) {
  return check({
    name: () => required(data, "name", 100, "Enter your name."),
    email: () => email(data),
    computer: () => choice(data, "computer", COMPUTERS, "Choose your computer."),
    apps: () => {
      const apps = Array.isArray(data.apps) ? APPS.filter((a) => data.apps.includes(a)) : [];
      if (!apps.length) throw new FormError("Switch on at least one app.", "apps");
      return apps.join(", ");
    },
    wordpress: () => choice(data, "wordpress", ["yes", "no"], "Choose yes or no."),
  });
}

export function readFeedback(data) {
  const test = data.kind === "test";
  const ifTest = (read) => () => (test ? read() : "");
  return check({
    kind: () => choice(data, "kind", KINDS, "Choose what you want to send."),
    reached: ifTest(() => choice(data, "reached", REACHED, "Choose how far you got.")),
    minutes: ifTest(() => choice(data, "minutes", MINUTES, "Choose how long it took.")),
    message: () => required(data, "message", 4000, test ? "Tell us what was confusing. If nothing was, say so." : "Tell us a little more."),
    disappointed: ifTest(() => choice(data, "disappointed", DISAPPOINTED, "Choose one answer.")),
    before: ifTest(() => limited(text(data.before), "before", 1000)),
    pay_for: ifTest(() => limited(text(data.pay_for), "pay_for", 1000)),
    version: () => limited(text(data.version), "version", 60),
    name: () => required(data, "name", 100, "Enter your name."),
    email: () => email(data),
    quote_ok: () => (data.quote_ok === true ? 1 : 0),
  });
}

const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

async function insert(db, table, row) {
  const cols = Object.keys(row); // our own names from readJoin/readFeedback, never the visitor's
  const sql = `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})${table === "testers" ? " ON CONFLICT(email) DO NOTHING" : ""}`;
  await db.prepare(sql).bind(...Object.values(row)).run();
}

export async function handleBeta(request, env, url) {
  const action = url.pathname.slice("/api/beta/".length);
  if (action !== "join" && action !== "feedback") return json(404, { error: "Not found." });
  if (request.method !== "POST") return json(405, { error: "Send this form from the beta page." });
  if (request.headers.get("Origin") !== url.origin || !(request.headers.get("Content-Type") || "").startsWith("application/json")) {
    return json(403, { error: "Send this form from the beta page." });
  }
  const { success } = await env.BETA_LIMIT.limit({ key: request.headers.get("CF-Connecting-IP") || "unknown" });
  if (!success) return json(429, { error: "That's a lot of messages at once. Please wait a minute, then send again." });

  let data;
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY) return json(413, { error: "That's too long to send. Please shorten your answers." });
    data = JSON.parse(raw);
  } catch {
    return json(400, { error: "The form didn't arrive properly. Please send it again." });
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return json(400, { error: "The form didn't arrive properly. Please send it again." });

  // Hidden field that people never see. Bots fill it in; tell them it worked and save nothing.
  if (text(data.company)) return json(200, { ok: true });

  try {
    if (action === "join") {
      // Same answer whether or not the email is already on the list, so nobody can check who joined.
      await insert(env.BETA_DB, "testers", readJoin(data));
    } else {
      const row = readFeedback(data);
      const today = await env.BETA_DB.prepare("SELECT COUNT(*) AS n FROM feedback WHERE email = ? AND created_at > datetime('now', '-1 day')").bind(row.email).first("n");
      if (today >= PER_EMAIL_PER_DAY) return json(429, { error: "You've sent a lot today, thank you! Please send the rest tomorrow, or email hello@mcpyoyo.com." });
      await insert(env.BETA_DB, "feedback", row);
    }
    return json(200, { ok: true });
  } catch (e) {
    if (e instanceof FormErrors) return json(422, { fields: e.fields });
    console.error("beta form could not be saved:", action, e.name); // never the answers
    return json(500, { error: "We couldn't save this. Please try again, or email hello@mcpyoyo.com." });
  }
}
