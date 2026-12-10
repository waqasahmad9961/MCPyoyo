import { useCallback, useEffect, useMemo, useState } from "react";
import { fromApp, normalizeFor } from "./templates";
import { shortName } from "./apps";
import { api, cleanupHints, Entry, errText, kindOf, ServerInfo, summary } from "./api";

/**
 * "All apps": one row per MCP server, one column per AI app. Switch a server on or off in
 * several apps at once, or copy it into an app that doesn't have it yet. Nothing is written
 * until the user reviews the changes; every write goes through the same backed-up commands
 * as the per-app pages. Covers each app's user-wide settings (not project files).
 */

export type GridApp = { id: string; label: string };
type Col = { granted: boolean; canRestart?: boolean; servers: Map<string, ServerInfo> | null; error: string | null };
type Change = { app: string; name: string; on: boolean; add: boolean };
const key = (app: string, name: string) => `${app}\u0000${name}`;

export function Grid({
  apps,
  onOpenApp,
  onApplied,
  onRestart,
  notify,
}: {
  apps: GridApp[];
  /** Go to an app's own page (to allow access, edit, test…). */
  onOpenApp: (app: string) => void;
  /** After a save: which servers came on / went off in that app. */
  onApplied: (app: string, on: { name: string; entry: Entry }[], off: string[]) => void;
  /** Open the restart flow for a desktop app ("claude-desktop", "cursor", "vscode", "codex"). */
  onRestart: (app: string) => void;
  notify: (text: string, bad?: boolean) => void;
}) {
  const [cols, setCols] = useState<Record<string, Col>>({});
  const [staged, setStaged] = useState<Map<string, boolean>>(new Map());
  const [reviewing, setReviewing] = useState(false);
  const [saving, setSaving] = useState(false);
  /** Desktop apps changed by the last save, which load the change after a restart. */
  const [needsRestart, setNeedsRestart] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [testMode, setTestMode] = useState(false);

  const load = useCallback(async () => {
    const next: Record<string, Col> = {};
    await Promise.all(
      apps.map(async (a) => {
        try {
          const st = await api.status(a.id);
          if (st.is_override) setTestMode(true);
          if (!st.access_granted) return void (next[a.id] = { granted: false, servers: null, error: null });
          const list = await api.list(a.id);
          next[a.id] = { granted: true, canRestart: st.can_restart, servers: new Map(list.map((s) => [s.name, s])), error: null };
        } catch (e) {
          next[a.id] = { granted: true, servers: null, error: errText(e) };
        }
      }),
    );
    setCols(next);
  }, [apps]);

  useEffect(() => {
    load();
    // At most once every 3 s: a window that keeps taking focus must not cause a reload loop.
    let last = 0;
    const onFocus = () => {
      if (Date.now() - last < 3000) return;
      last = Date.now();
      load();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [load]);

  const usable = apps.filter((a) => cols[a.id]?.granted && cols[a.id]?.servers);

  /** Every server name, with the entry to copy from (an app where it's on, if any). */
  const rows = useMemo(() => {
    const m = new Map<string, { entry: Entry; from: string; varies: boolean }>();
    // Same server even if one app writes "type": "stdio"/"http" and another leaves it out.
    const sig = ({ type, ...rest }: Entry) => JSON.stringify({ ...rest, sse: type === "sse" });
    for (const a of usable) {
      for (const s of cols[a.id].servers!.values()) {
        const entry = fromApp(a.id, s.entry);
        const have = m.get(s.name);
        const varies = !!have && (have.varies || sig(have.entry) !== sig(entry));
        const better = !have || (s.enabled && !cols[have.from].servers!.get(s.name)?.enabled);
        if (better) m.set(s.name, { entry, from: a.id, varies });
        else if (varies) have.varies = true;
      }
    }
    return [...m.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .filter(([n, r]) => `${n} ${summary(r.entry)}`.toLowerCase().includes(query.trim().toLowerCase()));
  }, [cols, query]); // eslint-disable-line react-hooks/exhaustive-deps

  const actual = (app: string, name: string) => cols[app]?.servers?.get(name);
  const shown = (app: string, name: string) => {
    const k = key(app, name);
    return staged.has(k) ? staged.get(k)! : !!actual(app, name)?.enabled;
  };
  /** VS Code ${input:…} prompts only work inside VS Code, so such servers can't be copied. */
  const copyable = (e: Entry) => !JSON.stringify(e).includes("${input:");

  const stage = (app: string, name: string, on: boolean) =>
    setStaged((prev) => {
      const m = new Map(prev);
      const k = key(app, name);
      const now = !!actual(app, name)?.enabled;
      if (on === now) m.delete(k);
      else m.set(k, on);
      return m;
    });

  const changes: Change[] = [...staged.entries()].map(([k, on]) => {
    const [app, name] = k.split("\u0000");
    return { app, name, on, add: on && !actual(app, name) };
  });
  const label = (id: string) => apps.find((a) => a.id === id)?.label ?? id;
  const allRows = useMemo(() => new Map(rows), [rows]);

  const save = async () => {
    setSaving(true);
    const failed: string[] = [];
    const byApp = new Map<string, { on: { name: string; entry: Entry }[]; off: string[] }>();
    for (const c of changes) {
      const src = allRows.get(c.name);
      try {
        if (c.add) {
          if (!src) throw new Error("No settings to copy from.");
          await api.save(c.app, null, c.name, normalizeFor(c.app, src.entry));
        } else {
          await api.setEnabled(c.app, c.name, c.on);
        }
        const b = byApp.get(c.app) ?? { on: [], off: [] };
        if (c.on) b.on.push({ name: c.name, entry: src?.entry ?? actual(c.app, c.name)!.entry });
        else b.off.push(c.name);
        byApp.set(c.app, b);
      } catch (e) {
        failed.push(`${c.name} in ${label(c.app)}: ${errText(e)}`);
      }
    }
    byApp.forEach((b, app) => onApplied(app, b.on, b.off));
    setSaving(false);
    setReviewing(false);
    setStaged(new Map());
    setNeedsRestart([...byApp.keys()].filter((a) => cols[a]?.canRestart));
    await load();
    if (failed.length) notify(`Some changes weren't saved. ${failed.join(" · ")}`, true);
    else notify(`Saved ${changes.length} change${changes.length > 1 ? "s" : ""}. Backups were made first.`);
  };

  return (
    <section className="panel grid-panel">
      <div className="panel-head">
        <div>
          <h1>All apps</h1>
          <p className="muted grid-lead">
            One server, every AI app. Switch a server on or off in several apps at once, or add it to an app that
            doesn't have it yet. Nothing is saved until you review it.
          </p>
        </div>
      </div>

      {testMode && <div className="banner dev">Test mode: editing copies in .sandbox. Your AI apps won't see these changes.</div>}
      {needsRestart.length > 0 && changes.length === 0 && (
        <div className="grid-done">
          <span>Saved. Restart to load the change:</span>
          {needsRestart.map((a) => (
            <button
              key={a}
              className="primary"
              onClick={() => {
                setNeedsRestart((l) => l.filter((x) => x !== a));
                onRestart(a);
              }}
            >
              Restart {shortName(a)}
            </button>
          ))}
          <button className="ghost" onClick={() => setNeedsRestart([])}>Later</button>
        </div>
      )}

      <div className="toolbar">
        <input className="search" placeholder="Search servers" value={query} onChange={(e) => setQuery(e.target.value)} />
        <span className="muted">{rows.length} server{rows.length === 1 ? "" : "s"}</span>
      </div>

      <div className="grid-wrap">
        <table className="grid">
          <thead>
            <tr>
              <th className="g-name">Server</th>
              {apps.map((a) => (
                <th key={a.id}>
                  <button className="g-app" onClick={() => onOpenApp(a.id)} title={`Open ${a.label}`}>{a.label}</button>
                  {cols[a.id] && !cols[a.id].granted && (
                    <button className="g-allow" onClick={() => onOpenApp(a.id)}>Allow access</button>
                  )}
                  {cols[a.id]?.error && <span className="g-err" title={cols[a.id].error!}>Can't read</span>}
                </th>
              ))}
              <th className="g-all-h" />
            </tr>
          </thead>
          <tbody>
            {rows.map(([name, src]) => {
              const canCopy = copyable(src.entry);
              const allOn = usable.length > 0 && usable.every((a) => shown(a.id, name));
              return (
                <tr key={name}>
                  <td className="g-name">
                    <div className="row-title">
                      {name} <span className={`kind k-${kindOf(src.entry)}`}>{kindOf(src.entry)}</span>
                      {src.varies && (
                        <span className="kind" title="This name has different settings in some apps. Adding it copies the one shown here.">
                          differs by app
                        </span>
                      )}
                    </div>
                    <div className="row-sub mono" title={summary(src.entry)}>{summary(src.entry)}</div>
                  </td>
                  {apps.map((a) => {
                    const col = cols[a.id];
                    if (!col?.granted || !col.servers) return <td key={a.id} className="g-cell"><span className="g-dash">—</span></td>;
                    const has = !!actual(a.id, name);
                    const on = shown(a.id, name);
                    const pend = staged.has(key(a.id, name));
                    if (!has && !on) {
                      return (
                        <td key={a.id} className="g-cell">
                          <button
                            className="g-add"
                            disabled={!canCopy}
                            title={canCopy ? `Add ${name} to ${a.label}` : "Uses VS Code password prompts. Add it in that app with + Add server."}
                            onClick={() => stage(a.id, name, true)}
                          >
                            + Add
                          </button>
                        </td>
                      );
                    }
                    return (
                      <td key={a.id} className={`g-cell ${pend ? "pend" : ""}`}>
                        <label className="switch" title={`${name} in ${a.label}`}>
                          <input
                            type="checkbox"
                            checked={on}
                            onChange={() => stage(a.id, name, !on)}
                            aria-label={`${name} in ${a.label}`}
                          />
                          <span />
                        </label>
                        {pend && !has && <small className="g-new">new</small>}
                      </td>
                    );
                  })}
                  <td className="g-cell">
                    <button
                      className="ghost g-allbtn"
                      disabled={!usable.length}
                      onClick={() =>
                        usable.forEach((a) => {
                          if (allOn) stage(a.id, name, false);
                          else if (actual(a.id, name) || canCopy) stage(a.id, name, true);
                        })
                      }
                    >
                      {allOn ? "All off" : "All on"}
                    </button>
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr>
                <td colSpan={apps.length + 2} className="empty">
                  {Object.keys(cols).length === 0
                    ? "Loading…"
                    : usable.length === 0
                    ? "Allow access to at least one app to see its servers here."
                    : query
                    ? `No servers match “${query}”.`
                    : "No MCP servers yet. Open an app on the left and add one."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="muted grid-note">Shows each app's settings for all projects. Project-only servers are on each app's own page.</p>

      {changes.length > 0 && (
        <div className="grid-bar">
          <span className="g-pill">{changes.length} change{changes.length > 1 ? "s" : ""} not saved</span>
          <span className="muted">Nothing is written until you review.</span>
          <button className="ghost" onClick={() => setStaged(new Map())}>Discard</button>
          <button className="primary" onClick={() => setReviewing(true)}>Review changes</button>
        </div>
      )}

      {reviewing && (
        <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="review-title">
          <div className="modal">
            <div className="modal-head">
              <h2 id="review-title">Review {changes.length} change{changes.length > 1 ? "s" : ""}</h2>
            </div>
            <div className="modal-body">
              <ul className="review-list">
                {changes.map((c) => {
                  const src = allRows.get(c.name);
                  const copied = c.add && src ? normalizeFor(c.app, src.entry) : null;
                  const secrets = copied ? cleanupHints(copied).secrets : [];
                  return (
                    <li key={key(c.app, c.name)}>
                      <span className={`review-mark ${c.on ? "on" : "off"}`}>{c.add ? "+" : c.on ? "on" : "off"}</span>
                      <div>
                        <b>{c.add ? `Add ${c.name} to ${label(c.app)}` : `Turn ${c.on ? "on" : "off"} ${c.name} in ${label(c.app)}`}</b>
                        {copied && (
                          <>
                            <div className="row-sub mono" title={summary(copied)}>Will run: {summary(copied)}</div>
                            <div className="muted fine">
                              Copied from {label(src!.from)}
                              {secrets.length > 0 && `, including ${secrets.join(", ")}`}. Only add servers you trust.
                            </div>
                          </>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
              <p className="muted fine">A backup of each settings file is made first. Undo any time from Backups.</p>
            </div>
            <div className="modal-foot">
              <button className="primary" disabled={saving} onClick={save}>{saving ? "Saving…" : "Allow and save"}</button>
              <button className="ghost" disabled={saving} onClick={() => setReviewing(false)}>Back</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
