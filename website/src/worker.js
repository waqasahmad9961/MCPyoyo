// Pre-launch gate for mcpyoyo.com.
//
// Everyone sees the "Coming soon" page. Testers open https://mcpyoyo.com/?preview=<key>
// once; that sets a cookie and they see the full site (and downloads) for 30 days.
// /?preview=off clears it. To launch publicly, set LAUNCHED = "true" in wrangler.jsonc.
//
// The key lives in a Worker secret (PREVIEW_KEY), never in the repository.

import { handleBeta } from "./beta.mjs";

const COOKIE = "mcpyoyo_preview";
const MAX_AGE = 60 * 60 * 24 * 30;

// Files the coming-soon page itself needs.
const PUBLIC_PATHS = [
  /^\/assets\/styles\.css$/,
  /^\/assets\/fonts\//,
  /^\/assets\/img\/(favicon\.svg|favicon-32\.png|apple-touch-icon\.png|logo-web-on-clay-animated\.svg)$/,
  /^\/robots\.txt$/,
];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/api/beta/")) return handleBeta(request, env, url);
    if (env.LAUNCHED === "true") return env.ASSETS.fetch(request);

    const key = env.PREVIEW_KEY;
    const preview = url.searchParams.get("preview");

    // Turn preview on or off, then come back to the same page without the key in the URL.
    if (preview !== null) {
      url.searchParams.delete("preview");
      const on = key && preview === key;
      const cookie = on
        ? `${COOKIE}=${key}; Path=/; Max-Age=${MAX_AGE}; HttpOnly; Secure; SameSite=Lax`
        : `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
      return new Response(null, { status: 302, headers: { Location: url.pathname + url.search, "Set-Cookie": cookie } });
    }

    if (key && hasCookie(request, key)) {
      const res = await env.ASSETS.fetch(request);
      const out = new Response(res.body, res);
      out.headers.set("X-Robots-Tag", "noindex"); // keep the preview out of search engines
      out.headers.set("Cache-Control", "private, no-store");
      return out;
    }

    if (url.pathname === "/robots.txt") {
      return new Response("User-agent: *\nDisallow: /\n", { headers: { "Content-Type": "text/plain" } });
    }
    if (PUBLIC_PATHS.some((re) => re.test(url.pathname))) return env.ASSETS.fetch(request);

    // Everything else, including the download files, shows the coming-soon page.
    const page = await env.ASSETS.fetch(new Request(new URL("/coming-soon", url), request));
    return new Response(page.body, {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8", "X-Robots-Tag": "noindex", "Cache-Control": "no-store" },
    });
  },
};

function hasCookie(request, key) {
  const raw = request.headers.get("Cookie") || "";
  return raw.split(/;\s*/).some((c) => c === `${COOKIE}=${key}`);
}
