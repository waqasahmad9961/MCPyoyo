#!/bin/sh
# Run the app against COPIES of the Claude Desktop and Claude Code configs so development never
# touches the real file. The copy lives in .sandbox/ (git-ignored; may contain secrets).
set -e
cd "$(dirname "$0")/.."
mkdir -p .sandbox
COPY="$PWD/.sandbox/claude_desktop_config.json"
REAL="$HOME/Library/Application Support/Claude/claude_desktop_config.json"
if [ ! -f "$COPY" ] && [ -f "$REAL" ]; then
  cp "$REAL" "$COPY"
  echo "Copied your Claude config to $COPY"
fi
CODE_COPY="$PWD/.sandbox/claude.json"
if [ ! -f "$CODE_COPY" ] && [ -f "$HOME/.claude.json" ]; then
  cp "$HOME/.claude.json" "$CODE_COPY"
  echo "Copied your Claude Code config to $CODE_COPY"
fi
export PATH="$HOME/.cargo/bin:$PATH"
# Cursor and VS Code start from empty test files (created on the first change).
MCPSB_CLAUDE_DESKTOP_CONFIG="$COPY" MCPSB_CLAUDE_CODE_CONFIG="$CODE_COPY" \
  MCPSB_CURSOR_CONFIG="$PWD/.sandbox/cursor-mcp.json" MCPSB_VSCODE_CONFIG="$PWD/.sandbox/vscode-mcp.json" \
  MCPSB_GEMINI_CONFIG="$PWD/.sandbox/gemini-settings.json" MCPSB_CODEX_CONFIG="$PWD/.sandbox/codex-config.toml" \
  MCPSB_COPILOT_CONFIG="$PWD/.sandbox/copilot-mcp-config.json" \
  exec npm run tauri dev
