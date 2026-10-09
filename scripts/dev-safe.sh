#!/bin/sh
# Run the app against a COPY of the Claude Desktop config so development never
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
export PATH="$HOME/.cargo/bin:$PATH"
MCPSB_CLAUDE_DESKTOP_CONFIG="$COPY" exec npm run tauri dev
