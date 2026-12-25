// Beta page: the five-step checklist and the two forms. Nothing is stored in the browser.
(() => {
  const $ = (id) => document.getElementById(id);
  const join = $("join-form");
  const feedback = $("feedback-form");

  // ---------- form helpers ----------
  const PREFIX = { [join.id]: "j", [feedback.id]: "f" };
  const ALIAS = { pay_for: "pay" };
  const idFor = (form, field) => `${PREFIX[form.id]}-${ALIAS[field] || field}`;

  function clearError(form, field) {
    const box = $(`${idFor(form, field)}-err`);
    if (!box || box.hidden) return;
    box.hidden = true;
    const el = $(idFor(form, field));
    el.classList.remove("bad");
    el.removeAttribute("aria-invalid");
  }
  function showError(form, message, field) {
    const box = field && $(`${idFor(form, field)}-err`);
    if (!box) {
      const general = form.querySelector(".form-err");
      general.textContent = message;
      general.hidden = false;
      return;
    }
    const el = $(idFor(form, field));
    box.textContent = message;
    box.hidden = false;
    if (el.tagName === "FIELDSET") el.classList.add("bad");
    else el.setAttribute("aria-invalid", "true");
  }

  async function send(form, action, data, done) {
    const button = form.querySelector('[type="submit"]');
    if (button.disabled) return;
    form.querySelector(".form-err").hidden = true;
    const label = button.textContent;
    button.disabled = true;
    button.textContent = "Sending…";
    try {
      const res = await fetch(`/api/beta/${action}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
      const reply = await res.json();
      if (res.ok) done();
      else if (reply.fields) {
        const names = Object.keys(reply.fields);
        names.forEach((name) => showError(form, reply.fields[name], name));
        const first = $(idFor(form, names[0]));
        (first.tagName === "FIELDSET" ? first.querySelector("input") : first).focus({ preventScroll: true });
        first.scrollIntoView({ block: "center" });
      } else showError(form, reply.error);
    } catch {
      showError(form, "This didn't send. Check your internet connection and try again. Your answers are still here.");
    } finally {
      button.disabled = false;
      button.textContent = label;
    }
  }
  const values = (form) => {
    const data = Object.fromEntries(new FormData(form));
    if (form === join) data.apps = new FormData(form).getAll("apps");
    else data.quote_ok = form.elements.quote_ok.checked;
    return data;
  };
  const finish = (form, panel) => {
    form.hidden = true;
    panel.hidden = false;
    panel.focus({ preventScroll: true });
    panel.closest("section").scrollIntoView();
  };
  for (const form of [join, feedback]) form.addEventListener("input", (e) => clearError(form, e.target.name));

  // ---------- join ----------
  join.addEventListener("submit", (e) => {
    e.preventDefault();
    const data = values(join);
    send(join, "join", data, () => {
      const mac = data.computer.startsWith("mac-");
      $("join-hello").textContent = mac ? `You're in, ${data.name.trim()}.` : `You're on the list, ${data.name.trim()}.`;
      $("join-mac").hidden = !mac;
      $("join-later").hidden = mac;
      if (mac) $("join-download").href = `/downloads/MCPyoyo-${data.computer}.dmg`;
      else $("join-later").textContent = `MCPyoyo for ${data.computer === "windows" ? "Windows" : "Linux"} isn't ready to test yet. We'll email you when it is.`;
      feedback.elements.name.value = data.name;
      feedback.elements.email.value = data.email;
      finish(join, $("join-done"));
    });
  });

  // ---------- feedback ----------
  const PROMPTS = {
    test: ["What was confusing?", "Even small things help. If nothing was, say so."],
    bug: ["What went wrong?", "Tell us what you did, what you expected and what you saw."],
    confusing: ["What confused you?", "Which screen were you on, and what did you expect to happen?"],
    idea: ["What do you need?", "Tell us what you're trying to do, not only the feature."],
  };
  const setKind = (kind) => {
    const radio = feedback.querySelector(`[name="kind"][value="${kind}"]`);
    if (!radio) return;
    radio.checked = true;
    clearError(feedback, "kind");
    [$("msg-label").textContent, $("msg-hint").textContent] = PROMPTS[kind];
    $("test-qs").hidden = $("test-qs2").hidden = kind !== "test";
  };
  $("f-kind").addEventListener("change", (e) => setKind(e.target.value));
  document.querySelectorAll("[data-kind]").forEach((a) => a.addEventListener("click", () => setKind(a.dataset.kind)));

  feedback.addEventListener("submit", (e) => {
    e.preventDefault();
    const data = values(feedback);
    send(feedback, "feedback", data, () => {
      $("feedback-next").textContent = data.kind === "test"
        ? "These are the results we need for your free Pro license. If you've joined the beta and you're one of the first 50, we'll email you to confirm your place."
        : "We read every message and we'll email you if we have a question. Haven't sent your test results yet? Those are what earn your free Pro license.";
      finish(feedback, $("feedback-done"));
    });
  });
  $("feedback-more").addEventListener("click", () => {
    for (const f of ["message", "before", "pay_for"]) feedback.elements[f].value = "";
    feedback.elements.quote_ok.checked = false;
    $("feedback-done").hidden = true;
    feedback.hidden = false;
    feedback.querySelector('[name="kind"]:checked').focus();
  });

  // ---------- five steps ----------
  const steps = [...document.querySelectorAll("[data-step]")];
  steps.forEach((s) => s.addEventListener("change", () => {
    const next = steps.findIndex((x) => !x.checked);
    const note = $("steps-note");
    if (next === -1) {
      note.innerHTML = 'All five on. Now <a href="#feedback">send your test results</a>.';
      setKind("test");
    } else {
      note.textContent = steps.some((x) => x.checked) ? `Next: step ${next + 1}. Stuck? Tell us where.` : "Flip each switch as you go.";
    }
    feedback.elements.reached.value = next === -1 ? "all" : next > 0 ? String(next + 1) : "";
  }));

  // Links from the app can fill in the version and the kind: /beta?v=0.1.0%20beta%206&kind=bug#feedback
  const query = new URLSearchParams(location.search);
  if (query.get("v")) feedback.elements.version.value = query.get("v").slice(0, 60);
  if (query.get("kind")) setKind(query.get("kind").replace(/[^a-z]/g, ""));
})();
