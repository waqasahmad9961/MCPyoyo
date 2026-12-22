# MCPyoyo

Desktop app (Tauri 2 + React/TypeScript) that manages MCP servers for AI apps
without hand-editing JSON. macOS first, Windows second. Free core + paid Pro.

## Layout
- `src-tauri/src/config.rs` — all reads/writes of client config files. Unit-tested.
- `src-tauri/src/probe.rs` — "Test server": spawn stdio server, MCP initialize + tools/list.
- `src-tauri/src/system.rs` — OS paths, PATH fix-up, restart Claude, logs, reveal in Finder.
- `src-tauri/src/lib.rs` — Tauri commands (thin; run blocking work via `blocking()`).
- `src-tauri/src/vscode_move.rs` — moves servers from VS Code's old `servers` files to the ones Copilot reads now.
- `src-tauri/src/settings.rs` — per-client user permission; data commands refuse until granted.
- `src/` — React UI. `api.ts` wraps every command; `templates.ts` holds add-server templates and paste parsing;
  `inputs.ts` finds missing passwords/keys/placeholders and fills them (incl. WordPress Basic auth).
- `src/devMock.ts` — dev-only fake backend: open http://localhost:1420/?mock (or ?mock=granted) in a browser.

## Config-safety rules (never break these)
1. Back up the target file before every write (`backup_current`), keep newest 30.
2. Never write a file we failed to parse. Invalid JSON → show error + offer restore.
3. Atomic writes only (`atomic_write_json`: temp file in same dir, fsync, rename).
4. Preserve every key we don't own, and key order (`serde_json` `preserve_order`).
5. Disabled servers live in our app-data store, not in the client config.
6. Permission first: never read/write a client config until the user allowed it (enforced in Rust `manager()`).
   Every new server goes through "Review and allow".
7. Secrets: never log them; mask in UI; no network calls except opt-in update checks.
8. Develop with `npm run dev:safe` (edits `.sandbox/` copies via `MCPSB_CLAUDE_DESKTOP_CONFIG` and
   `MCPSB_CLAUDE_CODE_CONFIG`, `MCPSB_CURSOR_CONFIG`, `MCPSB_VSCODE_CONFIG`, `MCPSB_GEMINI_CONFIG`, `MCPSB_CODEX_CONFIG`, `MCPSB_COPILOT_CONFIG`; project files go under .sandbox/projects).
   Never point tests at the real config.
9. `~/.claude.json` is Claude Code's own state file: writes must stay byte-identical outside MCP keys
   (`fidelity_on_real_file_copy` test: `MCPSB_FIDELITY_FILE=<copy> npm test`), and restores only touch MCP keys.

## Commands
- `npm run dev:safe` — run app against the sandbox copy
- `npm test` — Rust unit tests (config + probe)
- `npx tsc --noEmit` — typecheck UI
- `npm run tauri build` — release bundle (.app/.dmg)

## Roadmap
- M1/M2 ✅ Claude Desktop: list, toggle, add/edit/paste, delete checklist, test, logs, backups, restart.
- M3 ✅ Claude Code: user (`~/.claude.json` mcpServers), local (`projects[path].mcpServers`), project (`.mcp.json`;
  toggles via `projects[path].disabledMcpjsonServers`). Remote `type: http` servers, `claude mcp add` paste, HTTP Test.
- M4 ✅ Cursor (`~/.cursor/mcp.json`, `<project>/.cursor/mcp.json`) and VS Code (profile `mcp.json` + `<project>/.vscode/mcp.json`,
  key `servers`, `inputs` kept). Per-app format via `normalizeFor` (templates.ts); remote → mcp-remote for Claude Desktop.
  Project folders: chosen via dialog (settings `<app>-projects`) + Claude Code projects that already have the file.
- ✅ All apps grid (src/Grid.tsx); Codex (`~/.codex/config.toml`, TOML via toml_edit, only `mcp_servers` tables rewritten);
  restart for any desktop app (`system::restart_app`: Claude, Cursor, VS Code, Codex).
- M5 Pro: license (Lemon Squeezy), profiles, menu-bar quick toggle, copy servers between apps.
- M6 Signing + notarization, updater, legal pages, real app icon.
- Phase 2: Windows build (NSIS/MSI, code signing), then marketing.

- ✅ VS Code · Copilot uses `~/.copilot/mcp-config.json` (shared with Copilot CLI) and `<project>/.mcp.json`, key `mcpServers`.
  The old `Code/User/mcp.json` and `.vscode/mcp.json` (client ids `vscode:old`, `vscode:old-project:<path>`) are only read to
  move servers out; VS Code drops them in February 2027. Entries we can't convert (`${input:…}`, envFile, sandbox) stay put.

## Branding
Bundle id `com.mcpyoyo.desktop` (was `com.mcpswitchboard.app`; `migrate_old_data` in lib.rs copies the old data dir on first launch).
Name: MCPyoyo (mcpyoyo.com). Brand assets: `npm run brand` → design/brand/out. Don't use "Claude" or Anthropic marks in the
app name/icon; always show "Not affiliated with Anthropic".
