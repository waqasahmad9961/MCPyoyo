// Builds two self-contained files that open with a double-click (no web server):
//   website/dist/mcpyoyo-site.html   the full page, with CSS, fonts, images and JS built in
//   design/website-artboard.html     the design board: direction, colour, type, components,
//                                    desktop + mobile page renders, accessibility checks
// Run: node website/build.mjs   (or npm run site)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const site = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(site, "..");
const read = (p) => fs.readFileSync(path.join(site, p), "utf8");
const dataUri = (p, mime) => `data:${mime};base64,${fs.readFileSync(path.join(site, p)).toString("base64")}`;

// ---------- 1. single-file page ----------
function inlineCss(css) {
  return css.replace(/url\("fonts\/([^"]+)"\)/g, (_m, f) => `url("${dataUri(`assets/fonts/${f}`, "font/woff2")}")`);
}
function inlineImages(html) {
  return html.replace(/(src|href)="\/assets\/img\/([^"]+)"/g, (m, attr, f) => {
    const mime = f.endsWith(".svg") ? "image/svg+xml" : "image/png";
    return `${attr}="${dataUri(`assets/img/${f}`, mime)}"`;
  });
}
const css = inlineCss(read("assets/styles.css"));
const js = read("assets/main.js");

function singleFile(srcHtml) {
  let html = srcHtml
    .replace(/<link rel="preload"[^>]*>\n?/g, "")
    .replace(/<link rel="stylesheet" href="\/assets\/styles.css">/, `<style>\n${css}\n</style>`)
    .replace(/<script src="\/assets\/main.js" defer><\/script>/, `<script>\n${js}\n</script>`)
    .replace(/href="\/downloads\//g, 'href="downloads/')
    .replace(/href="\/privacy.html"/g, 'href="privacy.html"')
    .replace(/href="\/#/g, 'href="#')
    .replace(/href="\/"/g, 'href="#"');
  return inlineImages(html);
}

fs.mkdirSync(path.join(site, "dist"), { recursive: true });
const page = singleFile(read("index.html"));
fs.writeFileSync(path.join(site, "dist", "mcpyoyo-site.html"), page);
fs.writeFileSync(path.join(site, "dist", "privacy.html"), singleFile(read("privacy.html")));

// ---------- 2. artboard ----------
const C = { clay: "#C15334", clay700: "#AE4B2F", bone: "#F2E8DC", bone2: "#E9DCCB", acid: "#B6FF2E", ink: "#1A1814", muted: "#5E564D", white: "#FFFFFF" };
const lum = (h) => {
  const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
const pairs = [
  ["Ink", C.ink, "Bone", C.bone, "Body text"],
  ["Muted", C.muted, "Bone", C.bone, "Supporting text"],
  ["Muted", C.muted, "Bone 2", C.bone2, "Pricing section text"],
  ["White", C.white, "Clay 700", C.clay700, "Hero copy, footer"],
  ["Bone", C.bone, "Clay 700", C.clay700, "Headline on hero"],
  ["Acid", C.acid, "Clay 700", C.clay700, "Hero accent line"],
  ["Clay 700", C.clay700, "Bone", C.bone, "Eyebrows, small links"],
  ["Ink", C.ink, "Acid", C.acid, "Buttons, badges"],
  ["Acid", C.acid, "Ink", C.ink, "On dark sections"],
  ["Bone", C.bone, "Ink", C.ink, "Dark section text"],
  ["Clay", C.clay, "Bone", C.bone, "Large display only"],
  ["Acid", C.acid, "Bone", C.bone, "Never use"],
];
const contrastRows = pairs
  .map(([fn, f, bn, b, use]) => {
    const r = ratio(f, b);
    const verdict = r >= 4.5 ? ["pass", "AA text"] : r >= 3 ? ["large", "Large text / UI only"] : ["fail", "Don't use"];
    return `<tr><td><span class="pair" style="background:${b};color:${f}">Aa</span></td><td>${fn} on ${bn}</td><td>${use}</td><td class="num">${r.toFixed(2)}:1</td><td><span class="verdict ${verdict[0]}">${verdict[1]}</span></td></tr>`;
  })
  .join("");

const srcdoc = (html) => html.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
const logo = (f) => dataUri(`assets/img/${f}`, "image/svg+xml");

const board = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>MCPyoyo website design board</title>
<style>
${css}
/* ---- board chrome ---- */
body { background: #E4DACC; }
.board { max-width: 1480px; margin: 0 auto; padding: 48px 28px 96px; }
.board-head { display: flex; justify-content: space-between; align-items: end; gap: 24px; flex-wrap: wrap; border-bottom: 2px solid var(--ink); padding-bottom: 22px; }
.board-head h1 { font-size: clamp(40px, 5vw, 72px); }
.board-head p { font: 400 13px/1.6 var(--mono); color: var(--muted); }
.sheet { background: var(--bone); border-radius: 22px; padding: 36px; margin-top: 28px; }
.sheet > .label { font: 700 12px var(--mono); letter-spacing: .1em; text-transform: uppercase; color: var(--clay-700); }
.sheet > h2 { font-size: 34px; margin: 8px 0 24px; }
.cols { display: grid; gap: 20px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr)); }
.note { background: #FFFFFF; border: 1px solid var(--line); border-radius: 14px; padding: 20px; font-size: 15px; }
.note b { display: block; font: 800 17px var(--display); margin-bottom: 6px; }
.note p { color: var(--muted); }
.sw { border-radius: 16px; padding: 18px; min-height: 150px; display: flex; flex-direction: column; justify-content: flex-end; font: 400 12.5px/1.5 var(--mono); }
.sw b { font: 900 22px var(--display); }
table.ct { width: 100%; border-collapse: collapse; margin-top: 22px; font-size: 14.5px; background: #fff; border-radius: 14px; overflow: hidden; }
.ct td { padding: 10px 14px; border-bottom: 1px solid var(--bone-2); }
.ct .num { font: 700 14px var(--mono); }
.pair { display: inline-grid; place-items: center; width: 44px; height: 32px; border-radius: 8px; font: 800 16px var(--display); border: 1px solid rgba(0,0,0,.08); }
.verdict { font: 700 11.5px var(--mono); padding: 3px 9px; border-radius: 99px; white-space: nowrap; }
.verdict.pass { background: var(--acid); color: var(--ink); }
.verdict.large { background: var(--bone-2); color: var(--ink); }
.verdict.fail { background: var(--ink); color: #FFFFFF; }
.type-row { display: grid; grid-template-columns: 170px minmax(0, 1fr); gap: 18px; align-items: baseline; padding: 14px 0; border-bottom: 1px solid var(--bone-2); }
.type-row code { font: 400 12px/1.5 var(--mono); color: var(--muted); }
.states { display: flex; flex-wrap: wrap; gap: 22px 28px; align-items: center; }
.state { display: flex; flex-direction: column; gap: 10px; align-items: flex-start; }
.state > small { font: 400 11.5px var(--mono); color: var(--muted); }
.is-hover { transform: translateY(-2px); }
.is-focus { outline: 3px solid var(--ink); outline-offset: 3px; }
.dark-tile { background: var(--ink); border-radius: 16px; padding: 22px; }
.dark-tile .is-focus { outline-color: var(--acid); }
.logo-tile { border-radius: 16px; padding: 30px; display: grid; place-items: center; min-height: 130px; }
.logo-tile img { height: 34px; width: auto; }
.frames { display: grid; grid-template-columns: minmax(0, 1fr) 300px; gap: 28px; align-items: start; }
.frame { background: #fff; border-radius: 18px; padding: 14px; border: 1px solid var(--line); }
.frame-bar { display: flex; gap: 6px; align-items: center; padding: 0 4px 12px; font: 400 12px var(--mono); color: var(--muted); }
.frame-bar i { width: 10px; height: 10px; border-radius: 50%; background: var(--bone-2); display: block; }
.frame-bar span { margin-left: 8px; }
.viewport { overflow: hidden; border-radius: 10px; border: 1px solid var(--line); position: relative; }
.viewport iframe { border: 0; transform-origin: 0 0; display: block; }
.checklist { list-style: none; padding: 0; margin: 0; display: grid; gap: 10px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr)); }
.checklist li { background: #fff; border: 1px solid var(--line); border-radius: 12px; padding: 14px 16px 14px 48px; position: relative; font-size: 15px; }
.checklist li::before { content: "✓"; position: absolute; left: 14px; top: 12px; width: 22px; height: 22px; border-radius: 50%; background: var(--acid); display: grid; place-items: center; font: 700 13px var(--mono); }
.checklist li.fixed::after { content: "fixed in this round"; font: 700 10.5px var(--mono); background: var(--ink); color: #fff; padding: 2px 8px; border-radius: 99px; margin-left: 8px; }
@media (max-width: 1000px) { .frames { grid-template-columns: 1fr; } .type-row { grid-template-columns: 1fr; } }
</style></head>
<body><div class="board">

<header class="board-head">
  <div>
    <p>MCPyoyo · website · design board v1 · ${new Date().toISOString().slice(0, 10)}</p>
    <h1>Website design board</h1>
  </div>
  <p>Direction from UI UX Pro Max: <b>Product Demo + Features</b> landing pattern,<br>bold/brutalist style, spacious density. Brand palette and type are fixed by MCPyoyo.</p>
</header>

<section class="sheet">
  <div class="label">01 · Direction</div><h2>Bold, warm, honest.</h2>
  <div class="cols">
    <div class="note"><b>Pattern: product demo first</b><p>Hero → live switch demo → before/after comparison → features → trust → pricing → FAQ → CTA. The demo explains the value faster than a screenshot.</p></div>
    <div class="note"><b>Style: soft brutalism</b><p>Huge Archivo display type, big solid blocks, visible structure. Corners stay rounded (18–28px) to feel friendly, not hostile.</p></div>
    <div class="note"><b>One rule for green</b><p>Acid green only ever means <i>on / connected / go</i>: the live switch, “connected” badges and the download button. Never decoration.</p></div>
    <div class="note"><b>Honest copy</b><p>No fake reviews or user counts. Beta status and the first-launch macOS step are stated openly in the hero and FAQ.</p></div>
  </div>
</section>

<section class="sheet">
  <div class="label">02 · Colour</div><h2>Four colours, clear jobs.</h2>
  <div class="cols">
    <div class="sw" style="background:${C.clay};color:#fff"><b>Clay</b>${C.clay}<br>Logo, large display, decoration</div>
    <div class="sw" style="background:${C.clay700};color:#fff"><b>Clay 700</b>${C.clay700}<br>Backgrounds with small text, small clay text</div>
    <div class="sw" style="background:${C.bone};color:${C.ink};border:1px solid #d9cfc2"><b>Bone</b>${C.bone}<br>Page background</div>
    <div class="sw" style="background:${C.acid};color:${C.ink}"><b>Acid green</b>${C.acid}<br>On / connected / download</div>
    <div class="sw" style="background:${C.ink};color:${C.bone}"><b>Ink</b>${C.ink}<br>Text, dark sections, code</div>
  </div>
  <table class="ct" aria-label="Contrast checks">${contrastRows}</table>
</section>

<section class="sheet">
  <div class="label">03 · Typography</div><h2>Archivo for voice, Space Mono for detail.</h2>
  <div class="type-row"><code>Display · Archivo 900<br>52–112px · lh .9 · −3.5%</code><div style="font:900 clamp(44px,6vw,88px)/.9 var(--display);letter-spacing:-.035em">Connect your websites.</div></div>
  <div class="type-row"><code>H2 · Archivo 900<br>36–64px · lh 1</code><div style="font:900 48px/1 var(--display);letter-spacing:-.02em">Three steps. Zero JSON.</div></div>
  <div class="type-row"><code>H3 · Archivo 800<br>22px · lh 1.15</code><div style="font:800 22px/1.15 var(--display)">Test before you restart</div></div>
  <div class="type-row"><code>Body · system sans<br>17px · lh 1.6</code><div style="font-size:17px">MCPyoyo turns MCP servers on and off for Claude Desktop, Claude Code, Cursor and VS Code.</div></div>
  <div class="type-row"><code>Label / code · Space Mono<br>12.5–15px · 400/700</code><div style="font:700 13px var(--mono);letter-spacing:.08em;text-transform:uppercase;color:var(--clay-700)">How it works · v0.1 · macOS 11+</div></div>
</section>

<section class="sheet">
  <div class="label">04 · Components and states</div><h2>Every control, every state.</h2>
  <div class="cols" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,420px),1fr))">
    <div class="note"><b>Buttons</b>
      <div class="states" style="margin-top:14px">
        <div class="state"><a class="btn btn-acid" href="#">Download for Mac</a><small>Primary · default</small></div>
        <div class="state"><a class="btn btn-acid is-hover" href="#">Download for Mac</a><small>hover (lifts 2px)</small></div>
        <div class="state"><a class="btn btn-acid is-focus" href="#">Download for Mac</a><small>keyboard focus</small></div>
        <div class="state"><a class="btn btn-ink" href="#">Download</a><small>Secondary · ink</small></div>
        <div class="state"><a class="btn btn-ghost" href="#">See how it works</a><small>Ghost</small></div>
      </div>
    </div>
    <div class="dark-tile"><b style="color:var(--bone);font:800 17px var(--display)">Switch and status (hero demo)</b>
      <div class="states" style="margin-top:16px;color:var(--bone)">
        <div class="state"><button class="switch" role="switch" aria-checked="true" aria-label="Example on"></button><small style="color:#B9AE9F">On</small></div>
        <div class="state"><button class="switch" role="switch" aria-checked="false" aria-label="Example off"></button><small style="color:#B9AE9F">Off (settings kept)</small></div>
        <div class="state"><button class="switch is-focus" role="switch" aria-checked="true" aria-label="Example focus"></button><small style="color:#B9AE9F">Keyboard focus</small></div>
        <div class="state"><span class="badge on">● connected</span><small style="color:#B9AE9F">Connected</small></div>
        <div class="state"><span class="badge off">○ off</span><small style="color:#B9AE9F">Off</small></div>
      </div>
    </div>
    <div class="note"><b>Chips and mini switches</b>
      <div class="states" style="margin-top:14px">
        <div class="state"><span class="chip">Claude Desktop</span><small>App chip</small></div>
        <div class="state"><span class="chip wp">WordPress · Elementor</span><small>Integration chip</small></div>
        <div class="state"><span class="mini on"></span><small>Mini · on</small></div>
        <div class="state"><span class="mini"></span><small>Mini · off</small></div>
      </div>
    </div>
    <div class="note"><b>FAQ item</b>
      <div class="faq-list" style="margin-top:10px">
        <details><summary>Closed question</summary><p>Answer text.</p></details>
        <details open><summary>Open question</summary><p>Answers use muted text at 4.9:1 and keep a 680px reading width.</p></details>
      </div>
    </div>
  </div>
</section>

<section class="sheet">
  <div class="label">05 · Logo on surfaces</div><h2>One mark, three surfaces.</h2>
  <p class="lead" style="margin:-8px 0 22px">The website header uses the <b>animated</b> logo: the two “o” eyes glance left, then right, and blink once every 7 seconds (still when the visitor turns on reduced motion). The favicon, app icon and social images stay static.</p>
  <div class="cols">
    <div class="logo-tile" style="background:${C.bone};border:1px solid #d9cfc2"><img src="${logo("logo-web-on-bone-animated.svg")}" alt="Animated logo on bone"></div>
    <div class="logo-tile" style="background:${C.clay700}"><img src="${logo("logo-web-on-clay-animated.svg")}" alt="Animated logo on clay"></div>
    <div class="logo-tile" style="background:${C.ink}"><img src="${logo("logo-web-on-ink-animated.svg")}" alt="Animated logo on ink"></div>
    <div class="logo-tile" style="background:${C.bone};border:1px solid #d9cfc2"><img src="${logo("favicon.svg")}" alt="Favicon" style="height:64px"></div>
  </div>
</section>

<section class="sheet">
  <div class="label">06 · Page designs</div><h2>Desktop 1440 and mobile 390.</h2>
  <p class="lead" style="margin-top:0">These are live renders of the real page, scaled to fit. Scroll inside each frame; the hero switch works.</p>
  <div class="frames" style="margin-top:24px">
    <div class="frame"><div class="frame-bar"><i></i><i></i><i></i><span>Desktop · 1440px</span></div>
      <div class="viewport" data-w="1440"><iframe title="Desktop page render" srcdoc="${srcdoc(page)}" width="1440" height="900"></iframe></div></div>
    <div class="frame"><div class="frame-bar"><i></i><i></i><i></i><span>Mobile · 390px</span></div>
      <div class="viewport" data-w="390"><iframe title="Mobile page render" srcdoc="${srcdoc(page)}" width="390" height="844"></iframe></div></div>
  </div>
</section>

<section class="sheet">
  <div class="label">07 · Accessibility and quality checks</div><h2>Checked, not assumed.</h2>
  <ul class="checklist">
    <li class="fixed">All small text is 4.5:1 or better (Clay 700 for backgrounds with small text)</li>
    <li class="fixed">Focus ring visible on every surface (ink on light, acid on dark)</li>
    <li class="fixed">Touch targets at least 44px (nav, footer links, FAQ, switch)</li>
    <li>The hero switch is a real button with role="switch" and aria-checked</li>
    <li>Status changes are announced (aria-live) for screen readers</li>
    <li>Reduced motion respected: no animation when the system asks</li>
    <li>No horizontal scroll at 375px; layout tested at 375, 1280 and 1440</li>
    <li>SVG icons only (no emoji); decorative icons hidden from screen readers</li>
    <li>Skip-to-content link and one h1 per page</li>
    <li>No trackers, cookies or third-party fonts; fonts are self-hosted</li>
  </ul>
</section>

</div>
<script>
// Scale each page render to its frame and grow the frame to the full page height.
function fit() {
  document.querySelectorAll(".viewport").forEach((v) => {
    const f = v.querySelector("iframe");
    const w = +v.dataset.w;
    const s = v.clientWidth / w;
    let h = 900;
    try { h = f.contentDocument.documentElement.scrollHeight; } catch (e) {}
    f.style.height = h + "px";
    f.style.transform = "scale(" + s + ")";
    v.style.height = Math.ceil(h * s) + "px";
  });
}
document.querySelectorAll(".viewport iframe").forEach((f) => f.addEventListener("load", () => setTimeout(fit, 150)));
window.addEventListener("resize", fit);
</script>
</body></html>
`;
fs.mkdirSync(path.join(root, "design"), { recursive: true });
fs.writeFileSync(path.join(root, "design", "website-artboard.html"), board);

const kb = (p) => (fs.statSync(p).size / 1024).toFixed(0) + " KB";
console.log("site:", kb(path.join(site, "dist", "mcpyoyo-site.html")), "| artboard:", kb(path.join(root, "design", "website-artboard.html")));

// ---------- 3. deploy folder for Cloudflare (website/deploy) ----------
// Installers over Cloudflare's 25 MB per-file limit (the Linux AppImage) are left out.
{
  const out = path.join(site, "deploy");
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, "downloads"), { recursive: true });
  for (const f of ["index.html", "beta.html", "privacy.html", "coming-soon.html"]) fs.copyFileSync(path.join(site, f), path.join(out, f));
  fs.cpSync(path.join(site, "assets"), path.join(out, "assets"), { recursive: true });
  fs.copyFileSync(path.join(site, "favicon.ico"), path.join(out, "favicon.ico"));
  fs.writeFileSync(path.join(out, "robots.txt"), "User-agent: *\nAllow: /\n\nSitemap: https://mcpyoyo.com/sitemap.xml\n");
  fs.writeFileSync(
    path.join(out, "sitemap.xml"),
    `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://mcpyoyo.com/</loc><lastmod>${new Date().toISOString().slice(0, 10)}</lastmod></url>
  <url><loc>https://mcpyoyo.com/beta</loc></url>
  <url><loc>https://mcpyoyo.com/privacy</loc></url>
</urlset>
`,
  );
  fs.writeFileSync(
    path.join(out, "404.html"),
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Not found · MCPyoyo</title><link rel="stylesheet" href="/assets/styles.css"></head>
<body><main class="page"><p class="eyebrow">404</p><h1>This page is switched off.</h1><p>The page you're looking for doesn't exist. <a href="/">Go to the MCPyoyo home page</a>.</p></main></body></html>\n`,
  );
  const dl = path.join(site, "downloads");
  const skipped = [];
  for (const f of fs.existsSync(dl) ? fs.readdirSync(dl) : []) {
    // Only the tested Mac installers are published for now; Windows and Linux are "coming soon".
    if (!f.startsWith("MCPyoyo-mac-")) skipped.push(f + " (not released yet)");
    else if (fs.statSync(path.join(dl, f)).size > 25 * 1024 * 1024) skipped.push(f);
    else fs.copyFileSync(path.join(dl, f), path.join(out, "downloads", f));
  }
  console.log("deploy folder ready" + (skipped.length ? ` (left out: ${skipped.join(", ")})` : ""));
}
