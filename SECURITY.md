# Security policy

MCPyoyo edits the settings files that tell AI apps which MCP servers to run, and those files often hold passwords and
API keys. We take that seriously, and we're grateful for reports that help keep users safe.

## Reporting a vulnerability

**Please don't open a public issue for security problems.** Report them privately instead:

- **GitHub:** [Report a vulnerability](https://github.com/waqasahmad9961/MCPyoyo/security/advisories/new) (private
  to the maintainers), or
- **Email:** [hello@mcpyoyo.com](mailto:hello@mcpyoyo.com) with "Security" in the subject.

Please include the version (shown in the app and in the installer name), your operating system, the steps to reproduce,
and what an attacker could do. We'll acknowledge your report within **3 business days**, keep you updated, and credit you
in the release notes if you'd like.

## Supported versions

| Version | Security fixes |
|---|---|
| Latest beta (0.1.x) | ✓ |
| Older betas | Please update to the latest release |

## How MCPyoyo protects your settings

- **Permission first.** MCPyoyo never reads or writes an app's settings file until you allow it for that app.
- **Review before anything runs.** Every new server is shown in plain words (the command it runs, the site it connects
  to, which passwords it copies) before it's saved.
- **Backups and safe writes.** Each change makes a backup first, writes atomically, keeps every setting it doesn't own
  untouched, and refuses to change a file it can't read correctly.
- **Secrets stay local.** Passwords and keys stay in the apps' own settings files. They're masked in the interface, never
  logged and never uploaded. MCPyoyo makes no network requests of its own, except when you click **Test** on a remote
  server.
- **Small attack surface.** The app window has a strict Content Security Policy and only three permissions (core,
  opening links, reading the clipboard to detect a copied setup).

## Out of scope

- MCP servers themselves. MCPyoyo runs or connects to the servers you add, so only add servers you trust.
- Unsigned beta installers. The beta isn't code-signed yet; download only from
  [mcpyoyo.com](https://mcpyoyo.com) or [GitHub Releases](https://github.com/waqasahmad9961/MCPyoyo/releases), and
  check the file against `SHA256SUMS.txt`.
