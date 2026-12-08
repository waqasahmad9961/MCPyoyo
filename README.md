<p align="center">
  <img src="design/brand/out/svg/icon-app-pair.svg" width="96" alt="MCPyoyo icon: two switches, one on, one off">
</p>

<h1 align="center">MCPyoyo</h1>

<p align="center">
  <b>Flip MCP servers. Skip the JSON.</b><br>
  Turn MCP servers on and off for Claude Desktop, Claude Code, VS Code · Copilot, Gemini CLI, Codex and Cursor:
  from one window, without editing a config file.
</p>

<p align="center">
  <a href="https://mcpyoyo.com">Website</a> ·
  <a href="#download">Download</a> ·
  <a href="docs/USER-GUIDE.md">User guide</a> ·
  <a href="#screenshots">Screenshots</a> ·
  <a href="#faq">FAQ</a>
</p>

<p align="center">
  <a href="https://github.com/waqasahmad9961/MCPyoyo/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/waqasahmad9961/MCPyoyo?label=release&color=C15334"></a>
  <a href="https://github.com/waqasahmad9961/MCPyoyo/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/waqasahmad9961/MCPyoyo/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE.md"><img alt="License: FSL-1.1-ALv2" src="https://img.shields.io/badge/license-FSL--1.1--ALv2-1A1814"></a>
  <img alt="Platforms" src="https://img.shields.io/badge/platforms-macOS%20%7C%20Windows%20%7C%20Linux-6b6359">
  <img alt="Built with Tauri" src="https://img.shields.io/badge/built%20with-Tauri%202-24C8DB">
</p>

<p align="center">
  <img src="design/brand/out/svg/logo-web-on-bone-animated.svg" width="420" alt="MCPyoyo">
</p>

---

## See it in action

<p align="center">
  <img src="docs/images/watch-it-work.gif" width="820" alt="One server switched on in every AI app, reviewed and saved">
</p>

## Why MCPyoyo

Connecting an AI app to your tools (WordPress, GitHub, files, a browser) usually means hunting for a hidden JSON or
TOML file, pasting a block of text, hoping a comma is in the right place, and restarting the app. MCPyoyo does it for you:

- **One switch per server.** Turning a server off keeps its settings, so turning it back on takes one click.
- **One server, every AI app.** The **All apps** grid shows every server against every app. Switch one on everywhere
  with **All on**, or **+ Add** it to an app that doesn't have it yet. The format for each app is converted for you.
- **Copy, allow, done.** Copy a setup (for example "Copy configuration" in an Elementor or WPForms plugin, a README
  snippet, a `claude mcp add` or `codex mcp add` command). MCPyoyo offers to add it. Missing passwords get simple
  fields, and WordPress logins are encoded for you.
- **Nothing changes until you review it.** Every new server and every batch of changes goes through
  **Review and allow**, in plain words, showing exactly what will run.
- **Restart in one click.** MCPyoyo can quit and reopen Claude, Cursor, VS Code or Codex so they load the change, and for
  Claude it watches until the server says **connected**.
- **Safe by design.** A backup before every change (undo any time), atomic writes, your other settings and comments kept
  exactly as they are, and nothing leaves your computer.

## Supported apps

| App | Settings file MCPyoyo edits | Free | Restart button |
|---|---|:-:|:-:|
| Claude Desktop | `claude_desktop_config.json` | ✓ | ✓ (and checks it connects) |
| Claude Code | `~/.claude.json` (all projects, one project) and a project's `.mcp.json` | ✓ | runs in a terminal: start a new session |
| VS Code · Copilot | your profile's `mcp.json`, a project's `.vscode/mcp.json` | ✓ | ✓ |
| Gemini CLI | `~/.gemini/settings.json`, a project's `.gemini/settings.json` | ✓ | runs in a terminal: start a new session |
| Codex (app, CLI and IDE extension) | `~/.codex/config.toml` | ✓ | ✓ (the Codex app) |
| Cursor | `~/.cursor/mcp.json`, a project's `.cursor/mcp.json` | ✓ | ✓ |
| Windsurf, Antigravity, Copilot CLI, Zed, Cline, Roo Code, Kiro, Amp, OpenCode, Continue | | coming in Pro | |

ChatGPT isn't listed: its connectors are managed in your OpenAI account, not on your computer.

## Download

Free beta, version 0.1. Pick the file for your computer:

| System | File |
|---|---|
| macOS, Apple Silicon (M1–M4) | [MCPyoyo-mac-apple-silicon.dmg](https://github.com/waqasahmad9961/MCPyoyo/releases/latest/download/MCPyoyo-mac-apple-silicon.dmg) |
| macOS, Intel | [MCPyoyo-mac-intel.dmg](https://github.com/waqasahmad9961/MCPyoyo/releases/latest/download/MCPyoyo-mac-intel.dmg) |
| Windows 10/11, 64-bit | [MCPyoyo-windows-x64-setup.exe](https://github.com/waqasahmad9961/MCPyoyo/releases/latest/download/MCPyoyo-windows-x64-setup.exe) · [.msi](https://github.com/waqasahmad9961/MCPyoyo/releases/latest/download/MCPyoyo-windows-x64.msi) |
| Windows 10/11, 32-bit | [MCPyoyo-windows-x86-setup.exe](https://github.com/waqasahmad9961/MCPyoyo/releases/latest/download/MCPyoyo-windows-x86-setup.exe) · [.msi](https://github.com/waqasahmad9961/MCPyoyo/releases/latest/download/MCPyoyo-windows-x86.msi) |
| Linux (x86_64) | [AppImage](https://github.com/waqasahmad9961/MCPyoyo/releases/latest/download/MCPyoyo-linux-x86_64.AppImage) · [.deb](https://github.com/waqasahmad9961/MCPyoyo/releases/latest/download/MCPyoyo-linux-amd64.deb) |

Every release lists SHA-256 checksums in `SHA256SUMS.txt`. You can also download from [mcpyoyo.com](https://mcpyoyo.com).

> **First launch on a Mac.** The beta isn't notarized by Apple yet, so macOS may say *"MCPyoyo can't be opened"*.
> Move MCPyoyo to **Applications**, then run this once in Terminal and open it again:
> ```bash
> xattr -dr com.apple.quarantine /Applications/MCPyoyo.app
> ```
> **Windows** may show *"Windows protected your PC"*: click **More info → Run anyway**.

## Screenshots

### The app

| | |
|---|---|
| ![All apps: every server against every AI app](docs/images/app-all-apps.png) | ![Changes staged, not saved until you review](docs/images/app-changes-staged.png) |
| **All apps.** One row per server, one column per app. | **Stage changes.** Yellow outlines mark what will change. |
| ![Review and allow, in plain words](docs/images/app-review.png) | ![Saved, with a restart button for each app that needs it](docs/images/app-saved-restart.png) |
| **Review and allow.** What will run, and which passwords are copied. | **Saved.** A restart button for each app that needs one. |
| ![Restart Codex](docs/images/app-restart.png) | ![Codex reopened](docs/images/app-restart-done.png) |
| **Restart any app.** Codex, Cursor, VS Code or Claude. | **Done.** The app reopened with your changes. |
| ![Add a server from a template, a paste or a command](docs/images/app-add-server.png) | ![Permission first](docs/images/app-allow-access.png) |
| **Add a server.** Templates, pasted JSON/TOML or a command. | **Permission first.** Nothing is read until you allow it. |

### The website

| | |
|---|---|
| ![Website hero](docs/images/site-hero.png) | ![Supported platforms](docs/images/site-platforms.png) |
| ![Watch it work](docs/images/site-watch-it-work.png) | ![Download chooser](docs/images/site-download.png) |

The screenshots use sample data. Your own servers and passwords never appear in them.

## User guide

The step-by-step guide is in **[docs/USER-GUIDE.md](docs/USER-GUIDE.md)**: install, allow access, add your first server
(WordPress, GitHub, files), use one server in every app, restart, undo with backups, and remove a server safely.

## FAQ

**Is my data sent anywhere?** No. MCPyoyo only reads and writes the settings files on your computer. Passwords and keys
stay in those files, are masked in the app and are never logged or uploaded.

**What if something goes wrong?** Every change makes a backup first. Open **Backups** and restore any earlier version.
If a settings file has an error in it, MCPyoyo refuses to change it and tells you where the error is.

**Does turning a server off delete it?** No. Its settings are kept by MCPyoyo, so you can turn it back on any time.

**Why does Codex have one switch for the app and the CLI?** The Codex app, the `codex` CLI and the IDE extension all
read the same `~/.codex/config.toml`, so one switch covers all three.

**Is MCPyoyo made by Anthropic, OpenAI, Google, GitHub, Microsoft or Cursor?** No. MCPyoyo is independent and not
affiliated with any of them.

## Development

Requirements: Node 20+, Rust (rustup), and on macOS the Xcode Command Line Tools.

```bash
npm install
npm run dev:safe   # runs the app against copies of your settings in .sandbox/, never the real files
npm test           # Rust unit tests (config safety, TOML, probes)
npx tsc --noEmit   # type-check the interface
```

Open `http://localhost:1420/?mock=granted` in a browser to see the interface with sample data. Installers for every
platform are built by GitHub Actions ([build.yml](.github/workflows/build.yml)). Push a tag such as `v0.1.0-beta4` and
a release with all installers is published. Every push and pull request runs the tests in
[CI](.github/workflows/ci.yml).

---

## Security

Settings files often hold passwords and API keys, so MCPyoyo asks before it reads any app's settings, backs up before
every change, masks secrets and never uploads them. Found a vulnerability? Please report it privately. See
[SECURITY.md](SECURITY.md).

## Contributing

Bug reports, ideas and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) and our
[code of conduct](CODE_OF_CONDUCT.md). What changed in each version is in the [changelog](CHANGELOG.md).

## License

MCPyoyo is source-available under the [Functional Source License 1.1, Apache 2.0 future license](LICENSE.md)
(FSL-1.1-ALv2). You can use, study and modify it for any purpose except offering a competing product or service. Two
years after each release, that version becomes available under the Apache License 2.0.

## Contact

Questions, partnerships or press: [hello@mcpyoyo.com](mailto:hello@mcpyoyo.com) · [mcpyoyo.com](https://mcpyoyo.com)

---

<p align="center">© 2026 MCPyoyo · <a href="mailto:hello@mcpyoyo.com">hello@mcpyoyo.com</a> · Not affiliated with Anthropic, Google, OpenAI, GitHub, Microsoft or Cursor.</p>
