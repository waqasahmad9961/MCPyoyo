import { useEffect, useRef, useState } from "react";
import { api, Connection, Entry, errText, ProbeResult } from "./api";

type Phase = "checking" | "confirm" | "restarting" | "watching" | "done";

const WATCH_TIMEOUT_MS = 90_000;

/**
 * One flow for applying changes: (optionally) check the servers work, ask to restart
 * Claude, quit and reopen it, then watch Claude's logs until each server is connected.
 */
export function RestartFlow({
  check,
  turnedOn,
  turnedOff,
  claudeRunning,
  watch,
  target = "desktop",
  onClose,
}: {
  /** Claude Code loads changes in new sessions, so there's nothing to restart. */
  target?: "desktop" | "code";
  /** Run a connection test first (right after adding a server). */
  check: boolean;
  /** Servers that should be running after the restart. */
  turnedOn: { name: string; entry: Entry }[];
  /** Servers removed or turned off. */
  turnedOff: string[];
  claudeRunning: boolean;
  /** False in test mode: Claude doesn't read the test copy, so there's nothing to watch. */
  watch: boolean;
  onClose: (restarted: boolean) => void;
}) {
  const code = target === "code";
  const [phase, setPhase] = useState<Phase>(check && turnedOn.length ? "checking" : code ? "done" : "confirm");
  const [tests, setTests] = useState<Record<string, ProbeResult | "running">>({});
  const [conns, setConns] = useState<Connection[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [timedOut, setTimedOut] = useState(false);
  const cancelled = useRef(false);
  const checkStarted = useRef(false);
  useEffect(() => {
    cancelled.current = false; // React dev mode mounts twice; reset after the first cleanup
    return () => void (cancelled.current = true);
  }, []);

  // Step 1: check each new server works (also downloads its package, so Claude starts it fast).
  useEffect(() => {
    if (phase !== "checking" || checkStarted.current) return;
    checkStarted.current = true;
    (async () => {
      for (const s of turnedOn) {
        setTests((t) => ({ ...t, [s.name]: "running" }));
        const r = await api.test(s.entry).catch((e) => ({ ok: false, error: errText(e) }) as ProbeResult);
        if (cancelled.current) return;
        setTests((t) => ({ ...t, [s.name]: r }));
      }
      if (!cancelled.current) setPhase(code ? "done" : "confirm");
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const restart = async () => {
    setError(null);
    setPhase("restarting");
    try {
      const since = await api.restartClaude();
      if (!turnedOn.length || !watch) return setPhase("done");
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
  const busy = phase === "checking" || phase === "restarting" || phase === "watching";

  return (
    <div className="overlay">
      <div className="modal small" role="dialog" aria-label="Apply changes to Claude">
        <header className="modal-head">
          <h2>
            {phase !== "done"
              ? code ? "Checking the server" : "Apply changes to Claude"
              : code ? (failedTests.length ? "Saved, but the check failed" : "All set")
              : allConnected || !turnedOn.length ? "All set" : "Claude restarted"}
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
              <Step state={phase === "done" ? "done" : "todo"} title="Use it in Claude Code">
                {phase === "done" && (
                  <p>
                    Start a <b>new</b> Claude Code session and it's there. In a session that's already open, type{" "}
                    <code>/mcp</code> to see it and reconnect.
                    {failedTests.length > 0 && <span className="warn-text"> The check above failed, so fix that first.</span>}
                  </p>
                )}
              </Step>
            )}
            {!code && (
            <Step
              state={phase === "confirm" ? "active" : phase === "checking" ? "todo" : "done"}
              title={claudeRunning ? "Restart Claude" : "Open Claude"}
            >
              {phase === "confirm" && (
                <>
                  {claudeRunning ? (
                    <p>
                      Claude will quit completely and open again, so it loads your changes. If Claude is writing a
                      reply right now, that reply will stop.
                    </p>
                  ) : (
                    <p>Claude isn't running. It will open with your changes.</p>
                  )}
                  {failedTests.length > 0 && (
                    <p className="warn-text">
                      The check above failed, so Claude will probably fail to connect too. You can restart anyway,
                      or go back and fix the server first.
                    </p>
                  )}
                </>
              )}
              {phase === "restarting" && (
                <p className="muted">
                  Quitting and reopening Claude… If macOS asks whether MCP Switchboard may control “Claude”,
                  click <b>OK</b>.
                </p>
              )}
            </Step>
            )}

            {!code && watch && (turnedOn.length > 0 || turnedOff.length > 0) && (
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
            <button className="primary" onClick={() => onClose(true)}>Done</button>
          ) : (
            <>
              <button className="ghost" onClick={() => onClose(false)} disabled={phase === "restarting"}>
                {phase === "watching" ? "Close" : "Later"}
              </button>
              <button className="primary" onClick={restart} disabled={busy}>
                {phase === "checking"
                  ? "Checking…"
                  : phase === "restarting"
                    ? "Restarting…"
                    : phase === "watching"
                      ? "Connecting…"
                      : claudeRunning
                        ? "Restart Claude now"
                        : "Open Claude"}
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
