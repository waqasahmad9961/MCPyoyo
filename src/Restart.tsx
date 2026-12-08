import { useEffect, useRef, useState } from "react";
import { api, Connection, Entry, errText, ProbeResult } from "./api";

type Phase = "loading" | "checking" | "confirm" | "restarting" | "watching" | "done";

const WATCH_TIMEOUT_MS = 90_000;

/**
 * One flow for applying changes in any AI app: (optionally) check the servers work, then
 * offer to quit and reopen the app (Claude, Cursor, VS Code, Codex) so it loads them. For
 * Claude Desktop it also watches Claude's logs until each server is connected. Terminal
 * tools (Claude Code, Gemini CLI) can't be restarted, so they get a short how-to instead.
 */
export function RestartFlow({
  check,
  turnedOn,
  turnedOff,
  watch,
  appId = "claude-desktop",
  appName = "Claude",
  applyHint,
  onClose,
}: {
  appId?: string;
  /** Short name of the app, e.g. "Cursor". */
  appName?: string;
  /** How a terminal tool picks up changes (shown when there's nothing to restart). */
  applyHint?: string;
  /** Run a connection test first (right after adding a server). */
  check: boolean;
  /** Servers that should be running after the restart. */
  turnedOn: { name: string; entry: Entry }[];
  /** Servers removed or turned off. */
  turnedOff: string[];
  /** False in test mode: the app doesn't read the test copy, so there's nothing to watch. */
  watch: boolean;
  onClose: (restarted: boolean) => void;
}) {
  const [phase, setPhase] = useState<Phase>("loading");
  const [app, setApp] = useState<{ running: boolean; canRestart: boolean }>({ running: false, canRestart: false });
  const [tests, setTests] = useState<Record<string, ProbeResult | "running">>({});
  const [conns, setConns] = useState<Connection[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [timedOut, setTimedOut] = useState(false);
  const [restarted, setRestarted] = useState(false);
  const cancelled = useRef(false);
  const started = useRef(false);
  const isClaude = appId === "claude-desktop";
  const watchLogs = isClaude && watch;
  const code = !app.canRestart; // nothing to restart: show how to use it instead
  useEffect(() => {
    cancelled.current = false; // React dev mode mounts twice; reset after the first cleanup
    return () => void (cancelled.current = true);
  }, []);

  // Find out whether the app is open and can be restarted, then check each new server
  // works (that also downloads its package, so the app starts it fast).
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    (async () => {
      const st = await api.status(appId).catch(() => null);
      const info = { running: !!st?.claude_running, canRestart: !!st?.can_restart };
      if (cancelled.current) return;
      setApp(info);
      if (check && turnedOn.length) {
        setPhase("checking");
        for (const s of turnedOn) {
          setTests((t) => ({ ...t, [s.name]: "running" }));
          const r = await api.test(s.entry).catch((e) => ({ ok: false, error: errText(e) }) as ProbeResult);
          if (cancelled.current) return;
          setTests((t) => ({ ...t, [s.name]: r }));
        }
      }
      if (!cancelled.current) setPhase(info.canRestart ? "confirm" : "done");
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const restart = async () => {
    setError(null);
    setPhase("restarting");
    try {
      const since = await (isClaude ? api.restartClaude() : api.restartApp(appId));
      setRestarted(true);
      if (!turnedOn.length || !watchLogs) return setPhase("done");
      setPhase("watching");
      const names = turnedOn.map((s) => s.name);
      const deadline = Date.now() + WATCH_TIMEOUT_MS;
      while (!cancelled.current) {
        const c = await api.connectionStatus(names, since);
        setConns(c);
        if (c.every((x) => x.state === "connected" || x.state === "failed")) break;
        if (Date.now() > deadline) {
          setTimedOut(true);
          break;
        }
        await new Promise((r) => setTimeout(r, 1500));
      }
      setPhase("done");
    } catch (e) {
      setError(errText(e));
      setPhase("confirm");
    }
  };

  const failedTests = Object.entries(tests).filter(([, r]) => r !== "running" && !r.ok);
  const allConnected = conns.length > 0 && conns.every((c) => c.state === "connected");
  const busy = phase === "loading" || phase === "checking" || phase === "restarting" || phase === "watching";
  const verb = app.running ? `Restart ${appName}` : `Open ${appName}`;

  return (
    <div className="overlay">
      <div className="modal small" role="dialog" aria-label={`Apply changes to ${appName}`}>
        <header className="modal-head">
          <h2>
            {phase !== "done"
              ? code ? "Checking the server" : `Apply changes to ${appName}`
              : code ? (failedTests.length ? "Saved, but the check failed" : "All set")
              : !watchLogs || allConnected || !turnedOn.length ? "All set" : `${appName} restarted`}
          </h2>
        </header>
        <div className="modal-body">
          <ol className="steps">
            {check && turnedOn.length > 0 && (
              <Step
                state={phase === "checking" ? "active" : failedTests.length ? "warn" : "done"}
                title="Check the server works"
              >
                {turnedOn.map((s) => {
                  const r = tests[s.name];
                  return (
                    <div key={s.name} className="step-line">
                      <b>{s.name}</b>{" "}
                      {!r || r === "running"
                        ? "checking… (the first time can take a minute while it downloads)"
                        : r.ok
                          ? `works · ${r.tools.length} tools`
                          : `didn't respond: ${r.error}`}
                    </div>
                  );
                })}
              </Step>
            )}

            {code && (
              <Step state={phase === "done" ? "done" : "todo"} title={`Use it in ${appName}`}>
                {phase === "done" && (
                  <p>
                    {applyHint}
                    {failedTests.length > 0 && <span className="warn-text"> The check above failed, so fix that first.</span>}
                  </p>
                )}
              </Step>
            )}
            {!code && (
            <Step
              state={phase === "confirm" ? "active" : phase === "checking" || phase === "loading" ? "todo" : "done"}
              title={verb}
            >
              {phase === "confirm" && (
                <>
                  {app.running ? (
                    <p>
                      {appName} will quit completely and open again, so it loads your changes.{" "}
                      {isClaude
                        ? "If Claude is writing a reply right now, that reply will stop."
                        : `If ${appName} has unsaved work, it asks you first.`}
                    </p>
                  ) : (
                    <p>{appName} isn't open. It will open with your changes.</p>
                  )}
                  {failedTests.length > 0 && (
                    <p className="warn-text">
                      The check above failed, so {appName} will probably fail to connect too. You can restart anyway,
                      or go back and fix the server first.
                    </p>
                  )}
                </>
              )}
              {phase === "restarting" && (
                <p className="muted">
                  Quitting and reopening {appName}… If macOS asks whether MCPyoyo may control “{appName}”,
                  click <b>OK</b>.
                </p>
              )}
              {phase === "done" && !watchLogs && (
                <p>
                  {restarted ? `${appName} reopened with your changes.` : `Restart ${appName} later to load your changes.`}
                  {appId === "codex" && " Codex in a terminal: start a new codex session to use them there too."}
                </p>
              )}
            </Step>
            )}

            {!code && watchLogs && (turnedOn.length > 0 || turnedOff.length > 0) && (
              <Step
                state={
                  phase === "watching"
                    ? "active"
                    : phase === "done"
                      ? allConnected || !turnedOn.length
                        ? "done"
                        : "warn"
                      : "todo"
                }
                title="Claude connects"
              >
                {(phase === "watching" || phase === "done") && (
                  <>
                    {turnedOn.map((s) => {
                      const c = conns.find((x) => x.name === s.name);
                      const state = c?.state ?? "waiting";
                      return (
                        <div key={s.name} className={`step-line conn-${state}`}>
                          <b>{s.name}</b>{" "}
                          {state === "connected"
                            ? "✓ connected in Claude"
                            : state === "failed"
                              ? `✕ failed: ${c?.detail ?? "see Logs"}`
                              : phase === "done" && timedOut
                                ? "not confirmed yet. Open a new chat in Claude, or check Logs."
                                : state === "starting"
                                  ? "starting…"
                                  : "waiting for Claude…"}
                        </div>
                      );
                    })}
                    {phase === "done" &&
                      turnedOff.map((n) => (
                        <div key={n} className="step-line">
                          <b>{n}</b> turned off. Claude no longer starts it.
                        </div>
                      ))}
                  </>
                )}
              </Step>
            )}
          </ol>
          {error && <div className="error-box">{error}</div>}
        </div>
        <footer className="modal-foot">
          <span className="grow" />
          {phase === "done" ? (
            <button className="primary" onClick={() => onClose(restarted || code)}>Done</button>
          ) : (
            <>
              <button className="ghost" onClick={() => onClose(false)} disabled={phase === "restarting"}>
                {phase === "watching" ? "Close" : "Later"}
              </button>
              <button className="primary" onClick={restart} disabled={busy}>
                {phase === "loading"
                  ? "…"
                  : phase === "checking"
                  ? "Checking…"
                  : phase === "restarting"
                    ? "Restarting…"
                    : phase === "watching"
                      ? "Connecting…"
                      : app.running
                        ? `${verb} now`
                        : verb}
              </button>
            </>
          )}
        </footer>
      </div>
    </div>
  );
}

function Step({
  state,
  title,
  children,
}: {
  state: "todo" | "active" | "done" | "warn";
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <li className={`step step-${state}`}>
      <span className="step-dot" aria-hidden>
        {state === "done" ? "✓" : state === "warn" ? "!" : ""}
      </span>
      <div className="step-body">
        <div className="step-title">{title}</div>
        {children}
      </div>
    </li>
  );
}
