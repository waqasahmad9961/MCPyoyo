import { useEffect, useState } from "react";
import { api, BackupInfo, cleanupHints, errText, ServerInfo } from "./api";

export function DeleteDialog({
  server,
  onCancel,
  onDisable,
  onDelete,
}: {
  server: ServerInfo;
  onCancel: () => void;
  onDisable: () => void;
  onDelete: () => void;
}) {
  const { secrets, hosts } = cleanupHints(server.entry);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="modal small" role="dialog" aria-label="Delete server">
        <header className="modal-head">
          <h2>Delete “{server.name}”?</h2>
        </header>
        <div className="modal-body">
          <p>This removes it from Claude for good. A backup of the config is saved first.</p>
          <p className="muted">Just want it off for now? Disable it instead. You can turn it back on later.</p>
          <div className="checklist">
            <strong>After deleting, finish the cleanup:</strong>
            <ol>
              {secrets.length > 0 && (
                <li>
                  Revoke the credentials it used: <code>{secrets.join(", ")}</code>
                  {hosts.length > 0 && <> (at {hosts.join(", ")})</>}. Deleting the server doesn't make a leaked
                  key or app password safe.
                </li>
              )}
              {secrets.length === 0 && hosts.length > 0 && (
                <li>
                  If you created an API key, app password or account for <code>{hosts.join(", ")}</code>, revoke it there.
                </li>
              )}
              <li>Uninstall or deactivate the related plugin or service if you won't use it again.</li>
              <li>Restart Claude so it stops trying to start this server.</li>
            </ol>
          </div>
        </div>
        <footer className="modal-foot">
          <button className="ghost" onClick={onCancel}>Cancel</button>
          <span className="grow" />
          {server.enabled && <button className="ghost" onClick={onDisable}>Disable instead</button>}
          <button className="danger" onClick={onDelete}>Delete</button>
        </footer>
      </div>
    </div>
  );
}

export function LogsDrawer({ name, onClose }: { name: string; onClose: () => void }) {
  const [text, setText] = useState("Loading…");
  const load = () => api.log(name).then(setText, (e) => setText(errText(e)));
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="drawer" role="dialog" aria-label="Server log">
        <header className="modal-head">
          <h2>Log: {name}</h2>
          <span className="grow" />
          <button className="ghost" onClick={load}>Refresh</button>
          <button className="ghost" onClick={onClose}>Close</button>
        </header>
        <pre className="log" ref={(el) => { if (el) el.scrollTop = el.scrollHeight; }}>{text}</pre>
      </div>
    </div>
  );
}

export function BackupsPanel({
  client,
  title = "Backups",
  optional = false,
  onRestored,
}: {
  client: string;
  title?: string;
  /** Show nothing when there are no backups. */
  optional?: boolean;
  onRestored: (msg: string) => void;
}) {
  const [list, setList] = useState<BackupInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const load = () => api.backups(client).then(setList, (e) => setError(errText(e)));
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);

  const restore = async (f: string) => {
    try {
      await api.restore(client, f);
      setConfirm(null);
      await load();
      onRestored(`Restored backup from ${fmt(f)}.`);
    } catch (e) {
      setError(errText(e));
    }
  };

  if (optional && !list?.length && !error) return null;
  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h1>{title}</h1>
          <p className="muted">A copy of the config is saved before every change. The newest 30 are kept.</p>
        </div>
        <button className="ghost" onClick={() => api.revealBackups(client)}>Show in Finder</button>
      </div>
      {error && <div className="error-box">{error}</div>}
      {list && list.length === 0 && <div className="empty">No backups yet. One is made the first time you change something.</div>}
      <ul className="rows">
        {list?.map((b) => (
          <li key={b.file_name} className="row">
            <div className="row-main">
              <div className="row-title">{fmt(b.file_name)}</div>
              <div className="row-sub">{b.file_name} · {(b.size / 1024).toFixed(1)} KB</div>
            </div>
            {confirm === b.file_name ? (
              <>
                <span className="muted">Replace the current config?</span>
                <button className="ghost" onClick={() => setConfirm(null)}>No</button>
                <button className="primary" onClick={() => restore(b.file_name)}>Restore</button>
              </>
            ) : (
              <button className="ghost" onClick={() => setConfirm(b.file_name)}>Restore…</button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** "claude_desktop_config.20261010-142233.123.json" → readable local date. */
function fmt(fileName: string) {
  const m = fileName.match(/(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})/);
  if (!m) return fileName;
  const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  return d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" });
}
