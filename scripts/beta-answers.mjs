// Downloads the beta answers from mcpyoyo.com/beta into two spreadsheets that open in Numbers or Excel:
//   pitch/beta-test/answers/testers.csv    who joined, and the order in which they earned a free Pro license
//   pitch/beta-test/answers/feedback.csv   everything they sent
// That folder is private and never goes to GitHub. Run: npm run beta:answers
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "pitch", "beta-test", "answers");
const where = process.argv.includes("--local") ? "--local" : "--remote";
const query = (sql) => {
  const raw = execFileSync("npx", ["wrangler", "d1", "execute", "mcpyoyo-beta", where, "--json", "--command", sql], { cwd: path.join(root, "website"), encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  return JSON.parse(raw)[0].results;
};

// Earned = joined AND sent test results. The place counts from whichever of the two came later.
const testers = query(`
  WITH results AS (SELECT email, MIN(created_at) AS sent FROM feedback WHERE kind = 'test' GROUP BY email),
       earned AS (SELECT t.email, ROW_NUMBER() OVER (ORDER BY MAX(t.created_at, r.sent), t.id) AS place FROM testers t JOIN results r USING (email))
  SELECT t.created_at AS "Joined (UTC)", t.name AS "Name", t.email AS "Email", t.computer AS "Computer", t.apps AS "AI apps",
         t.wordpress AS "WordPress", COALESCE(e.place, '') AS "Place (first 50 get Pro)"
  FROM testers t LEFT JOIN earned e USING (email) ORDER BY t.id`);
const feedback = query(`
  SELECT f.created_at AS "Sent (UTC)", f.name AS "Name", f.email AS "Email", CASE WHEN t.id IS NULL THEN 'no' ELSE 'yes' END AS "Joined",
         f.kind AS "Kind", f.message AS "Message", f.reached AS "Stopped at step", f.minutes AS "Minutes to first connection",
         f.before AS "How they did it before", f.disappointed AS "Disappointed", f.pay_for AS "Would pay for", f.version AS "Version",
         CASE f.quote_ok WHEN 1 THEN 'yes' ELSE 'no' END AS "May quote"
  FROM feedback f LEFT JOIN testers t USING (email) ORDER BY f.id`);

// Strangers write these cells, so stop a spreadsheet from running one as a formula.
const cell = (v) => {
  const s = String(v ?? "");
  return `"${(/^\s*[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};
const csv = (rows) => "\ufeff" + (rows.length ? [Object.keys(rows[0]), ...rows.map(Object.values)].map((r) => r.map(cell).join(",")).join("\r\n") : "No answers yet") + "\r\n";

fs.mkdirSync(out, { recursive: true, mode: 0o700 });
fs.writeFileSync(path.join(out, "testers.csv"), csv(testers), { mode: 0o600 });
fs.writeFileSync(path.join(out, "feedback.csv"), csv(feedback), { mode: 0o600 });
console.log(`${testers.length} joined, ${feedback.length} messages. Saved in pitch/beta-test/answers`);
