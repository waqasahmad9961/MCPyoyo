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
