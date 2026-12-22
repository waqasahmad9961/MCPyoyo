# MCPyoyo user guide

MCPyoyo turns MCP servers on and off for your AI apps (Claude Desktop, Claude Code, VS Code · Copilot, Gemini CLI,
Codex and Cursor) without editing settings files. This guide takes about five minutes.

**Contents**
1. [Install](#1-install)
2. [Allow access to an app](#2-allow-access-to-an-app)
3. [Add your first server](#3-add-your-first-server)
4. [One server, every AI app](#4-one-server-every-ai-app)
5. [Apply the change: restart or new session](#5-apply-the-change-restart-or-new-session)
6. [Turn servers on and off](#6-turn-servers-on-and-off)
7. [Test a server and read its log](#7-test-a-server-and-read-its-log)
8. [Undo anything with Backups](#8-undo-anything-with-backups)
9. [Remove a server safely](#9-remove-a-server-safely)
10. [Projects: servers for one folder only](#10-projects-servers-for-one-folder-only)
11. [VS Code's new settings file](#11-vs-codes-new-settings-file)
12. [Troubleshooting](#12-troubleshooting)

---

## 1. Install

Download the file for your computer from [mcpyoyo.com](https://mcpyoyo.com) or the
[latest release](https://github.com/waqasahmad9961/MCPyoyo/releases/latest).

| System | File | How to install |
|---|---|---|
| Mac with Apple Silicon (M1–M4) | `MCPyoyo-mac-apple-silicon.dmg` | Open it, drag MCPyoyo to Applications |
| Mac with Intel | `MCPyoyo-mac-intel.dmg` | Open it, drag MCPyoyo to Applications |
| Windows | Coming soon | Still being tested |
| Linux | Coming soon | Still being tested |

Not sure which Mac you have? Apple menu → **About This Mac**: "Chip: Apple M…" means Apple Silicon, "Processor: Intel"
means Intel.

**First launch on a Mac.** The beta isn't notarized by Apple yet. If macOS says *"MCPyoyo can't be opened"* or
*"Not Opened"*, run this once in Terminal, then open MCPyoyo again:

```bash
xattr -dr com.apple.quarantine /Applications/MCPyoyo.app
```

## 2. Allow access to an app

MCPyoyo never reads or changes an app's settings until you allow it. Click an app in the sidebar (for example
**Claude Desktop**). You'll see which file MCPyoyo will change and what it promises:

![Allow access](images/app-allow-access.png)

Click **Allow access**. You can revoke it any time from the bottom of the sidebar.

## 3. Add your first server

There are three ways to add a server. Use whichever you have.

**A. Copy and let MCPyoyo find it (easiest).** In your WordPress plugin (Elementor, WPForms…) or a README, click
**Copy configuration**, or select the setup text and copy it. Switch to MCPyoyo: a green bar says *"Found an MCP setup
in your clipboard"*. Click **Review and add**. Any of these works:

- JSON (`{"mcpServers": {…}}`)
- a `claude mcp add …` command
- a Codex `[mcp_servers.name]` block or a `codex mcp add …` command

**B. Choose what to connect.** Click **+ Add server** and pick one:

- **A WordPress site:** copy the setup from your plugin, then click **Paste what I copied**.
- **Another website or service:** enter the web address it gave you for MCP, and choose how you sign in.
- **A setup I copied:** paste JSON or a command from any website or README.
- **Folders on this Mac:** list the folders your AI app may read and change.

**C. Something else.** For a command, Node or Python package, or Docker, choose **Something else** and pick a template.

![What do you want to connect?](images/app-add-server.png)

If the setup needs a password, key or site address, MCPyoyo shows simple fields for it. For **WordPress**, enter your
username and an *application password* (WordPress → Users → Profile → Application Passwords). MCPyoyo encodes them
for you.

Then **Review and allow**: you see exactly what will run and which site it connects to. Click **Allow and add**.

## 4. One server, every AI app

Open **All apps** at the top of the sidebar. Each row is a server; each column is an AI app.

![All apps](images/app-all-apps.png)

- **A switch** turns that server on or off in that app.
- **+ Add** copies the server into an app that doesn't have it yet. MCPyoyo converts the format for that app (for
  example, Claude Desktop needs remote servers through `mcp-remote`, and Codex uses TOML).
- **All on / All off** does the whole row at once.
- **differs by app** means a server with the same name has different settings in some apps. Adding it copies the one
  shown.

Nothing is saved yet. Changed switches get a yellow outline, and a bar shows how many changes are waiting:

![Changes staged](images/app-changes-staged.png)

Click **Review changes**. Each change is listed in plain words, with what will run and which passwords are copied:

![Review changes](images/app-review.png)

Click **Allow and save**. MCPyoyo makes a backup of each file first, then saves.

## 5. Apply the change: restart or new session

Most AI apps read their MCP servers when they start. After a change, MCPyoyo offers to restart the app for you:

![Restart an app](images/app-restart.png)

| App | What happens |
|---|---|
| **Claude Desktop** | **Restart Claude now** quits and reopens Claude, then watches until each server says **connected**. |
| **Codex app** | **Restart Codex now** quits and reopens it. In a terminal, start a new `codex` session; `/mcp` lists servers. |
| **Cursor, VS Code** | They usually load changes by themselves. If a server doesn't appear, click **Restart Cursor / Restart VS Code**. |
| **Claude Code, Gemini CLI** | These run in a terminal: start a new session. In Claude Code type `/mcp` to reconnect; in Gemini CLI `/mcp` lists servers. |

The first time, macOS asks whether MCPyoyo may control the app. Click **OK**. Apps quit normally, so editors ask you to
save open files first.

![Done](images/app-restart-done.png)

## 6. Turn servers on and off

On an app's page, use the switch next to a server. **Off** removes it from the app's settings but MCPyoyo keeps a copy,
so turning it back **on** restores it exactly. Then apply the change as in step 5.

## 7. Test a server and read its log

- **Test** starts the server (or connects to its URL) and lists its tools. If it fails, you see the exact error. Do this
  before restarting the app.
- **Logs** (Claude Desktop) shows Claude's own log for that server, with passwords hidden.

## 8. Undo anything with Backups

Every change makes a backup of the settings file first (the newest 30 are kept). Open **Backups** in the sidebar and
click **Restore** on any earlier version. For Claude Code, restoring only puts back the MCP settings and keeps the rest
of `~/.claude.json` (your history and trusted folders) as it is now.

If a settings file has an error in it (for example a missing comma after a hand edit), MCPyoyo won't change it. It
tells you the line, and you can fix it or restore a backup.

## 9. Remove a server safely

Click **Delete**. MCPyoyo shows a checklist: the keys or application passwords the server used, and the sites it
connected to, so you can revoke them there too. If you might need the server again, choose **Disable instead**.

## 10. Projects: servers for one folder only

Some apps can also keep servers for one project folder:

- **Claude Code:** "Where:" → *all projects*, *one project, just me*, or *one project, shared with the team* (the
  project's `.mcp.json`).
- **Cursor, VS Code, Gemini CLI:** "Where:" → *All projects* or **Choose project folder…**

VS Code and Claude Code share the project's `.mcp.json`. VS Code uses it once you trust the folder. If you turn a server off there from the VS Code page, Claude Code
won't see it either.

Files shared with a team are usually committed to git, so don't put passwords in them. Use placeholders instead: `${NAME}`
for Claude Code and VS Code, `${env:NAME}` for Cursor. **All apps** shows the all-projects settings; project servers are on each
app's own page.

## 11. VS Code's new settings file

VS Code changed where Copilot reads MCP servers. It now uses `~/.copilot/mcp-config.json`, the same file as Copilot CLI,
and removes the old mode in **February 2027**. MCPyoyo uses the new file since beta 5, so it asks for your permission
again the first time you open **VS Code · Copilot**.

If you still have servers in the old file, a yellow note appears on that page. Click **Review and move**:

- Servers that can be moved are listed. Servers that are off stay off.
- A server that asked for a password when it started can't be moved as it is. Click **Add it again** and type the
  password once. Then click **Remove old copy**.
- Both files are backed up first, and **Backups** can restore either one.

## 12. Troubleshooting

| Problem | Fix |
|---|---|
| macOS: "MCPyoyo can't be opened" | Run the `xattr` command from step 1. |
| The server doesn't show up after saving | Apply the change (step 5). In terminal tools, start a new session. |
| Claude shows "failed" for a server | Click **Test** on the server to see the error, then **Logs**. Common causes: wrong password, a site URL typo, or Node.js not installed (for `npx` servers). |
| "Can't read the config file" | The file has an error from a hand edit. Click **Show file** to fix it, or **Restore a backup**. |
| Restart says the app "didn't quit" | The app may be asking you something (like saving a file). Answer it, or quit the app yourself and reopen it. |

Questions or ideas? Email [hello@mcpyoyo.com](mailto:hello@mcpyoyo.com).
