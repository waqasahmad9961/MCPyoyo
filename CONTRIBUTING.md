# Contributing to MCPyoyo

Thanks for helping make MCP servers easier for everyone. Bug reports, ideas and pull requests are all welcome.

## Ways to help

- **Report a bug:** [open a bug report](https://github.com/waqasahmad9961/MCPyoyo/issues/new?template=bug_report.yml).
  Include your OS, the AI app and what you expected to happen. **Never paste passwords, API keys or tokens.** Replace
  them with `***`.
- **Suggest a feature or a new AI app:** [open a feature request](https://github.com/waqasahmad9961/MCPyoyo/issues/new?template=feature_request.yml).
- **Security problems:** please report them privately. See [SECURITY.md](SECURITY.md).

## Development setup

Requirements: Node 20+, Rust (via [rustup](https://rustup.rs)), and on macOS the Xcode Command Line Tools. On Linux,
install the [Tauri prerequisites](https://tauri.app/start/prerequisites/).

```bash
npm install
npm run dev:safe   # runs the app against copies of your settings in .sandbox/, never the real files
```

Open `http://localhost:1420/?mock=granted` in a browser to work on the interface with sample data.

Before opening a pull request:

```bash
npm test           # Rust unit tests
npx tsc --noEmit   # type-check the interface
```

## Ground rules for code that touches settings files

These protect users' real configurations. Pull requests that break them can't be merged:

1. Back up the file before every write, and write atomically (temp file, then rename).
2. Never write a file that failed to parse. Show the error and offer a backup instead.
3. Keep every key, setting, comment and the key order that MCPyoyo doesn't own.
4. Never read or write an app's settings until the user has allowed it for that app.
5. Never log, upload or display secrets unmasked.
6. Tests must use sandbox copies (the `MCPSB_*_CONFIG` variables), never real settings files.

## Pull requests

- Keep each pull request to one change, and describe what it does and how you tested it.
- Add or update tests for changes in `src-tauri/src/config.rs`.
- Write interface text in plain words a non-developer understands.

## License

MCPyoyo is licensed under the [Functional Source License 1.1 (Apache 2.0 future license)](LICENSE.md). By contributing,
you agree your contribution is licensed under the same terms.
