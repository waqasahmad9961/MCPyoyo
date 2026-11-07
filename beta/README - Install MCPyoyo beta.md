# MCPyoyo beta: install and test

Thanks for testing! MCPyoyo turns MCP servers on and off for Claude Desktop, Claude Code,
Cursor and VS Code, without editing JSON files.

## Install (2 minutes)

1. Open `MCPyoyo_0.1.0-beta2_universal.dmg` and drag **MCPyoyo** into **Applications**.
2. Open MCPyoyo from Applications. Because this beta isn't notarized by Apple yet, macOS
   blocks it the first time:
   - Click **Done** (or **OK**) on the warning.
   - Open **System Settings → Privacy & Security**, scroll down, and click **Open Anyway**
     next to "MCPyoyo was blocked".
   - Confirm with your password. You only do this once.
3. If there's no **Open Anyway** button, or macOS says the app **"is damaged"**, open
   Terminal, paste this line and press Return, then open MCPyoyo again:
   `xattr -dr com.apple.quarantine /Applications/MCPyoyo.app`

Works on macOS 11 or newer, on both Apple Silicon and Intel Macs.

## Before you start

- MCPyoyo asks permission before it reads or changes any app's settings, and makes a
  **backup before every change** (sidebar → Backups → Restore).
- Nothing is uploaded: no accounts, no tracking. Passwords stay in each app's own
  settings file on your Mac.

## What to try

1. **Claude Desktop:** click Allow access, then **+ Add server → Paste JSON** with a setup from
   a plugin or README (or copy it and switch to MCPyoyo: it offers to add it).
   Fill any password fields → **Allow and add** → **Restart Claude now**. Does it say
   **connected**?
2. Turn a server **off and on** with its switch, then restart Claude. Does Claude follow?
3. **Claude Code / Cursor / VS Code:** add a server to "All projects" and check it shows up
   in that app.
4. Try **Test**, **Logs**, **Delete** and **Backups → Restore**.

## Send feedback

Please tell us:
- your Mac (Apple Silicon or Intel) and macOS version,
- what you tried, what you expected, and what happened,
- a screenshot of any error. **Hide passwords and tokens before sharing.**

Not affiliated with Anthropic, Cursor or Microsoft.
