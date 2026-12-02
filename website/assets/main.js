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
