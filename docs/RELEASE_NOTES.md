**MCPyoyo free beta.** Turn MCP servers on and off for Claude Desktop, Claude Code, VS Code · Copilot, Gemini CLI,
Codex and Cursor, without editing settings files.

### New in this version
- **All apps:** one grid of every server against every AI app. Switch a server on in several apps at once, or add it
  to an app that doesn't have it yet. Nothing is saved until you review the changes.
- **Codex (app, CLI and IDE extension), free:** MCPyoyo edits only the MCP part of `~/.codex/config.toml` and keeps your
  other settings and comments exactly as they were. Paste `[mcp_servers.…]` blocks or `codex mcp add` commands.
- **Restart any app:** after a change, restart Claude, Cursor, VS Code or Codex with one click.
- **New icon:** two switches, one on and one off.

### Which file do I need?
| System | File |
|---|---|
| Mac, Apple Silicon (M1–M4) | `MCPyoyo-mac-apple-silicon.dmg` |
| Mac, Intel | `MCPyoyo-mac-intel.dmg` |
| Windows 64-bit | `MCPyoyo-windows-x64-setup.exe` (or `.msi`) |
| Windows 32-bit | `MCPyoyo-windows-x86-setup.exe` (or `.msi`) |
| Linux | `MCPyoyo-linux-x86_64.AppImage` or `MCPyoyo-linux-amd64.deb` |

**First launch on a Mac:** the beta isn't notarized yet. If macOS says it can't be opened, run
`xattr -dr com.apple.quarantine /Applications/MCPyoyo.app` once in Terminal. On Windows, click
**More info → Run anyway**.

Checksums are in `SHA256SUMS.txt`. The full guide is in [docs/USER-GUIDE.md](https://github.com/waqasahmad9961/MCPyoyo/blob/main/docs/USER-GUIDE.md).
