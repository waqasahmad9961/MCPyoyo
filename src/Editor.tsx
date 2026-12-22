import { useEffect, useMemo, useState } from "react";
import { api, Entry, errText, isSecretKey, ProbeResult, summary } from "./api";
import { fromApp, normalizeFor, parsePasted, TEMPLATES, withoutPrompts } from "./templates";
import { applyInputs, findInputs, hostsOf, Input, inputComplete } from "./inputs";
import { TestResult } from "./TestResult";
import { readText } from "@tauri-apps/plugin-clipboard-manager";
import { shortName } from "./apps";

type Props = {
  client: string;
  /** "claude-desktop" | "claude-code" — decides templates and remote support. */
  app: string;
  /** Present when editing an existing server. */
  original?: { name: string; entry: Entry };
  /** Names already configured; adding one of these replaces it (e.g. a new password). */
  existingNames: string[];
  /** JSON to start with (e.g. found in the clipboard); opens straight to the review step. */
  initialJson?: string;
  onClose: () => void;
  /** `saved`: the servers that were added or changed, as written. */
  onSaved: (message: string, saved: { name: string; entry: Entry }[]) => void;
};

type EnvRow = { key: string; value: string; show: boolean };
/** Editable NAME = value rows (env vars, headers); secret-looking values are hidden. */
function KeyValueRows({
  label,
  keyPlaceholder,
  rows,
  setRows,
  addLabel,
  note,
}: {
  label: string;
  keyPlaceholder: string;
  rows: EnvRow[];
  setRows: (r: EnvRow[]) => void;
  addLabel: string;
  note: string;
}) {
  const update = (i: number, patch: Partial<EnvRow>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div className="field">
      <span>{label}</span>
      {rows.map((r, i) => {
        const secret = isSecretKey(r.key);
        return (
          <div className="env-row" key={i}>
            <input value={r.key} placeholder={keyPlaceholder} spellCheck={false} onChange={(e) => update(i, { key: e.target.value })} />
            <input
              value={r.value}
              placeholder="value"
              spellCheck={false}
              type={secret && !r.show ? "password" : "text"}
              onChange={(e) => update(i, { value: e.target.value })}
            />
            {secret && (
              <button className="icon" title={r.show ? "Hide" : "Show"} onClick={() => update(i, { show: !r.show })}>
                {r.show ? "Hide" : "Show"}
              </button>
            )}
            <button className="icon" title="Remove" onClick={() => setRows(rows.filter((_, j) => j !== i))}>✕</button>
          </div>
        );
      })}
      <button className="link" onClick={() => setRows([...rows, { key: "", value: "", show: true }])}>{addLabel}</button>
      <small>{note}</small>
    </div>
  );
}

/** First question when adding: what to connect. "advanced" is the full form with templates. */
type Kind = "wordpress" | "url" | "paste" | "files" | "advanced";
const CHOICES: { kind: Kind; title: string; text: string }[] = [
  { kind: "wordpress", title: "A WordPress site", text: "With Elementor or another plugin that offers MCP" },
  { kind: "url", title: "Another website or service", text: "It gave you a web address for MCP" },
  { kind: "paste", title: "A setup I copied", text: "From a plugin, a website or a README" },
  { kind: "files", title: "Folders on this Mac", text: "Let your AI app read and change files in them" },
  { kind: "advanced", title: "Something else", text: "Command, Python, Node or Docker" },
];

/** The official filesystem server; the folders follow on their own lines. */
const FILES_ARGS = "-y\n@modelcontextprotocol/server-filesystem";

type ReviewItem = { name: string; entry: Entry; inputs: Input[] };

const toRows = (env?: Record<string, string>): EnvRow[] =>
  Object.entries(env ?? {}).map(([key, value]) => ({ key, value, show: false }));

export function Editor({ client, app, original: rawOriginal, existingNames, initialJson, onClose, onSaved }: Props) {
  const original = rawOriginal && { ...rawOriginal, entry: fromApp(app, rawOriginal.entry) };
  const editing = !!original;
  /** Claude Code connects to remote servers itself; Claude Desktop needs mcp-remote. */
  const supportsRemote = app !== "claude-desktop";
  /** The entry exactly as it will be written for this app. */
  const appName = shortName(app);
  const finalEntry = (i: ReviewItem) => normalizeFor(app, applyInputs(i.entry, i.inputs));
  const templates = TEMPLATES.filter((t) => !t.apps || t.apps.includes(app));
  const [tab, setTab] = useState<"form" | "json">(initialJson ? "json" : "form");
  const [kind, setKind] = useState<Kind | null>(editing || initialJson ? "advanced" : null);
  const [templateId, setTemplateId] = useState(editing ? "" : "npx");
  const template = templates.find((t) => t.id === templateId);

  const start = original?.entry ?? templates[0].entry;
  const [name, setName] = useState(original?.name ?? "");
  const [remote, setRemote] = useState(!!(start.url && !start.command));
  const [url, setUrl] = useState(start.url ?? "");
  const [headers, setHeaders] = useState<EnvRow[]>(toRows(start.headers));
  const [command, setCommand] = useState(start.command ?? "");
  const [argsText, setArgsText] = useState((start.args ?? []).join("\n"));
  const [env, setEnv] = useState<EnvRow[]>(toRows(start.env));
  const [jsonText, setJsonText] = useState(initialJson ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [probe, setProbe] = useState<ProbeResult | "running" | null>(null);
  const [review, setReview] = useState<ReviewItem[] | null>(null);
  const [shown, setShown] = useState<Record<string, boolean>>({});

  /** Builds the entry from the form, keeping any extra keys the original had (cwd, type…). */
  const formEntry = (): Entry => {
    const e: Entry = { ...(original?.entry ?? {}) };
    const rows = (r: EnvRow[]) => Object.fromEntries(r.filter((x) => x.key.trim()).map((x) => [x.key.trim(), x.value]));
    if (remote) {
      delete e.command;
      delete e.args;
      delete e.env;
      e.type = e.type === "sse" || e.type === "ws" ? e.type : "http";
      e.url = url.trim();
      const h = rows(headers);
      if (Object.keys(h).length) e.headers = h;
      else delete e.headers;
      return e;
    }
    delete e.url;
    delete e.headers;
    if (e.type && e.type !== "stdio") delete e.type;
    if (command.trim()) e.command = command.trim();
    else delete e.command;
    const args = argsText.split("\n").map((a) => a.trim()).filter(Boolean);
    if (args.length) e.args = args;
    else delete e.args;
    const envObj = Object.fromEntries(env.filter((r) => r.key.trim()).map((r) => [r.key.trim(), r.value]));
    if (Object.keys(envObj).length) e.env = envObj;
    else delete e.env;
    return e;
  };

  const loadEntry = (e: Entry) => {
    setRemote(!!(e.url && !e.command));
    setUrl(e.url ?? "");
    setHeaders(toRows(e.headers));
    setCommand(e.command ?? "");
    setArgsText((e.args ?? []).join("\n"));
    setEnv(toRows(e.env));
  };

  const pickTemplate = (id: string) => {
    setTemplateId(id);
    const t = templates.find((x) => x.id === id);
    if (!t) return;
    loadEntry(t.entry);
    if (t.name && !name) setName(t.name);
    setProbe(null);
  };

  const choose = (k: Kind) => {
    setError(null);
    setProbe(null);
    setKind(k);
    setTab(k === "wordpress" || k === "paste" ? "json" : "form");
    if (k === "url") {
      loadEntry({ type: "http", url: "" });
      setRemote(true);
      setTemplateId("");
    } else if (k === "files" || k === "advanced") {
      if (k === "advanced") setName("");
      pickTemplate(k === "files" ? "filesystem" : "npx");
      if (k === "files") setArgsText(FILES_ARGS);
    }
  };
  const backToChoices = () => {
    setKind(null);
    setName("");
    setJsonText("");
    setError(null);
    setProbe(null);
  };
  const usesToken = headers.some((h) => h.key.toLowerCase() === "authorization");

  const switchTab = (next: "form" | "json") => {
    setError(null);
    if (next === "json") {
      // Adding with an untouched form: start empty so pasting is one step.
      const e = formEntry();
      setJsonText(editing || name.trim() ? JSON.stringify(name.trim() ? { [name.trim()]: e } : e, null, 2) : "");
    } else if (jsonText.trim()) {
      const p = parsePasted(jsonText);
      if (p.error) return setError(p.error);
      if (p.single) loadEntry(p.single);
      else if (p.servers) {
        const names = Object.keys(p.servers);
        if (names.length > 1) return setError("This JSON has several servers. Save them from the JSON tab.");
        setName(names[0]);
        loadEntry(p.servers[names[0]]);
      }
    }
    setTab(next);
  };

  const pasted = useMemo(() => (tab === "json" && jsonText.trim() ? parsePasted(jsonText) : null), [tab, jsonText]);
  const pastedCount = pasted?.servers ? Object.keys(pasted.servers).length : 0;

  /** The servers this dialog will write, before missing values are filled in. */
  const collect = (): ReviewItem[] => {
    const item = (name: string, raw: Entry): ReviewItem => {
      const entry = withoutPrompts(raw);
      return { name, entry, inputs: findInputs(entry) };
    };
    if (tab === "json") {
      if (!pasted || pasted.error) throw pasted?.error ?? "Paste a server's JSON first.";
      if (pasted.servers) {
        if (editing && pastedCount > 1) throw "When editing, paste only this one server.";
        return Object.entries(pasted.servers).map(([n, e]) => item(n, e));
      }
      const n = name.trim();
      if (!n) throw "Give it a name, for example my-website.";
      return [item(n, pasted.single!)];
    }
    return [item(name.trim(), formEntry())];
  };

  /** Step 1 → step 2. New servers always get a review; edits only when something is missing. */
  const next = async () => {
    setError(null);
    try {
      if (kind === "url" && tab === "form" && !/^https?:\/\/[^\s/]+/.test(url.trim())) throw "Enter the full web address, starting with https://";
      if (kind === "files" && tab === "form" && argsText.trim() === FILES_ARGS) throw "Add at least one folder.";
      const items = collect();
      if (!items[0].name) throw "Give the server a name.";
      if (editing && items.every((i) => i.inputs.length === 0)) return await commit(items);
      setReview(items);
      setProbe(null);
    } catch (e) {
      setError(errText(e));
    }
  };

  const replaces = (name: string) => !editing && existingNames.includes(name);

  const commit = async (items: ReviewItem[]) => {
    setError(null);
    setBusy(true);
    try {
      const done: string[] = [];
      const saved: { name: string; entry: Entry }[] = [];
      const failed: string[] = [];
      for (const i of items) {
        const from = editing ? original!.name : replaces(i.name) ? i.name : null;
        const entry = finalEntry(i);
        try {
          await api.save(client, from, i.name, entry);
          done.push(i.name);
          saved.push({ name: i.name, entry });
        } catch (e) {
          failed.push(`${i.name}: ${errText(e)}`);
        }
      }
      if (!done.length) throw failed.join("\n");
      const verb = editing ? "Saved" : items.some((i) => replaces(i.name)) ? "Updated" : "Added";
      onSaved(`${verb} ${done.join(", ")}.` + (failed.length ? ` Not saved: ${failed.join("; ")}` : ""), saved);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  // Opened with JSON (e.g. from the clipboard): go straight to Review and allow.
  useEffect(() => {
    if (initialJson) next();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const reviewReady = !review || review.every((it) => it.inputs.every(inputComplete));

  const updateInput = (item: number, id: string, patch: Partial<Input>) =>
    setReview((r) =>
      r!.map((it, i) =>
        i !== item ? it : { ...it, inputs: it.inputs.map((x) => (x.id === id ? ({ ...x, ...patch } as Input) : x)) },
      ),
    );

  const runTest = async () => {
    setProbe("running");
    let entry = formEntry();
    if (review) {
      entry = applyInputs(review[0].entry, review[0].inputs);
    } else if (tab === "json" && pasted && !pasted.error) {
      entry = pasted.single ?? Object.values(pasted.servers ?? {})[0] ?? entry;
    }
    try {
      setProbe(await api.test(entry));
    } catch (e) {
      setError(errText(e));
      setProbe(null);
    }
  };


  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-label={editing ? "Edit server" : "Add server"}>
        <header className="modal-head">
          <h2>{review ? "Review and allow" : editing ? `Edit “${original!.name}”` : kind ? CHOICES.find((c) => c.kind === kind && kind !== "advanced")?.title ?? "Add a server" : "What do you want to connect?"}</h2>
          {!review && (editing || kind === "advanced") && (
            <div className="seg">
              <button className={tab === "form" ? "on" : ""} onClick={() => switchTab("form")}>Form</button>
              <button className={tab === "json" ? "on" : ""} onClick={() => switchTab("json")}>Paste JSON</button>
            </div>
          )}
        </header>

        <div className="modal-body">
          {review ? (
            <>
              {review.map((item, idx) => (
                <div className="review-card" key={item.name}>
                  <div className="review-title">{item.name}</div>
                  {replaces(item.name) && (
                    <div className="replace-note">
                      Already in your list. Allowing will replace its settings, for example with a new password.
                    </div>
                  )}
                  <dl className="review-facts">
                    <dt>{finalEntry(item).command ? "Runs on your Mac" : "Remote server"}</dt>
                    <dd className="mono">{summary(finalEntry(item))}</dd>
                    {hostsOf(finalEntry(item)).length > 0 && (
                      <>
                        <dt>Connects to</dt>
                        <dd>{hostsOf(finalEntry(item)).join(", ")}</dd>
                      </>
                    )}
                  </dl>
                  {item.inputs.length > 0 && (
                    <div className="needs">
                      <div className="needs-title">This server needs a few details</div>
                      {item.inputs.map((inp) => {
                        const key = `${idx}-${inp.id}`;
                        const visible = shown[key];
                        return (
                          <div className="field" key={inp.id}>
                            <span>{inp.label}</span>
                            {inp.kind === "basic" && (
                              <input
                                placeholder="Username"
                                value={inp.username}
                                autoComplete="off"
                                spellCheck={false}
                                onChange={(e) => updateInput(idx, inp.id, { username: e.target.value })}
                              />
                            )}
                            <div className="env-row">
                              <input
                                type={inp.secret && !visible ? "password" : "text"}
                                placeholder={inp.kind === "basic" ? "Application password" : inp.secret ? "Paste it here" : ""}
                                value={inp.value}
                                autoComplete="off"
                                spellCheck={false}
                                onChange={(e) => updateInput(idx, inp.id, { value: e.target.value })}
                              />
                              {inp.secret && (
                                <button className="icon" onClick={() => setShown({ ...shown, [key]: !visible })}>
                                  {visible ? "Hide" : "Show"}
                                </button>
                              )}
                            </div>
                            {inp.hint && <small>{inp.hint}</small>}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}
              <div className="consent">
                <strong>Allow MCPyoyo to add {review.length > 1 ? "these servers" : "this server"} to {app === "claude-desktop" ? "Claude Desktop" : appName}?</strong>
                <ul>
                  <li>
                    {review.some((i) => finalEntry(i).command)
                      ? `${appName} will start ${review.length > 1 ? "them" : "it"} with the same access to your Mac as your user account.`
                      : `${appName} will send your requests and the login details to this server.`}{" "}
                    Only add servers from sources you trust.
                  </li>
                  <li>Passwords and keys are saved in {appName}'s settings file on this Mac. They're never uploaded by this app.</li>
                  <li>A backup of the settings file is made first, so you can undo this from Backups.</li>
                </ul>
              </div>
            </>
          ) : !kind ? (
            <div className="choices">
              {CHOICES.map((c) => (
                <button key={c.kind} className="choice" onClick={() => choose(c.kind)}>
                  <b>{c.title}</b>
                  <span>{c.text}</span>
                </button>
              ))}
            </div>
          ) : tab === "form" ? (
            <>
              {!editing && kind === "advanced" && (
                <label className="field">
                  <span>Template</span>
                  <select value={templateId} onChange={(e) => pickTemplate(e.target.value)}>
                    {templates.map((t) => (
                      <option key={t.id} value={t.id}>{t.label}</option>
                    ))}
                  </select>
                  {template && <small>{template.hint}</small>}
                </label>
              )}
              <label className="field">
                <span>Name</span>
                <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. github" autoFocus />
                <small>Shown in {appName} as the server's name. Letters, numbers and dashes work best.</small>
              </label>
              {supportsRemote && kind === "advanced" && (
                <div className="field">
                  <span>Connection</span>
                  <div className="seg wide">
                    <button className={!remote ? "on" : ""} onClick={() => setRemote(false)}>Runs on this Mac</button>
                    <button className={remote ? "on" : ""} onClick={() => setRemote(true)}>Remote URL</button>
                  </div>
                </div>
              )}
              {remote ? (
                <>
                  <label className="field">
                    <span>{kind === "url" ? "Web address for MCP" : "Server URL"}</span>
                    <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/mcp" spellCheck={false} />
                  </label>
                  {kind === "url" ? (
                    <div className="field">
                      <span>How do you sign in?</span>
                      <div className="seg wide">
                        <button className={!usesToken ? "on" : ""} onClick={() => setHeaders([])}>In the browser, or not at all</button>
                        <button
                          className={usesToken ? "on" : ""}
                          onClick={() => setHeaders([{ key: "Authorization", value: "Bearer YOUR_TOKEN", show: false }])}
                        >
                          With a key or token
                        </button>
                      </div>
                      {usesToken && <small>You'll paste it in the next step.</small>}
                    </div>
                  ) : <KeyValueRows
                    label="Headers"
                    keyPlaceholder="Authorization"
                    rows={headers}
                    setRows={setHeaders}
                    addLabel="+ Add header"
                    note="For a WordPress site: Authorization = Basic …. Leave it as a placeholder and you'll be asked for the username and application password."
                  />}
                </>
              ) : kind === "files" ? (
                <label className="field">
                  <span>Folders <em>(one per line)</em></span>
                  <textarea
                    rows={3}
                    value={argsText.slice(FILES_ARGS.length + 1)}
                    onChange={(e) => setArgsText(`${FILES_ARGS}\n${e.target.value}`)}
                    placeholder="/Users/you/Documents"
                    spellCheck={false}
                  />
                  <small>
                    {appName} can read and change files in these folders. To copy a folder's path in Finder, select it and
                    press Option-Command-C.
                  </small>
                </label>
              ) : (
                <>
                  <label className="field">
                    <span>Command</span>
                    <input value={command} onChange={(e) => setCommand(e.target.value)} placeholder="npx" spellCheck={false} />
                  </label>
                  <label className="field">
                    <span>Arguments <em>(one per line)</em></span>
                    <textarea rows={4} value={argsText} onChange={(e) => setArgsText(e.target.value)} spellCheck={false} />
                  </label>
                  <KeyValueRows
                    label="Environment variables"
                    keyPlaceholder="NAME"
                    rows={env}
                    setRows={setEnv}
                    addLabel="+ Add variable"
                    note="API keys are stored as plain text in the config file, as Claude requires. Don't share that file."
                  />
                </>
              )}
            </>
          ) : (
            <>
            {kind === "wordpress" && (
              <ol className="how">
                <li>In WordPress, open the MCP or AI settings of your plugin, for example Elementor.</li>
                <li>Click <b>Copy configuration</b>, or copy the setup it shows.</li>
                <li>Come back here and paste it. You'll check it before anything is saved.</li>
              </ol>
            )}
            {(kind === "wordpress" || kind === "paste") && (
              <button
                className="ghost"
                style={{ alignSelf: "flex-start" }}
                onClick={() => readText().then((t) => setJsonText(t ?? ""), () => setError("Nothing to paste. Copy the setup first."))}
              >
                Paste what I copied
              </button>
            )}
            <label className="field">
              <span>{editing ? "Server JSON" : kind === "advanced" ? "Paste from a README or another config" : "Your setup"}</span>
              <textarea
                className="code"
                rows={kind === "wordpress" ? 8 : 14}
                value={jsonText}
                spellCheck={false}
                onChange={(e) => setJsonText(e.target.value)}
                placeholder={kind === "wordpress" ? "Paste the setup from your plugin here" : '{\n  "mcpServers": {\n    "github": {\n      "command": "npx",\n      "args": ["-y", "@modelcontextprotocol/server-github"]\n    }\n  }\n}'}
              />
              <small className={pasted?.error ? "bad" : ""}>
                {pasted?.error ??
                  (pastedCount > 1 ? `Found ${pastedCount} servers. They'll all be added.` : pastedCount === 1 || pasted?.single ? "Looks good." : "Accepts a full config, a {\"name\": {...}} block, or a single server.")}
              </small>
            </label>
            {pasted?.single && !editing && (
              <label className="field">
                <span>Name</span>
                <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. my-website" />
                <small>So you can recognize it in your list. Letters, numbers and dashes work best.</small>
              </label>
            )}
            </>
          )}

          {probe && <TestResult result={probe} />}
          {error && <div className="error-box">{error}</div>}
        </div>

        <footer className="modal-foot">
          {!editing && !initialJson && kind && !review && <button className="ghost" onClick={backToChoices}>Back</button>}
          {kind && (!review || review.length === 1) && (
            <button className="ghost" onClick={runTest} disabled={busy || probe === "running" || !reviewReady}>
              {probe === "running" ? "Testing…" : "Test server"}
            </button>
          )}
          <span className="grow" />
          {review ? (
            <>
              <button className="ghost" onClick={() => { setReview(null); setProbe(null); setError(null); }}>Back</button>
              <button className="primary" onClick={() => commit(review)} disabled={busy || !reviewReady}>
                {busy ? "Saving…" : editing ? "Allow and save" : review.some((i) => replaces(i.name)) ? "Allow and update" : "Allow and add"}
              </button>
            </>
          ) : (
            <>
              <button className="ghost" onClick={onClose}>Cancel</button>
              {kind && (
                <button className="primary" onClick={next} disabled={busy}>
                  {busy ? "Saving…" : editing ? "Save" : "Continue"}
                </button>
              )}
            </>
          )}
        </footer>
      </div>
    </div>
  );
}
