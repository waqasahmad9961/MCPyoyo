import test from "node:test";
import assert from "node:assert/strict";
import { handleBeta, looksSecret, readFeedback, readJoin } from "./beta.mjs";

const join = { name: "Sara", email: "Sara@Example.com", computer: "mac-intel", apps: ["cursor", "vscode", "nonsense"], wordpress: "yes" };
const report = { name: "Sara", email: "sara@example.com", kind: "bug", message: "The switch did nothing." };

test("join: cleans up and keeps only known apps", () => {
  assert.deepEqual(readJoin(join), { name: "Sara", email: "sara@example.com", computer: "mac-intel", apps: "vscode, cursor", wordpress: "yes" });
});
test("join: says which field is wrong", () => {
  for (const [field, value] of [["name", " "], ["email", "sara@"], ["computer", "amiga"], ["apps", []], ["wordpress", ""]]) {
    assert.throws(() => readJoin({ ...join, [field]: value }), (e) => field in e.fields);
  }
});
test("join: reports every mistake at once, in page order", () => {
  assert.throws(() => readJoin({}), (e) => Object.keys(e.fields).join() === "name,email,computer,apps,wordpress");
});
test("feedback: only test results need the test questions", () => {
  assert.equal(readFeedback(report).reached, "");
  assert.throws(() => readFeedback({ ...report, kind: "test" }), (e) => "reached" in e.fields);
  assert.equal(readFeedback({ ...report, kind: "test", reached: "2", minutes: "never", disappointed: "not" }).reached, "2");
  assert.equal(readFeedback({ ...report, quote_ok: "yes" }).quote_ok, 0);
});
test("feedback: refuses anything that looks like a key", () => {
  const fake = "A".repeat(24);
  for (const s of [`sk-${fake}`, `ghp_${fake}`, `Authorization: Basic ${fake}==`, "ab1d EFgh ijkl MNop qrst UVwx"]) {
    assert.ok(looksSecret(s), s);
    assert.throws(() => readFeedback({ ...report, message: `it said ${s}` }), (e) => "message" in e.fields);
  }
  for (const s of ["that does work when used with Cursor", "basic setup worked", "version 0.1.0 beta 6", "/Users/sara/Library/Application Support/Claude"]) assert.ok(!looksSecret(s), s);
});

const url = new URL("https://mcpyoyo.com/api/beta/join");
const env = (allowed = true) => {
  const saved = [];
  return { saved, BETA_LIMIT: { limit: async () => ({ success: allowed }) }, BETA_DB: { prepare: (sql) => ({ bind: (...v) => ({ run: async () => saved.push([sql, v]), first: async () => 0 }) }) } };
};
const post = (body, headers = {}) => new Request(url, { method: "POST", headers: { Origin: url.origin, "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });

test("handler: saves, and blocks other sites, floods and bots", async () => {
  const ok = env();
  assert.equal((await handleBeta(post(join), ok, url)).status, 200);
  assert.equal(ok.saved.length, 1);
  const e = env();
  assert.equal((await handleBeta(post(join, { Origin: "https://evil.example" }), e, url)).status, 403);
  assert.equal((await handleBeta(post({ ...join, company: "x" }), e, url)).status, 200);
  assert.equal((await handleBeta(post({ ...join, name: "x".repeat(30000) }), e, url)).status, 413);
  assert.equal((await handleBeta(new Request(url), e, url)).status, 405);
  assert.equal(e.saved.length, 0);
  assert.equal((await handleBeta(post(join), env(false), url)).status, 429);
});
