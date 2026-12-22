**MCPyoyo free beta.** Turn MCP servers on and off for Claude Desktop, Claude Code, VS Code · Copilot, Gemini CLI,
Codex and Cursor, without editing settings files.

### New in this version
- **VS Code · Copilot is up to date.** VS Code changed where Copilot reads its MCP servers, and removes the old mode in
  February 2027. MCPyoyo now uses the new file, and **Review and move** brings your existing servers across after
  backing up both files. It asks for your permission again, because the file is new.
- **Copilot CLI, free.** It shares that file with VS Code, so your servers work in both.
- **Password prompts become simple fields.** Setups that use `${input:…}` now ask you once, in every app.

### Which file do I need?
| System | File |
|---|---|
| Mac, Apple Silicon (M1–M4) | `MCPyoyo-mac-apple-silicon.dmg` |
| Mac, Intel | `MCPyoyo-mac-intel.dmg` |
| Windows | Coming soon |
| Linux | Coming soon |

**First launch on a Mac:** the beta isn't notarized yet. If macOS says it can't be opened, run
`xattr -dr com.apple.quarantine /Applications/MCPyoyo.app` once in Terminal.

Checksums are in `SHA256SUMS.txt`. The full guide is in [docs/USER-GUIDE.md](https://github.com/waqasahmad9961/MCPyoyo/blob/main/docs/USER-GUIDE.md).
