// `tauri build` refuses to run when the npm and Rust halves of Tauri are on different minor
// versions. Dependency updates arrive separately for each half, so check it on every change.
import fs from "node:fs";

const npm = JSON.parse(fs.readFileSync("package-lock.json", "utf8")).packages;
const cargo = fs.readFileSync("src-tauri/Cargo.lock", "utf8");
const minor = (v) => v?.split(".").slice(0, 2).join(".");
let bad = 0;
for (const [key, { version }] of Object.entries(npm)) {
  const name = key.match(/^node_modules\/@tauri-apps\/(api|plugin-.+)$/)?.[1];
  if (!name) continue;
  const crate = name === "api" ? "tauri" : `tauri-${name}`;
  const rust = cargo.match(new RegExp(`name = "${crate}"\\nversion = "([^"]+)"`))?.[1];
  const ok = minor(rust) === minor(version);
  console.log(`${ok ? "ok " : "BAD"} @tauri-apps/${name} ${version} / ${crate} ${rust}`);
  if (!ok) bad++;
}
if (bad) {
  console.error("Update both halves together (npm update … and cargo update -p …).");
  process.exit(1);
}
