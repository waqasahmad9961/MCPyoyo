/** Short app names for buttons and messages ("Restart Cursor"). */
const SHORT: Record<string, string> = {
  "claude-desktop": "Claude",
  "claude-code": "Claude Code",
  cursor: "Cursor",
  vscode: "VS Code",
  gemini: "Gemini CLI",
  codex: "Codex",
};

export const shortName = (id: string) => SHORT[id.split(":")[0]] ?? id;
