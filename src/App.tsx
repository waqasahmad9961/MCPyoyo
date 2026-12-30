import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { readText } from "@tauri-apps/plugin-clipboard-manager";
import { fromApp, parsePasted } from "./templates";
import { api, inApp, AppProject, ClientStatus, CodeScopes, Entry, errText, kindOf, OldServer, ProbeResult, ServerInfo, summary } from "./api";
import { Editor } from "./Editor";
import { BackupsPanel, DeleteDialog, LogsDrawer } from "./Panels";
import { TestResult } from "./TestResult";
import { RestartFlow } from "./Restart";
import { Grid } from "./Grid";
import { VscodeMove } from "./VscodeMove";
import { feedbackUrl, shortName, VERSION } from "./apps";
import "./App.css";

const CLIENTS = [
  { id: "claude-desktop", label: "Claude Desktop", ready: true },
  { id: "claude-code", label: "Claude Code", ready: true },
  { id: "cursor", label: "Cursor", ready: true },
  { id: "vscode", label: "VS Code · Copilot", ready: true },
  { id: "gemini", label: "Gemini CLI", ready: true },
  { id: "codex", label: "Codex · app + CLI", ready: true },
];

/** Shown greyed out: coming in MCPyoyo Pro. */
const PRO_SOON = ["Windsurf", "Antigravity", "Zed", "Cline", "Roo Code", "Kiro", "Amp", "OpenCode", "Continue"];

type View = "grid" | "servers" | "backups";
type Pending = { on: string[]; off: string[]; any: boolean };
const NO_PENDING: Pending = { on: [], off: [], any: false };
const appLabel = (id: string) => CLIENTS.find((c) => c.id === id)?.label ?? id;

/** How changes reach each app that reloads by itself (Claude Desktop needs a restart instead). */
const APPLY_HINT: Record<string, string> = {
  "claude-code": "Start a new Claude Code session and it's there. In a session that's already open, type /mcp to reconnect.",
  cursor: "Cursor reloads its MCP servers when the file changes. If one doesn't appear, open Cursor Settings → MCP and check it's switched on.",
  vscode: "Start a new Copilot chat in VS Code to use the change. To check it, run “Chat: Open Customizations” and open MCP Servers. In Copilot CLI, start a new session.",
  gemini: "Gemini CLI loads MCP servers when it starts. Start a new gemini session, then run /mcp to see it.",
  codex: "Codex loads MCP servers when it starts. Quit and reopen the Codex app, or start a new codex session in the terminal; /mcp lists them. The IDE extension uses the same settings.",
};

export default function App() {
  if (!inApp) return <NotInApp />;
  return <Main />;
}

function NotInApp() {
  return (
    <div className="not-in-app">
      <img className="app-icon" src="/brand/icon-orange-tile.svg" alt="" width={56} height={56} />
      <h1>Open MCPyoyo as an app</h1>
      <p className="muted">
        This page is only the app's interface. It can't reach your Mac's files from a web browser.
        Use the MCPyoyo window (check the Dock), or start it with <code>npm run dev:safe</code>.
      </p>
    </div>
  );
}

function Main() {
  const [appId, setAppId] = useState("claude-desktop");
  // Claude Code scope: "user" (all projects) | "local:<path>" (just me) | "project:<path>" (shared .mcp.json)
  // Scope per app: "user" (all projects) | "local:<path>" (Claude Code, just me) | "project:<path>" (shared file)
  const [scopeByApp, setScopeByApp] = useState<Record<string, string>>({});
  const scope = scopeByApp[appId] ?? "user";
  const setScope = (v: string) => setScopeByApp((m) => ({ ...m, [appId]: v }));
  const isCode = appId === "claude-code";
  const reloads = appId !== "claude-desktop"; // applies changes without a restart
  const client = scope === "user" ? appId : `${appId}:${scope}`;
  const [scopes, setScopes] = useState<CodeScopes | null>(null);
  const [oldVscode, setOldVscode] = useState<OldServer[]>([]);
  const [projects, setProjects] = useState<AppProject[] | null>(null);
  const [view, setView] = useState<View>("grid");
  /** Apps that aren't on this Mac are hidden until the user asks for them. */
  const [missing, setMissing] = useState<string[]>([]);
  const [showAll, setShowAll] = useState(false);
  useEffect(() => {
    const look = () =>
      Promise.all(CLIENTS.map((c) => api.status(c.id).then((s) => (s.installed || s.access_granted ? "" : c.id), () => ""))).then(
        (ids) => setMissing(ids.filter(Boolean)),
      );
    look();
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, []);
  const hiding = !showAll && missing.length < CLIENTS.length ? missing.filter((id) => id !== appId || view !== "servers") : [];
  const hidden = hiding.join();
  const shownApps = useMemo(() => CLIENTS.filter((c) => !hidden.split(",").includes(c.id)), [hidden]);
  const [servers, setServers] = useState<ServerInfo[] | null>(null);
  const [status, setStatus] = useState<ClientStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [editor, setEditor] = useState<{ original?: ServerInfo; initialJson?: string } | null>(null);
  const [clip, setClip] = useState<{ text: string; names: string[] } | null>(null);
  const dismissedClip = useRef<string | null>(null);
  const [deleting, setDeleting] = useState<ServerInfo | null>(null);
  const [logsFor, setLogsFor] = useState<string | null>(null);
  const [tests, setTests] = useState<Record<string, ProbeResult | "running">>({});
  const [busy, setBusy] = useState<string | null>(null);
  // Changes each app hasn't loaded yet (Claude Desktop reads its config only at startup).
  const [pendingByApp, setPendingByApp] = useState<Record<string, Pending>>({});
  const pending = pendingByApp[appId] ?? NO_PENDING;
  const setPending = (next: Pending | ((p: Pending) => Pending)) =>
    setPendingByApp((m) => ({ ...m, [appId]: typeof next === "function" ? next(m[appId] ?? NO_PENDING) : next }));
  const [flow, setFlow] = useState<{ check: boolean; on: { name: string; entry: Entry }[]; off: string[] } | null>(null);
  /** Snapshot what changed since Claude last started, for the restart flow. */
  const openFlow = (check: boolean, extraOn: { name: string; entry: Entry }[] = []) => {
    const on = (servers ?? []).filter((s) => s.enabled && pending.on.includes(s.name) && !extraOn.some((x) => x.name === s.name));
    const off = pending.off.filter((n) => !servers?.some((s) => s.name === n && s.enabled) && !extraOn.some((x) => x.name === n));
    setFlow({ check, on: [...on, ...extraOn].map((x) => ({ ...x, entry: fromApp(appId, x.entry) })), off });
  };
  const pendingRestart = pending.any;
  /** Changes made from "All apps": remember them per app, like changes made on the app's own page. */
  const markChanged = (app: string, on: string[], off: string[]) =>
    setPendingByApp((m) => {
      const p = m[app] ?? NO_PENDING;
      return {
        ...m,
        [app]: {
          on: [...new Set([...p.on.filter((n) => !off.includes(n)), ...on])],
          off: [...new Set([...p.off.filter((n) => !on.includes(n)), ...off])],
          any: true,
        },
      };
    });
  /** Servers each app turned on from "All apps", for that app's restart flow. */
  const [onByApp, setOnByApp] = useState<Record<string, { name: string; entry: Entry }[]>>({});
  const [toast, setToast] = useState<{ text: string; bad?: boolean } | null>(null);

  const notify = (text: string, bad = false) => {
    setToast({ text, bad });
    window.setTimeout(() => setToast((t) => (t?.text === text ? null : t)), bad ? 8000 : 3500);
  };

  const refresh = useCallback(async () => {
    try {
      const st = await api.status(client);
      setStatus(st);
      if (!st.access_granted) return;
      const list = await api.list(client);
      setServers(list);
      setLoadError(null);
      if (client.startsWith("claude-code")) api.codeScopes().then(setScopes, () => {});
      if (client.startsWith("cursor") || client.startsWith("vscode") || client.startsWith("gemini")) {
        api.appProjects(client.split(":")[0]).then(setProjects, () => {});
      }
      if (client.startsWith("vscode")) {
        // A problem in the old file must not get in the way of the new one.
        api.vscodeOld(client).then(setOldVscode, () => setOldVscode([]));
      }
      detectClipboard(list);
    } catch (e) {
      setLoadError(errText(e));
      api.status(client).then(setStatus, () => {});
    }
  }, [client]);

  // Switching app or scope: don't show the previous list while the new one loads.
  useEffect(() => {
    setServers(null);
    setTests({});
    setOldVscode([]);
    setLoadError(null);
  }, [client]);

  // Coming back from "All apps": that page may have changed this app's servers.
  useEffect(() => {
    if (view === "servers") refresh();
  }, [view]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    refresh();
    // Pick up edits made elsewhere (by hand, or by Claude itself).
    // At most once every 3 s: a window that keeps taking focus must not cause a reload loop.
    let last = 0;
    const onFocus = () => {
      if (Date.now() - last < 3000) return;
      last = Date.now();
      refresh();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refresh]);

  /**
   * When the user copied an MCP setup (e.g. "Copy configuration" in a WordPress plugin),
   * offer to add it. Read locally only; never stored or sent anywhere.
   */
  const detectClipboard = async (list: ServerInfo[]) => {
    let text: string;
    try {
      text = (await readText()) ?? "";
    } catch {
      return; // empty clipboard, or not text
    }
    const looksLikeSetup =
      text.trim().startsWith("{") || /^\s*(claude|codex)\s+mcp\s+add/.test(text) || /^\s*\[mcp_servers\./m.test(text);
    if (!looksLikeSetup || text.length > 200_000 || text === dismissedClip.current) return setClip(null);
    const p = parsePasted(text);
    if (!p.servers) return setClip(null);
    const names = Object.keys(p.servers);
    const alreadySame = names.every((n) => {
      const s = list.find((x) => x.name === n);
      return s && JSON.stringify(s.entry) === JSON.stringify(p.servers![n]);
    });
    setClip(alreadySame || !names.length ? null : { text, names });
  };

  const changed = (message: string, on: string[] = [], off: string[] = []) => {
    setPending((p) => ({
      on: [...new Set([...p.on.filter((n) => !off.includes(n)), ...on])],
      off: [...new Set([...p.off.filter((n) => !on.includes(n)), ...off])],
      any: true,
    }));
    notify(message);
    refresh();
  };

  const toggle = async (s: ServerInfo) => {
    const next = !s.enabled;
    setBusy(s.name);
    try {
      await api.setEnabled(client, s.name, next);
      changed(`${s.name} turned ${next ? "on" : "off"}.`, next ? [s.name] : [], next ? [] : [s.name]);
    } catch (e) {
      notify(errText(e), true);
    } finally {
      setBusy(null);
    }
  };

  const test = async (s: ServerInfo) => {
    setTests((t) => ({ ...t, [s.name]: "running" }));
    try {
      const r = await api.test(fromApp(appId, s.entry));
      setTests((t) => ({ ...t, [s.name]: r }));
    } catch (e) {
      setTests(({ [s.name]: _, ...rest }) => rest);
      notify(errText(e), true);
    }
  };


  const visible = (servers ?? []).filter((s) =>
    `${s.name} ${summary(s.entry)}`.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const enabledCount = servers?.filter((s) => s.enabled).length ?? 0;

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <picture>
            <source srcSet="/brand/logo-dark-transparent.svg" media="(prefers-color-scheme: dark)" />
            <img src="/brand/logo-light-transparent.svg" alt="MCPyoyo" width={132} />
          </picture>
        </div>
        <nav>
          <button className={`nav-item ${view === "grid" ? "active" : ""}`} onClick={() => setView("grid")}>
            All apps
          </button>
          <div className="nav-label">Apps</div>
          {shownApps.map((c) => (
            <button
              key={c.id}
              className={`nav-item ${appId === c.id && view === "servers" ? "active" : ""}`}
              disabled={!c.ready}
              onClick={() => {
                setAppId(c.id);
                setView("servers");
              }}
            >
              {c.label}
              {!c.ready && <span className="soon">Soon</span>}
            </button>
          ))}
          {hiding.length > 0 && (
            <button className="nav-item quiet" onClick={() => setShowAll(true)}>
              Show {hiding.length} more
            </button>
          )}
          <details className="pro-more">
            <summary>More apps coming in Pro</summary>
            <p>{PRO_SOON.join(", ")}</p>
          </details>
          <div className="nav-label">Safety</div>
          <button className={`nav-item ${view === "backups" ? "active" : ""}`} onClick={() => setView("backups")}>
            Backups
          </button>
          <div className="nav-label">Help</div>
          <button
            className="nav-item"
            onClick={() => openUrl(feedbackUrl()).catch(() => notify("Couldn't open your email app. Write to hello@mcpyoyo.com.", true))}
          >
            Send feedback
          </button>
        </nav>
        <div className="sidebar-foot muted">
          {status?.access_granted && (
            <div className="access-line">
              Access to {appLabel(appId)}: allowed ·{" "}
              <button
                onClick={async () => {
                  await api.setAccess(client, false);
                  setServers(null);
                  refresh();
                }}
              >
                Revoke
              </button>
            </div>
          )}
          Not affiliated with Anthropic.
          <br />v{VERSION}
        </div>
      </aside>

      <main className="main">
        {view === "grid" ? (
          <Grid
            apps={shownApps}
            notify={notify}
            onOpenApp={(id) => {
              setScopeByApp((m) => ({ ...m, [id]: "user" }));
              setAppId(id);
              setView("servers");
            }}
            onApplied={(app, on, off) => {
              markChanged(app, on.map((x) => x.name), off);
              setOnByApp((m) => ({ ...m, [app]: on }));
            }}
            onRestart={(app) => {
              const p = pendingByApp[app] ?? NO_PENDING;
              setScopeByApp((m) => ({ ...m, [app]: "user" }));
              setAppId(app);
              setView("servers");
              setFlow({ check: false, on: onByApp[app] ?? [], off: p.off });
            }}
          />
        ) : status && !status.access_granted ? (
          <AccessGate
            app={appId}
            configPath={status.config_path}
            onAllow={async () => {
              try {
                await api.setAccess(client, true);
                refresh();
              } catch (e) {
                notify(errText(e), true);
              }
            }}
          />
        ) : (
        <>
        {pendingRestart && !status?.can_restart && (
          <div className="banner">
            <span>{APPLY_HINT[appId]}</span>
            <button className="ghost" onClick={() => setPending(NO_PENDING)}>Got it</button>
          </div>
        )}
        {pendingRestart && status?.can_restart && (
          <div className="banner">
            <span>
              {appId === "cursor" || appId === "vscode"
                ? `${shortName(appId)} usually loads changes by itself. If a server doesn't show up, restart ${shortName(appId)}.`
                : `Restart ${shortName(appId)} to apply your changes.`}
            </span>
            <button className="primary" onClick={() => openFlow(false)}>
              {status.claude_running ? `Restart ${shortName(appId)}` : `Open ${shortName(appId)}`}
            </button>
            {reloads && <button className="ghost" onClick={() => setPending(NO_PENDING)}>Got it</button>}
          </div>
        )}
        {status?.is_override && (
          <div className="banner dev">Test mode: editing a copy at {status.config_path}. Claude won't see these changes.</div>
        )}
        {clip && !editor && status?.access_granted && (
          <div className="banner clip">
            <span>
              Found an MCP setup in your clipboard: <b>{clip.names.join(", ")}</b>
            </span>
            <button
              className="primary"
              onClick={() => {
                dismissedClip.current = clip.text;
                setEditor({ initialJson: clip.text });
                setClip(null);
              }}
            >
              Review and add
            </button>
            <button
              className="ghost"
              onClick={() => {
                dismissedClip.current = clip.text;
                setClip(null);
              }}
            >
              Dismiss
            </button>
          </div>
        )}

        {view === "backups" ? (
          <>
            <BackupsPanel client={client} onRestored={changed} />
            {appId === "vscode" && (
              <BackupsPanel
                client={client === "vscode" ? "vscode:old" : client.replace("vscode:project:", "vscode:old-project:")}
                title="VS Code's old file"
                optional
                onRestored={changed}
              />
            )}
          </>
        ) : (
          <section className="panel">
            <div className="panel-head">
              <div>
                <h1>{appLabel(appId)}</h1>
                <button className="path" title="Show in Finder" onClick={() => api.revealConfig(client)}>
                  {status?.config_path ?? "…"}
                </button>
                {isCode && <ScopePicker scopes={scopes} value={scope} onChange={setScope} />}
                {(appId === "cursor" || appId === "vscode" || appId === "gemini") && (
                  <ProjectPicker
                    app={appId}
                    projects={projects}
                    value={scope}
                    onChange={setScope}
                    onAdd={async () => {
                      try {
                        const path = await api.addProject(appId);
                        if (path) setScope(`project:${path}`);
                      } catch (e) {
                        notify(errText(e), true);
                      }
                    }}
                  />
                )}
              </div>
              <button className="primary" onClick={() => setEditor({})}>+ Add server</button>
            </div>

            {appId === "vscode" && !loadError && (
              <VscodeMove
                client={client}
                servers={oldVscode}
                onMoved={(names, on) => changed(`Moved ${names.join(", ")}.`, on)}
                onRemoved={(name) => {
                  notify(`Removed the old copy of ${name}.`);
                  refresh();
                }}
                onAddAgain={(name, entry) => setEditor({ initialJson: JSON.stringify({ [name]: entry }, null, 2) })}
              />
            )}

            {loadError ? (
              <div className="error-box">
                <strong>Can't read the config file.</strong>
                <div>{loadError}</div>
                <div className="actions">
                  <button className="ghost" onClick={() => api.revealConfig(client)}>Show file</button>
                  <button className="ghost" onClick={() => setView("backups")}>Restore a backup</button>
                  <button className="ghost" onClick={refresh}>Try again</button>
                </div>
              </div>
            ) : servers === null ? (
              <div className="empty">Loading…</div>
            ) : servers.length === 0 ? (
              <div className="empty">
                <h3>No MCP servers {reloads ? "here" : "yet"}</h3>
                <p>
                  Add one from a template, or paste the JSON {isCode ? "or the “claude mcp add” command " : ""}from a
                  server's setup page. No file editing needed.
                </p>
                <button className="primary" onClick={() => setEditor({})}>+ Add your first server</button>
              </div>
            ) : (
              <>
                <div className="toolbar">
                  <input
                    className="search"
                    placeholder="Search servers"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                  <span className="muted">{enabledCount} of {servers.length} on</span>
                </div>
                <ul className="rows">
                  {visible.map((s) => (
                    <li key={s.name} className={`row ${s.enabled ? "" : "off"}`}>
                      <label className="switch" title={s.enabled ? "Turn off" : "Turn on"}>
                        <input
                          type="checkbox"
                          checked={s.enabled}
                          disabled={busy === s.name}
                          onChange={() => toggle(s)}
                          aria-label={`${s.enabled ? "Disable" : "Enable"} ${s.name}`}
                        />
                        <span />
                      </label>
                      <div className="row-main">
                        <div className="row-title">
                          {s.name} <span className={`kind k-${kindOf(s.entry)}`}>{kindOf(s.entry)}</span>
                        </div>
                        <div className="row-sub mono" title={summary(s.entry)}>{summary(s.entry)}</div>
                        {tests[s.name] && <TestResult result={tests[s.name]} />}
                      </div>
                      <div className="row-actions">
                        <button className="ghost" onClick={() => test(s)} disabled={tests[s.name] === "running"}>Test</button>
                        {!reloads && <button className="ghost" onClick={() => setLogsFor(s.name)}>Logs</button>}
                        <button className="ghost" onClick={() => setEditor({ original: s })}>Edit</button>
                        <button className="ghost danger-text" onClick={() => setDeleting(s)}>Delete</button>
                      </div>
                    </li>
                  ))}
                  {visible.length === 0 && <li className="empty">No servers match “{query}”.</li>}
                </ul>
              </>
            )}
          </section>
        )}
        </>
        )}
      </main>

      {editor && (
        <Editor
          client={client}
          app={appId}
          original={editor.original}
          initialJson={editor.initialJson}
          existingNames={(servers ?? []).map((s) => s.name)}
          onClose={() => setEditor(null)}
          onSaved={(m, saved) => {
            setEditor(null);
            changed(m, saved.map((s) => s.name));
            openFlow(true, saved);
          }}
        />
      )}
      {deleting && (
        <DeleteDialog
          server={deleting}
          onCancel={() => setDeleting(null)}
          onDisable={async () => {
            const s = deleting;
            setDeleting(null);
            await toggle(s);
          }}
          onDelete={async () => {
            const s = deleting;
            setDeleting(null);
            try {
              await api.remove(client, s.name);
              changed(`${s.name} deleted. Remember to revoke its credentials.`, [], [s.name]);
            } catch (e) {
              notify(errText(e), true);
            }
          }}
        />
      )}
      {flow && (
        <RestartFlow
          check={flow.check}
          turnedOn={flow.on}
          turnedOff={flow.off}
          watch={!status?.is_override}
          appId={appId}
          appName={shortName(appId)}
          applyHint={APPLY_HINT[appId]}
          onClose={(restarted) => {
            setFlow(null);
            if (restarted) setPending({ on: [], off: [], any: false });
            refresh();
          }}
        />
      )}
      {logsFor && <LogsDrawer name={logsFor} onClose={() => setLogsFor(null)} />}
      {toast && <div className={`toast ${toast.bad ? "bad" : ""}`} role="status">{toast.text}</div>}
    </div>
  );
}

const SCOPE_NOTES: Record<string, string> = {
  user: "Available in every project, only for you. Saved in ~/.claude.json.",
  local: "Only in this project, only for you. Saved in ~/.claude.json.",
  project:
    "Saved in the project's .mcp.json, so everyone who opens the project gets it (commit it to git). Don't put passwords here: use ${VAR} placeholders. Turning a server off only affects you.",
};

function ScopePicker({
  scopes,
  value,
  onChange,
}: {
  scopes: CodeScopes | null;
  value: string;
  onChange: (v: string) => void;
}) {
  const kind = value.split(":")[0];
  const projects = (scopes?.projects ?? []).filter((p) => p.exists);
  return (
    <>
      <div className="scope-picker">
        <span className="muted">Where:</span>
        <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Claude Code scope">
          <option value="user">All projects · {scopes?.user_count ?? 0}</option>
          {projects.map((p) => (
            <optgroup key={p.path} label={`${p.name}  (${p.path})`}>
              <option value={`local:${p.path}`}>{p.name}: just me · {p.local_count}</option>
              <option value={`project:${p.path}`}>{p.name}: shared with team · {p.shared_count}</option>
            </optgroup>
          ))}
        </select>
      </div>
      <div className="scope-note">{SCOPE_NOTES[kind]}</div>
    </>
  );
}

const PROJECT_NOTES: Record<string, { user: string; project: string }> = {
  cursor: {
    user: "Available in all your Cursor projects. Saved in ~/.cursor/mcp.json.",
    project:
      "Saved in the project's .cursor/mcp.json, so everyone who opens the project gets it (commit it to git). Don't put passwords here: use ${env:NAME}.",
  },
  gemini: {
    user: "Available in every Gemini CLI session. Saved in ~/.gemini/settings.json.",
    project:
      "Saved in the project's .gemini/settings.json, shared with everyone who opens it. Turning a server off uses Gemini's own “excluded” list.",
  },
  vscode: {
    user: "Available to Copilot in all your VS Code projects, and to Copilot CLI. Saved in ~/.copilot/mcp-config.json.",
    project:
      "Saved in the project's .mcp.json, shared with everyone who opens it. VS Code uses it once you trust the folder. Claude Code reads this file too, so turning a server off here also removes it there. Don't put passwords here: use ${NAME}.",
  },
};

function ProjectPicker({
  app,
  projects,
  value,
  onChange,
  onAdd,
}: {
  app: string;
  projects: AppProject[] | null;
  value: string;
  onChange: (v: string) => void;
  onAdd: () => void;
}) {
  const list = (projects ?? []).filter((p) => p.exists);
  const current = value.startsWith("project:") ? value.slice(8) : null;
  // A just-picked folder shows up even before the list reloads.
  if (current && !list.some((p) => p.path === current)) {
    list.push({ path: current, name: current.split("/").pop() ?? current, count: 0, exists: true });
  }
  return (
    <>
      <div className="scope-picker">
        <span className="muted">Where:</span>
        <select
          value={value}
          aria-label={`${appLabel(app)} scope`}
          onChange={(e) => (e.target.value === "__add__" ? onAdd() : onChange(e.target.value))}
        >
          <option value="user">All projects</option>
          {list.length > 0 && (
            <optgroup label="One project (shared file)">
              {list.map((p) => (
                <option key={p.path} value={`project:${p.path}`}>
                  {p.name} · {p.count}
                </option>
              ))}
            </optgroup>
          )}
          <option value="__add__">Choose project folder…</option>
        </select>
      </div>
      <div className="scope-note">{PROJECT_NOTES[app]?.[value === "user" ? "user" : "project"]}</div>
    </>
  );
}

function AccessGate({ app, configPath, onAllow }: { app: string; configPath: string; onAllow: () => void }) {
  const code = app === "claude-code";
  return (
    <section className="gate">
      <img className="app-icon" src="/brand/icon-orange-tile.svg" alt="" width={52} height={52} />
      <h1>Allow access to {appLabel(app)}?</h1>
      <p className="muted">
        {code
          ? "MCPyoyo manages Claude Code's MCP servers for you, so you never have to run “claude mcp add” or edit JSON. It needs your permission to read and change:"
          : app === "codex"
          ? "MCPyoyo manages MCP servers for Codex (the app, the CLI and the IDE extension all share one settings file), so you never have to edit config.toml by hand. It needs your permission to read and change:"
          : app === "cursor" || app === "vscode" || app === "gemini"
          ? `MCPyoyo manages ${appLabel(app)}'s MCP servers for you, so you never have to edit ${app === "vscode" ? "a settings file" : "mcp.json"} by hand.${app === "vscode" ? " Copilot CLI uses the same file." : ""} It needs your permission to read and change:`
          : "MCPyoyo manages Claude's MCP servers for you, so you never have to open Settings → Developer or edit a JSON file. It needs your permission to read and change Claude's settings file:"}
      </p>
      <p className="mono muted" style={{ overflowWrap: "anywhere" }}>
        {configPath}
        {code && " and the .mcp.json file of a project, when you choose “shared with team”"}
        {(app === "cursor" || app === "vscode" || app === "gemini") &&
          ` and the ${({ cursor: ".cursor/mcp.json", vscode: ".mcp.json", gemini: ".gemini/settings.json" } as Record<string, string>)[app]} file of a project folder you choose`}
        {app === "vscode" && ". Also VS Code's older mcp.json files, only to move servers out of them when you ask"}
      </p>
      <div className="gate-list">
        <div>
          <b>✓</b>
          <span>
            {code
              ? "Changes only MCP server settings. Claude Code's other data in that file (history, trusted folders…) is kept exactly as it is."
              : `Changes only the MCP servers section. Your other ${app === "claude-desktop" ? "Claude" : appLabel(app)} settings${app === "codex" ? " and comments" : ""} are kept as they are.`}
          </span>
        </div>
        <div><b>✓</b><span>Makes a backup before every change, so you can undo anything from Backups.</span></div>
        <div><b>✓</b><span>Asks you to review and allow each new server before it's added.</span></div>
        <div><b>✓</b><span>When you copy an MCP setup (e.g. "Copy configuration" in Elementor), offers to add it. The clipboard is read only on this Mac.</span></div>
        <div><b className="no">✕</b><span>Never uploads your settings, passwords or keys. Everything stays on this Mac.</span></div>
      </div>
      <div className="gate-actions">
        <button className="primary" onClick={onAllow}>Allow access</button>
        <span className="muted">You can revoke this any time from the sidebar.</span>
      </div>
    </section>
  );
}
