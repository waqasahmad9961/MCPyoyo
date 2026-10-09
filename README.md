# MCP Switchboard

Turn MCP servers on and off, add new ones from templates or pasted JSON, test them, and
read their logs — without hand-editing `claude_desktop_config.json`.

Not affiliated with Anthropic.

## Features (v0.1)
- On/off switch per server (turning off keeps the settings so you can turn it back on)
- Add servers from templates (npx, uvx, Docker, remote URL, filesystem) or paste JSON from a README
- **Test** a server before restarting Claude: see its tools or the exact error
- View Claude's log for each server
- Automatic backup before every change, one-click restore
- Delete with a cleanup checklist (revoke the keys/app passwords the server used)
- Restart Claude from the app

## Development
Requirements: Node 20+, Rust (rustup), Xcode Command Line Tools.

```bash
npm install
npm run dev:safe   # works on a copy of your config in .sandbox/
npm test           # Rust unit tests
```
