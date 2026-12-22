// Builds the website's link-preview image (1280×640).
// Run: node design/brand/og.mjs   (writes website/assets/img/og.png)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import opentype from "opentype.js";
import { Resvg } from "@resvg/resvg-js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const font = (f) => opentype.loadSync(path.join(root, "node_modules/@fontsource", f));
const display = font("archivo/files/archivo-latin-900-normal.woff");
const mono = font("space-mono/files/space-mono-latin-400-normal.woff");
const monoBold = font("space-mono/files/space-mono-latin-700-normal.woff");

const CLAY = "#C15334", BONE = "#F4E9DC", ACID = "#B6FF2E", INK = "#1A1915";
const text = (f, t, x, y, size, fill, letterSpacing = 0) =>
  `<path fill="${fill}" d="${f.getPath(t, x, y, size, { letterSpacing }).toPathData(2)}"/>`;

const logo = fs.readFileSync(path.join(root, "website/assets/img/logo-web-on-clay.svg"), "utf8");
const [, , vw, vh] = logo.match(/viewBox="([^"]+)"/)[1].split(" ").map(Number);
const logoTag = logo.replace(/<svg[^>]*>/, `<svg x="88" y="72" width="240" height="${(240 * vh) / vw}" viewBox="0 0 ${vw} ${vh}">`);

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="640" viewBox="0 0 1280 640">
<rect width="1280" height="640" fill="${CLAY}"/>${logoTag}
${text(display, "Connect your", 86, 262, 90, BONE, -0.035)}
${text(display, "websites to", 86, 346, 90, BONE, -0.035)}
${text(display, "your AI apps.", 86, 430, 90, ACID, -0.035)}
<rect x="984" y="190" width="200" height="100" rx="50" fill="${INK}"/><circle cx="1132" cy="240" r="30" fill="${ACID}"/>
<rect x="989" y="321" width="190" height="90" rx="45" fill="none" stroke="#EBD5C8" stroke-width="10"/><circle cx="1036" cy="366" r="26" fill="none" stroke="#EBD5C8" stroke-width="8"/>
${text(mono, "Claude · VS Code · Gemini CLI · Codex · Cursor", 88, 564, 20, BONE)}
<rect x="996" y="517" width="188" height="53" rx="26.5" fill="${ACID}"/>${text(monoBold, "mcpyoyo.com", 1016, 552, 22.4, INK)}
</svg>`;
fs.writeFileSync(path.join(root, "website/assets/img/og.png"), new Resvg(svg).render().asPng());
