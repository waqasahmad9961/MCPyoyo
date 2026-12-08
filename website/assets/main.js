// Hero demo: the switch adds/removes the server from the example config.
(() => {
  const sw = document.getElementById("sw");
  const demo = document.getElementById("demo");
  const badge = document.getElementById("badge");
  const text = document.getElementById("status-text");
  const label = document.getElementById("sw-label");
  if (sw) {
    sw.addEventListener("click", () => {
      const on = sw.getAttribute("aria-checked") !== "true";
      sw.setAttribute("aria-checked", String(on));
      demo.classList.toggle("off", !on);
      label.textContent = on ? "On" : "Off";
      badge.className = `badge ${on ? "on" : "off"}`;
      badge.textContent = on ? "● connected" : "○ off";
      text.textContent = on ? "87 tools ready in Claude" : "Removed from Claude. Settings kept.";
    });
  }

  // Hairline under the sticky nav once the page scrolls.
  const nav = document.getElementById("nav");
  const onScroll = () => nav.classList.toggle("scrolled", window.scrollY > 8);
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();
})();

// Installer chooser: every "Download" button opens it, on the tab for the visitor's system.
(() => {
  const dialog = document.getElementById("installer");
  if (!dialog) return;
  const tabs = [...dialog.querySelectorAll('[role="tab"]')];
  const select = (tab, focus) => {
    tabs.forEach((t) => {
      const on = t === tab;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute("aria-controls")).hidden = !on;
    });
    if (focus) tab.focus();
  };
  const guess = () => {
    const p = ((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || navigator.userAgent).toLowerCase();
    if (p.includes("win")) return "tab-win";
    if (p.includes("linux") && !p.includes("android")) return "tab-linux";
    return "tab-mac";
  };
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => select(t));
    t.addEventListener("keydown", (e) => {
      const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (d) { e.preventDefault(); select(tabs[(i + d + tabs.length) % tabs.length], true); }
    });
  });
  document.querySelectorAll("[data-open-installer]").forEach((b) =>
    b.addEventListener("click", () => {
      select(document.getElementById(guess()));
      dialog.showModal();
    }),
  );
  dialog.querySelectorAll("[data-close-installer]").forEach((a) => a.addEventListener("click", () => dialog.close()));
  dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); }); // click outside
})();

// Before/after: the "After" switches really flip.
document.querySelectorAll(".panel.after .mini").forEach((b) =>
  b.addEventListener("click", () => {
    const on = !b.classList.contains("on");
    b.classList.toggle("on", on);
    b.setAttribute("aria-checked", String(on));
    const small = b.parentElement.querySelector("small");
    small.textContent = on ? small.dataset.on : small.dataset.off;
  }),
);

// Gentle reveal of sections as they scroll in.
(() => {
  const els = document.querySelectorAll("main section:not(.hero) .wrap > *");
  if (!("IntersectionObserver" in window)) return;
  const io = new IntersectionObserver((entries) => entries.forEach((e) => {
    if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); }
  }), { rootMargin: "0px 0px -8% 0px" });
  els.forEach((el) => { el.classList.add("reveal"); io.observe(el); });
})();

// "Watch it work": a looping guide. A cursor picks Elementor, switches it on for every app,
// reviews and saves, then shows "connected everywhere". Pauses when off screen.
(() => {
  const win = document.getElementById("guide");
  if (!win) return;
  const q = (c) => win.querySelector(`[data-c="${c}"]`);
  const cursor = document.getElementById("g-cursor");
  const bar = document.getElementById("g-bar");
  const pill = document.getElementById("g-pill");
  const text = document.getElementById("g-text");
  const btn = document.getElementById("g-btn");
  const row = win.querySelector('[data-row="elementor"]');
  const steps = [...document.querySelectorAll("#guide-steps li")];
  const cells = [1, 2, 3, 4, 5].map((i) => q("e" + i));
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let visible = false;
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; }, { threshold: 0.3 }).observe(win);

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitVisible = async () => { while (!visible) await sleep(300); };
  const step = (n) => steps.forEach((li, i) => li.classList.toggle("now", i === n));
  const moveTo = async (el, dx = 0.5, dy = 0.55) => {
    const w = win.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    cursor.style.transform = `translate(${r.left - w.left + r.width * dx}px, ${r.top - w.top + r.height * dy}px)`;
    await sleep(750);
  };
  const click = async () => {
    cursor.classList.remove("click"); void cursor.offsetWidth; cursor.classList.add("click");
    await sleep(260);
  };
  const reset = () => {
    cells.forEach((c) => c.classList.remove("on", "pend"));
    row.classList.remove("pick");
    bar.classList.remove("show", "done");
    pill.textContent = "5 changes not saved";
    text.textContent = "Turn on Elementor in Claude Code, VS Code, Gemini CLI, Codex and Cursor";
    btn.textContent = "Review and save";
  };
  const finalState = () => {
    cells.forEach((c) => c.classList.add("on"));
    bar.classList.add("show", "done");
    pill.textContent = "Saved";
    text.textContent = "Connected in all 6 apps. Backup kept.";
    btn.textContent = "Undo";
    steps.forEach((li) => li.classList.add("now"));
    cursor.style.display = "none";
  };
  if (reduced) { finalState(); return; }

  (async function loop() {
    for (;;) {
      await waitVisible();
      reset();
      step(0);
      await moveTo(row, 0.3, 0.5); await click(); row.classList.add("pick"); await sleep(900);

      step(1);
      const all = q("eall");
      if (all.offsetParent) {
        await moveTo(all); await click(); all.classList.add("press");
        for (const c of cells) { c.classList.add("on", "pend"); await sleep(140); }
        all.classList.remove("press");
      } else {
        for (const c of cells) { await moveTo(c); await click(); c.classList.add("on", "pend"); }
      }
      bar.classList.add("show");
      await sleep(1300);

      step(2);
      await moveTo(btn); await click(); btn.classList.add("press"); await sleep(150); btn.classList.remove("press");
      cells.forEach((c) => c.classList.remove("pend"));
      pill.textContent = "Saving…"; text.textContent = "Backup made. Restarting Claude Desktop…"; btn.textContent = "Working";
      await sleep(1400);

      step(3);
      bar.classList.add("done");
      pill.textContent = "Saved"; text.textContent = "Connected in all 6 apps. Backup kept."; btn.textContent = "Undo";
      await moveTo(win.querySelector(".win-bar"), 0.92, 0.5);
      await sleep(2800);
    }
  })();
})();
