import type { ProbeResult } from "./api";

export function TestResult({ result }: { result: ProbeResult | "running" }) {
  if (result === "running") {
    return (
      <div className="test-box">
        <strong>Testing…</strong> Starting the server and saying hello. The first run of an npx package can take
        up to a minute while it downloads.
      </div>
    );
  }
  const secs = (result.elapsed_ms / 1000).toFixed(1);
  return (
    <div className={`test-box ${result.ok ? "ok" : "bad"}`}>
      {result.ok ? (
        <>
          <strong>✓ Works</strong> in {secs}s
          {result.server_name && (
            <> · {result.server_name}{result.server_version ? ` ${result.server_version}` : ""}</>
          )}
          {result.tools.length > 0 && (
            <div className="tools">
              {result.tools.length} tools: {result.tools.slice(0, 30).join(", ")}
              {result.tools.length > 30 ? "…" : ""}
            </div>
          )}
        </>
      ) : (
        <>
          <strong>✕ Failed</strong> after {secs}s. {result.error}
        </>
      )}
      {result.stderr.trim() && (
        <details open={!result.ok}>
          <summary>Server output</summary>
          <pre>{result.stderr}</pre>
        </details>
      )}
    </div>
  );
}
