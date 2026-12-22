/** Short app names for buttons and messages ("Restart Cursor"). */
const SHORT: Record<string, string> = {
  "claude-desktop": "Claude",
  "claude-code": "Claude Code",
  cursor: "Cursor",
  vscode: "VS Code",
  gemini: "Gemini CLI",
  codex: "Codex",
};

export const VERSION = "0.1.0 beta 6";

/** Opens an email to us with the version filled in. Never includes servers, paths or keys. */
export const feedbackUrl = () => {
  const system = /Mac/.test(navigator.userAgent) ? "Mac" : /Windows/.test(navigator.userAgent) ? "Windows" : "Linux";
  const body = [
    "What were you trying to do?", "", "",
    "What happened, or what was confusing?", "", "",
    "Which AI app do you use?", "", "",
    "Please don't include passwords or keys.",
    `MCPyoyo ${VERSION} on ${system}`,
  ].join("\n");
  return `mailto:hello@mcpyoyo.com?subject=${encodeURIComponent("MCPyoyo feedback")}&body=${encodeURIComponent(body)}`;
};

export const shortName = (id: string) => SHORT[id.split(":")[0]] ?? id;
