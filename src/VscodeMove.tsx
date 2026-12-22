import { useState } from "react";
import { api, Entry, errText, OldServer, summary } from "./api";

/**
 * VS Code used to keep MCP servers in its own mcp.json. Copilot now reads another file, and
 * VS Code removes the old mode in February 2027. This offers to move what's still there.
 */
export function VscodeMove({
  client,
  servers,
  onMoved,
  onAddAgain,
  onRemoved,
}: {
  client: string;
  servers: OldServer[];
  /** Names that moved, and which of them are switched on. */
  onMoved: (names: string[], on: string[]) => void;
  /** Open "Add a server" with this setup, so the user can type the missing password. */
  onAddAgain: (name: string, entry: Entry) => void;
  onRemoved: (name: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!servers.length) return null;

  const ready = servers.filter((s) => s.state === "ready");
  const rest = servers.filter((s) => s.state !== "ready");
  const many = servers.length > 1;
  const oldClient = client === "vscode" ? "vscode:old" : client.replace("vscode:project:", "vscode:old-project:");

  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="move-note">
        <span>
          <b>{servers.length} server{many ? "s are" : " is"} still in VS Code's old settings file.</b> VS Code stops using
          it in February 2027.
        </span>
        <button className="primary" onClick={() => setOpen(true)}>{ready.length ? "Review and move" : "Review"}</button>
      </div>

      {open && (
        <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && !busy && setOpen(false)}>
          <div className="modal" role="dialog" aria-label="Move servers from VS Code's old file">
            <header className="modal-head"><h2>Move to the new settings file</h2></header>
            <div className="modal-body">
              <p className="muted">
                {client === "vscode"
                  ? "Copilot in VS Code and Copilot CLI now share one file. Servers you move will be available in both."
                  : "The new file, .mcp.json, is also read by Claude Code and by everyone who opens this project."}
              </p>
              {error && <div className="error-box">{error}</div>}
              {ready.length > 0 && (
                <ul className="review-list">
                  {ready.map((s) => (
                    <li key={s.name}>
                      <span className="review-mark">{s.enabled ? "Move" : "Move, stays off"}</span>
                      <div>
                        <div className="row-title">{s.name}</div>
                        <div className="row-sub mono">{summary(s.entry)}</div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {rest.length > 0 && (
                <>
                  <strong>{rest.length > 1 ? "These need you" : "This one needs you"}</strong>
                  <ul className="review-list">
                    {rest.map((s) => (
                      <li key={s.name}>
                        <div>
                          <div className="row-title">{s.name}</div>
                          <div className="row-sub">{s.reason}</div>
                        </div>
                        {s.state === "exists" ? (
                          <button
                            className="ghost"
                            disabled={busy}
                            onClick={() => act(async () => {
                              await api.remove(oldClient, s.name);
                              onRemoved(s.name);
                            })}
                          >
                            Remove old copy
                          </button>
                        ) : (
                          <button
                            className="ghost"
                            disabled={busy}
                            onClick={() => {
                              setOpen(false);
                              onAddAgain(s.name, s.entry);
                            }}
                          >
                            Add it again
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              <p className="muted">Both files are backed up first. You can undo this from Backups.</p>
            </div>
            <footer className="modal-foot">
              <span className="grow" />
              <button className="ghost" disabled={busy} onClick={() => setOpen(false)}>{ready.length ? "Cancel" : "Close"}</button>
              {ready.length > 0 && (
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => act(async () => {
                    const names = await api.vscodeMove(client);
                    if (!rest.length) setOpen(false);
                    onMoved(names, ready.filter((s) => s.enabled && names.includes(s.name)).map((s) => s.name));
                  })}
                >
                  {busy ? "Moving…" : `Allow and move ${ready.length}`}
                </button>
              )}
            </footer>
          </div>
        </div>
      )}
    </>
  );
}
