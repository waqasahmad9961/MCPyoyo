# Changelog

All notable changes to MCPyoyo are listed here. Versions follow [Semantic Versioning](https://semver.org).

## [0.1.0-beta6] - 2026-12-23

### Added
- Adding a server starts with a simple question: **What do you want to connect?** A WordPress site, another website, a
  setup you copied, or folders on your Mac. Commands and templates are under **Something else**.
- **Send feedback** in the sidebar opens an email to us. It never includes your servers, passwords or keys.

### Changed
- Only the AI apps found on your Mac are listed. **Show more** brings back the others.
- The apps coming in Pro take one line instead of nine.

### Fixed
- Adding a server to Codex now says Codex on the review screen, not Claude Desktop.

### Security
- Updated the libraries MCPyoyo is built with.

## [0.1.0-beta5] - 2026-12-22

### Added
- **Copilot CLI** is supported for free: it shares its settings file with Copilot in VS Code.
- **Review and move** brings servers from VS Code's old settings file to the new one, with a backup of both.
- Setups that ask for a password with `${input:…}` now get a simple password field, in every app.

### Changed
- **VS Code · Copilot** now uses the file Copilot reads: `~/.copilot/mcp-config.json`, or a project's `.mcp.json`. VS Code
  removes the old mode in February 2027. MCPyoyo asks for permission again because the file is new.
- Security updates for the libraries MCPyoyo is built with.

## [0.1.0-beta4] - 2026-12-09

### Added
- **All apps** grid: every server against every AI app. Switch a server on or off in several apps at once, or copy it
  into an app that doesn't have it yet, with a review step before anything is saved.
- **Codex** (app, CLI and IDE extension) in the free plan. Edits only the MCP part of `~/.codex/config.toml` and keeps
  comments and other settings exactly as they were. Paste `[mcp_servers.…]` blocks or `codex mcp add` commands.
- One-click **restart** for Claude, Cursor, VS Code and Codex after a change.
- Installers for macOS (Apple Silicon and Intel), Windows (64-bit and 32-bit, `.exe` and `.msi`) and Linux
  (`.AppImage` and `.deb`), with SHA-256 checksums.

### Changed
- New app icon: two switches, one on and one off.

## [0.1.0-beta3] - 2026-12-03

### Added
- Gemini CLI support.
- First Windows (64-bit and 32-bit) and Linux builds, built automatically on GitHub.
- Separate installers for Apple Silicon and Intel Macs, and an installer chooser on the website.

## [0.1.0-beta2] - 2026-11-08

### Changed
- Clearer first-launch steps for Macs, since the beta isn't notarized yet.

## [0.1.0-beta1] - 2026-10-28

### Added
- Claude Desktop, Claude Code (all projects, one project, shared project), Cursor and VS Code · Copilot.
- On/off switches that keep a server's settings, add from templates, pasted JSON or `claude mcp add`, and Test.
- Permission screen, a review-and-allow step, and simple fields for missing passwords and keys (including WordPress
  application passwords).
- Copy a setup anywhere and MCPyoyo offers to add it.
- Backups and restore, a safe delete checklist, Claude's logs, and one-click restart that checks the server connected.

[0.1.0-beta5]: https://github.com/waqasahmad9961/MCPyoyo/releases/tag/v0.1.0-beta5
[0.1.0-beta4]: https://github.com/waqasahmad9961/MCPyoyo/releases/tag/v0.1.0-beta4
