// Builds every MCPyoyo brand asset from one geometry: wordmark, icon, favicon,
// social images, in light/dark, with and without background.
// Run: node design/brand/build.mjs   (outputs to design/brand/out)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import opentype from "opentype.js";
import { Resvg } from "@resvg/resvg-js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const out = path.join(here, "out");
fs.mkdirSync(path.join(out, "png"), { recursive: true });
fs.mkdirSync(path.join(out, "svg"), { recursive: true });

const fontDir = path.join(root, "node_modules/@fontsource/space-mono/files");
const bold = opentype.loadSync(path.join(fontDir, "space-mono-latin-700-normal.woff"));
const regular = opentype.loadSync(path.join(fontDir, "space-mono-latin-400-normal.woff"));

export const SLOGAN = "Switch MCP servers on and off for Claude. No JSON required.";

const THEMES = {
  light: { bg: "#FBFAF7", ink: "#1F1D1A", brand: "#D9653B", off: "#B4B2A9", sub: "#6B6862" },
  dark: { bg: "#141311", ink: "#F4F2EC", brand: "#E8794D", off: "#5F5E5A", sub: "#A19D95" },
};

// ---------- geometry (units: px at the master size) ----------
const CAP = 72; // cap height of "MCP"
const F = (CAP / 700) * 1000; // font size giving that cap height
const XH = 56; // x-height: the switches and the y's live in this band
const S = 10; // the one line weight used by every switch and y
const DESC = 28; // how far the y tail drops below the baseline
const KNOB = XH / 2 - S - 4; // knob radius inside a switch

/** "MCP" as outlined paths (no font needed to view the SVG). */
function textPath(font, text, x, baseline, size) {
  const p = font.getPath(text, x, baseline, size);
  const bb = p.getBoundingBox();
  return { d: p.toPathData(2), width: font.getAdvanceWidth(text, size), bb };
}

/** A y made of the switch's line: two strokes, round ends, knob at the tail. */
function yGlyph(x, base, c) {
  const top = base - XH + S / 2;
  const w = 46;
  const tail = { x: x + 9, y: base + DESC };
  const right = { x: x + w, y: top };
  // left arm meets the right stroke just above the baseline
  const meetY = base - S / 2;
  const f = (meetY - right.y) / (tail.y - right.y);
  const meet = { x: right.x + (tail.x - right.x) * f, y: meetY };
  return {
    width: w,
    svg:
      `<path d="M${x} ${top} L${meet.x.toFixed(2)} ${meet.y} M${right.x} ${right.y} L${tail.x} ${tail.y}" ` +
      `fill="none" stroke="${c.ink}" stroke-width="${S}" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<circle cx="${tail.x}" cy="${tail.y}" r="${S * 0.95}" fill="${c.on ?? c.brand}"/>`,
  };
}

/** A line switch sitting on the baseline, filling the x-height band. */
const SWITCH_W = 80;
/** How far a knob ("eye") travels from one end of its switch to the other. */
const EYE_TRAVEL = SWITCH_W - (XH - S);

function switchGlyph(x, base, on, c) {
  const w = SWITCH_W;
  const h = XH - S;
  const y = base - XH + S / 2;
  const color = on ? (c.on ?? c.brand) : c.off;
  const cx = on ? x + w - h / 2 : x + h / 2;
  const knob = on
    ? `<circle cx="${cx}" cy="${y + h / 2}" r="${KNOB}" fill="${color}"/>`
    : `<circle cx="${cx}" cy="${y + h / 2}" r="${KNOB - S / 2}" fill="none" stroke="${color}" stroke-width="${S * 0.75}"/>`;
  return {
    width: w,
    // The knob sits in two groups so the animated logo can move it (eye) and blink it (lid).
    svg: `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}" fill="none" stroke="${color}" stroke-width="${S}"/><g class="eye eye-${on ? "a" : "b"}"><g class="lid">${knob}</g></g>`,
  };
}

/** The wordmark. Returns inner SVG plus its exact bounds. */
function wordmark(c, ox = 0, base = CAP + 4) {
  const parts = [];
  const mcp = textPath(bold, "MCP", ox, base, F);
  parts.push(`<path d="${mcp.d}" fill="${c.brand}"/>`);
  let x = ox + mcp.bb.x2 + 22;
  const seq = [
    (x0) => yGlyph(x0, base, c),
    (x0) => switchGlyph(x0, base, true, c),
    (x0) => yGlyph(x0, base, c),
    (x0) => switchGlyph(x0, base, false, c),
  ];
  const gaps = [9, 12, 9, 0];
  seq.forEach((g, i) => {
    const r = g(x);
    parts.push(r.svg);
    x += r.width + gaps[i];
  });
  const left = mcp.bb.x1;
  return { svg: parts.join(""), x1: left, x2: x, y1: base - CAP, y2: base + DESC + S };
}

function slogan(c, cx, y, width) {
  const size = (width / regular.getAdvanceWidth(SLOGAN, 100)) * 100;
  const w = regular.getAdvanceWidth(SLOGAN, size);
  const p = regular.getPath(SLOGAN, cx - w / 2, y, size);
  return { svg: `<path d="${p.toPathData(2)}" fill="${c.sub}"/>`, size };
}

const svgDoc = (w, h, body, title) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w.toFixed(1)} ${h.toFixed(1)}" width="${Math.round(w)}" height="${Math.round(h)}">` +
  `<title>${title}</title>${body}</svg>\n`;

const files = {};
function save(name, svg) {
  fs.writeFileSync(path.join(out, "svg", name), svg);
  files[name] = svg;
}
function png(name, svg, width, height) {
  const r = new Resvg(svg, { fitTo: { mode: "width", value: width }, background: "rgba(0,0,0,0)" });
  const buf = r.render().asPng();
  fs.writeFileSync(path.join(out, "png", name), buf);
  return buf;
}

// ---------- wordmark: transparent and with background ----------
for (const [mode, c] of Object.entries(THEMES)) {
  const pad = 6;
  const wm = wordmark(c);
  const w = wm.x2 - wm.x1 + pad * 2;
  const h = wm.y2 - wm.y1 + pad * 2;
  const shift = `<g transform="translate(${(pad - wm.x1).toFixed(2)} ${(pad - wm.y1).toFixed(2)})">${wm.svg}</g>`;
  const tr = svgDoc(w, h, shift, "MCPyoyo");
  save(`logo-${mode}-transparent.svg`, tr);
  png(`logo-${mode}-transparent@1x.png`, tr, 600);
  png(`logo-${mode}-transparent@2x.png`, tr, 1200);

  const bp = 48;
  const bw = w + bp * 2;
  const bh = h + bp * 2;
  const bg = svgDoc(
    bw,
    bh,
    `<rect width="${bw}" height="${bh}" rx="28" fill="${c.bg}"/><g transform="translate(${bp} ${bp})">${shift}</g>`,
    "MCPyoyo",
  );
  save(`logo-${mode}-background.svg`, bg);
  png(`logo-${mode}-background@2x.png`, bg, 1400);

  // lockup with slogan
  const sw = w - pad * 2;
  const sl = slogan(c, pad + sw / 2, h + 34, sw);
  const lh = h + 34 + sl.size * 0.5;
  const lock = svgDoc(w, lh, shift + sl.svg, "MCPyoyo: " + SLOGAN);
  save(`logo-${mode}-slogan-transparent.svg`, lock);
  png(`logo-${mode}-slogan-transparent@2x.png`, lock, 1200);
}

// ---------- icon: the "on" switch ----------
/** `track`: optional fill inside the switch (the app icon uses a darker clay). */
function iconSvg({ tile, line, knob, track = "none", size = 512, radius = 112, stroke = 40, label }) {
  const w = size * 0.7;
  const h = size * 0.4;
  const x = (size - w) / 2;
  const y = (size - h) / 2;
  const r = h / 2 - stroke - size * 0.03;
  const bgRect = tile ? `<rect width="${size}" height="${size}" rx="${radius}" fill="${tile}"/>` : "";
  return svgDoc(
    size,
    size,
    `${bgRect}<rect x="${x + stroke / 2}" y="${y + stroke / 2}" width="${w - stroke}" height="${h - stroke}" rx="${(h - stroke) / 2}" fill="${track}" stroke="${line}" stroke-width="${stroke}"/>` +
      `<circle cx="${x + w - h / 2}" cy="${size / 2}" r="${r}" fill="${knob}"/>`,
    label,
  );
}
// Two stacked switches: top "on" (acid dot right), bottom "off" (bone dot left), so the icon
// reads as a toggle at a glance. Used for the app icon and favicons.
function pairIconSvg({ tile, line, knob, offKnob, track = "none", size = 512, radius = 112, stroke = 30, label }) {
  const w = size * 0.6;
  const h = size * 0.27;
  const gap = size * 0.07;
  const x = (size - w) / 2;
  const top = (size - (h * 2 + gap)) / 2;
  const r = h / 2 - stroke - size * 0.022;
  const sw = (y, on) => {
    const cy = y + h / 2;
    const cx = on ? x + w - h / 2 : x + h / 2;
    return `<rect x="${x + stroke / 2}" y="${y + stroke / 2}" width="${w - stroke}" height="${h - stroke}" rx="${(h - stroke) / 2}" fill="${track}" stroke="${line}" stroke-width="${stroke}"${on ? "" : ' opacity="0.9"'}/>` +
      `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${on ? knob : offKnob}"/>`;
  };
  const bgRect = tile ? `<rect width="${size}" height="${size}" rx="${radius}" fill="${tile}"/>` : "";
  return svgDoc(size, size, bgRect + sw(top, true) + sw(top + h + gap, false), label);
}
// The app icon: clay tile, darker clay inside the switch, bone outline, acid "on" dot.
const APP_ICON = { tile: "#C15334", track: "#9C3F25", line: "#F2E8DC", knob: "#B6FF2E" };
const APP_PAIR = { ...APP_ICON, offKnob: "#F2E8DC" };
const ICONS = {
  "icon-app": APP_ICON,
  "icon-orange-tile": { tile: THEMES.light.brand, line: "#FFFFFF", knob: "#FFFFFF" },
  "icon-dark-tile": { tile: THEMES.dark.bg, line: THEMES.dark.brand, knob: THEMES.dark.brand },
  "icon-light-tile": { tile: THEMES.light.bg, line: THEMES.light.brand, knob: THEMES.light.brand },
  "icon-transparent-orange": { tile: null, line: THEMES.light.brand, knob: THEMES.light.brand },
  "icon-transparent-white": { tile: null, line: "#FFFFFF", knob: "#FFFFFF" },
};
for (const [name, opt] of Object.entries(ICONS)) {
  const svg = iconSvg({ ...opt, label: "MCPyoyo icon" });
  save(`${name}.svg`, svg);
  for (const s of [1024, 512, 192, 180]) png(`${name}-${s}.png`, svg, s);
}

// ---------- macOS app icon: tile on Apple's 1024 grid (824 tile + transparent margin) ----------
{
  const inner = pairIconSvg({ ...APP_PAIR, label: "MCPyoyo" })
    .replace(/^<svg[^>]*>/, "")
    .replace(/<\/svg>\s*$/, "")
    .replace(/<title>.*?<\/title>/, "");
  const mac = svgDoc(1024, 1024, `<g transform="translate(100 100) scale(${824 / 512})">${inner}</g>`, "MCPyoyo app icon");
  save("app-icon-macos.svg", mac);
  png("app-icon-macos-1024.png", mac, 1024);
}

// ---------- favicon: heavier line so it survives 16px ----------
const fav = pairIconSvg({ ...APP_PAIR, radius: 120, stroke: 40, label: "MCPyoyo" });
save("favicon.svg", fav);
save("icon-app-pair.svg", pairIconSvg({ ...APP_PAIR, label: "MCPyoyo icon" }));
const icoSizes = [16, 32, 48];
const icoPngs = icoSizes.map((s) => png(`favicon-${s}.png`, fav, s));
// .ico with embedded PNGs (supported by all current browsers and Windows)
{
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(icoPngs.length, 4);
  let offset = 6 + 16 * icoPngs.length;
  const dir = icoPngs.map((buf, i) => {
    const e = Buffer.alloc(16);
    e.writeUInt8(icoSizes[i] % 256, 0);
    e.writeUInt8(icoSizes[i] % 256, 1);
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(buf.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += buf.length;
    return e;
  });
  fs.writeFileSync(path.join(out, "favicon.ico"), Buffer.concat([header, ...dir, ...icoPngs]));
}

// ---------- social preview 1200×630 ----------
for (const [mode, c] of Object.entries(THEMES)) {
  const W = 1200;
  const H = 630;
  const wm = wordmark(c);
  const scale = 860 / (wm.x2 - wm.x1);
  const wmH = (wm.y2 - wm.y1) * scale;
  const top = (H - wmH) / 2 - 40;
  const g = `<g transform="translate(${(W - 860) / 2 - wm.x1 * scale} ${top - wm.y1 * scale}) scale(${scale.toFixed(4)})">${wm.svg}</g>`;
  const sl = slogan(c, W / 2, top + wmH + 70, 860);
  const svg = svgDoc(W, H, `<rect width="${W}" height="${H}" fill="${c.bg}"/>${g}${sl.svg}`, "MCPyoyo: " + SLOGAN);
  save(`social-${mode}.svg`, svg);
  png(`social-${mode}-1200x630.png`, svg, 1200);
}

// ---------- animated logo: the two "o" eyes glance left, then right, and blink ----------
// Eye A (first switch) rests on the right and eye B (second switch) on the left, so at rest
// both look at the middle "y", like a bird. Every 7s they glance left together, then right,
// come back, and blink once. Calm on purpose: ~0.5s moves with long holds. Static when the
// visitor asks for reduced motion. Use for the website header only; favicons stay static.
const T = EYE_TRAVEL;
const EASE = "cubic-bezier(.45,0,.25,1)";
const ANIMATION_CSS = `<style>
.eye{animation:7s ${EASE} infinite}
.eye-a{animation-name:eyeA}
.eye-b{animation-name:eyeB}
.lid{transform-box:fill-box;transform-origin:center;animation:blink 7s linear infinite}
@keyframes eyeA{0%,30%{transform:translateX(0)}37%,49%{transform:translateX(-${T}px)}56%,100%{transform:translateX(0)}}
@keyframes eyeB{0%,49%{transform:translateX(0)}56%,67%{transform:translateX(${T}px)}74%,100%{transform:translateX(0)}}
@keyframes blink{0%,85%,89%,100%{transform:scaleY(1)}87%{transform:scaleY(.12)}}
@media (prefers-reduced-motion:reduce){.eye,.lid{animation:none}}
</style>`;

function animatedLogo(c, title) {
  const pad = 6;
  const wm = wordmark(c);
  const w = wm.x2 - wm.x1 + pad * 2;
  const h = wm.y2 - wm.y1 + pad * 2;
  return svgDoc(w, h, `${ANIMATION_CSS}<g transform="translate(${(pad - wm.x1).toFixed(2)} ${(pad - wm.y1).toFixed(2)})">${wm.svg}</g>`, title);
}
for (const [mode, c] of Object.entries(THEMES)) {
  save(`logo-${mode}-transparent-animated.svg`, animatedLogo(c, "MCPyoyo"));
}

// ---------- website logos (Clay / Bone / Acid / Ink palette) ----------
const WEB = {
  // on Bone backgrounds: clay "MCP", ink lines, clay "on" switch
  "logo-web-on-bone": { ink: "#1A1814", brand: "#C15334", on: "#C15334", off: "#B9AE9F" },
  // on Clay or Ink backgrounds: bone lines, acid "on" switch
  "logo-web-on-clay": { ink: "#F2E8DC", brand: "#F2E8DC", on: "#B6FF2E", off: "#E8A58E" },
  "logo-web-on-ink": { ink: "#F2E8DC", brand: "#E2714A", on: "#B6FF2E", off: "#5F5A52" },
};
fs.mkdirSync(path.join(out, "web"), { recursive: true });
for (const [name, c] of Object.entries(WEB)) {
  const pad = 6;
  const wm = wordmark(c);
  const w = wm.x2 - wm.x1 + pad * 2;
  const h = wm.y2 - wm.y1 + pad * 2;
  const svg = svgDoc(w, h, `<g transform="translate(${(pad - wm.x1).toFixed(2)} ${(pad - wm.y1).toFixed(2)})">${wm.svg}</g>`, "MCPyoyo");
  fs.writeFileSync(path.join(out, "web", `${name}.svg`), svg);
  fs.writeFileSync(path.join(out, "web", `${name}-animated.svg`), animatedLogo(c, "MCPyoyo"));
}
{
  // favicon in the web palette: acid switch on a clay tile
  const fav = pairIconSvg({ ...APP_PAIR, radius: 120, stroke: 40, label: "MCPyoyo" });
  fs.writeFileSync(path.join(out, "web", "favicon.svg"), fav);
  png("web-favicon-32.png", fav, 32);
  png("web-apple-touch-icon.png", pairIconSvg({ ...APP_PAIR, radius: 0, label: "MCPyoyo" }), 180);
}

// ---------- brand board (one page to review everything) ----------
const inline = (n) => files[n].replace(/<title>.*?<\/title>/, "");
const board = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>MCPyoyo brand board</title><style>
:root{--bg:#F1EFEA;--card:#FFFFFF;--ink:#1F1D1A;--muted:#6B6862;--line:#DEDBD3}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#1C1B19;--card:#262522;--ink:#ECEBE7;--muted:#A19D95;--line:#3A3834}}
:root[data-theme="dark"]{--bg:#1C1B19;--card:#262522;--ink:#ECEBE7;--muted:#A19D95;--line:#3A3834}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;padding:32px 16px}
main{max-width:1100px;margin:0 auto}h1{font-size:26px;margin:0 0 4px}h2{font-size:15px;margin:32px 0 12px;color:var(--muted);font-weight:600;text-transform:uppercase;letter-spacing:.06em}
p{margin:0;color:var(--muted)}.grid{display:grid;gap:16px;grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr))}
.tile{border-radius:14px;padding:32px;display:flex;align-items:center;justify-content:center;min-height:170px;border:1px solid var(--line)}
.tile svg{max-width:100%;height:auto}.light{background:#FBFAF7}.dark{background:#141311}.white{background:#fff}.black{background:#000}
.check{background-color:#fff;background-image:conic-gradient(#e8e6e1 25%,#fff 0 50%,#e8e6e1 0 75%,#fff 0);background-size:20px 20px}
.cap{font-size:13px;color:var(--muted);margin-top:8px}.icons{display:flex;gap:20px;align-items:end;flex-wrap:wrap}.icons figure{margin:0;text-align:center}
.icons svg{display:block}.sw{display:flex;gap:12px;flex-wrap:wrap}.sw div{width:120px}.sw span{display:block;height:56px;border-radius:10px;border:1px solid var(--line)}
code{font-family:ui-monospace,Menlo,monospace;font-size:13px}
</style></head><body><main>
<h1>MCPyoyo</h1><p>${SLOGAN}</p>
<h2>Logo · light</h2><div class="grid">
<div><div class="tile light">${inline("logo-light-transparent.svg")}</div><div class="cap">On light / white backgrounds</div></div>
<div><div class="tile check">${inline("logo-light-transparent.svg")}</div><div class="cap">Transparent (no background)</div></div></div>
<h2>Logo · dark</h2><div class="grid">
<div><div class="tile dark">${inline("logo-dark-transparent.svg")}</div><div class="cap">On dark / black backgrounds</div></div>
<div><div class="tile black">${inline("logo-dark-transparent.svg")}</div><div class="cap">On pure black</div></div></div>
<h2>Logo with background</h2><div class="grid">
<div><div class="tile white">${inline("logo-light-background.svg")}</div><div class="cap">Light badge</div></div>
<div><div class="tile white">${inline("logo-dark-background.svg")}</div><div class="cap">Dark badge</div></div></div>
<h2>Logo with slogan</h2><div class="grid">
<div><div class="tile light">${inline("logo-light-slogan-transparent.svg")}</div></div>
<div><div class="tile dark">${inline("logo-dark-slogan-transparent.svg")}</div></div></div>
<h2>App icon and favicon</h2><div class="grid">
<div class="tile light"><div class="icons">
<figure>${inline("icon-orange-tile.svg").replace(/width="512" height="512"/, 'width="128" height="128"')}<figcaption class="cap">Orange tile</figcaption></figure>
<figure>${inline("icon-dark-tile.svg").replace(/width="512" height="512"/, 'width="128" height="128"')}<figcaption class="cap">Dark tile</figcaption></figure>
<figure>${inline("icon-light-tile.svg").replace(/width="512" height="512"/, 'width="128" height="128"')}<figcaption class="cap">Light tile</figcaption></figure></div></div>
<div class="tile dark"><div class="icons">
<figure>${inline("icon-transparent-orange.svg").replace(/width="512" height="512"/, 'width="110" height="110"')}<figcaption class="cap">Transparent</figcaption></figure>
<figure>${inline("favicon.svg").replace(/width="512" height="512"/, 'width="32" height="32"')}<figcaption class="cap">32 px</figcaption></figure>
<figure>${inline("favicon.svg").replace(/width="512" height="512"/, 'width="16" height="16"')}<figcaption class="cap">16 px</figcaption></figure></div></div></div>
<h2>Social preview (1200 × 630)</h2><div class="grid">
<div><div class="tile" style="padding:0;overflow:hidden">${inline("social-light.svg").replace(/width="1200" height="630"/, 'width="100%"')}</div></div>
<div><div class="tile" style="padding:0;overflow:hidden">${inline("social-dark.svg").replace(/width="1200" height="630"/, 'width="100%"')}</div></div></div>
<h2>Colours and type</h2><div class="sw">
${[["Orange", THEMES.light.brand], ["Orange (dark mode)", THEMES.dark.brand], ["Ink", THEMES.light.ink], ["Off", THEMES.light.off], ["Paper", THEMES.light.bg], ["Night", THEMES.dark.bg]]
  .map(([n, v]) => `<div><span style="background:${v}"></span><div class="cap">${n}<br><code>${v}</code></div></div>`)
  .join("")}
</div><p style="margin-top:12px">Type: Space Mono Bold ("MCP") and Space Mono Regular (slogan), SIL Open Font License. Line weight: one stroke for every switch and y.</p>
</main></body></html>`;
fs.writeFileSync(path.join(out, "brand-board.html"), board);

console.log("svg:", fs.readdirSync(path.join(out, "svg")).length, "png:", fs.readdirSync(path.join(out, "png")).length, "+ favicon.ico, brand-board.html");
