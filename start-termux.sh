#!/data/data/com.termux/files/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

DATA_DIR="${BRIDGE_DATA_DIR:-$HOME/.gemini/antigravity-web-bridge}"
PID_FILE="$DATA_DIR/server.pid"
LOG_FILE="$DATA_DIR/server.log"
PORT_NUM="${PORT:-${BRIDGE_PORT:-8787}}"
mkdir -p "$DATA_DIR"

MODE="foreground"
REBUILD=0
for arg in "$@"; do
  case "$arg" in
    --daemon|-d) MODE="daemon" ;;
    --stop) MODE="stop" ;;
    --status) MODE="status" ;;
    --rebuild) REBUILD=1 ;;
  esac
done

is_running() {
  if [ -f "$PID_FILE" ]; then
    local pid
    pid="$(cat "$PID_FILE" 2>/dev/null || true)"
    if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
      echo "$pid"
      return 0
    fi
  fi
  return 1
}

if [ "$MODE" = "status" ]; then
  if pid="$(is_running)"; then
    echo "Antigravity Termux Bridge is running (PID $pid) on http://127.0.0.1:$PORT_NUM"
    exit 0
  else
    echo "Antigravity Termux Bridge is not running."
    exit 1
  fi
fi

if [ "$MODE" = "stop" ]; then
  if pid="$(is_running)"; then
    kill "$pid" 2>/dev/null || true
    rm -f "$PID_FILE"
    echo "Stopped Antigravity Termux Bridge (PID $pid)."
  else
    rm -f "$PID_FILE"
    echo "Antigravity Termux Bridge is not running."
  fi
  exit 0
fi

if [ ! -d "node_modules" ]; then
  echo "Installing dependencies..."
  npm install --no-audit --no-fund
fi

if [ ! -f "dist/index.html" ] || [ "$REBUILD" -eq 1 ]; then
  echo "Building mobile web frontend..."
  npm run build
fi

if command -v termux-wake-lock >/dev/null 2>&1; then
  termux-wake-lock || true
fi

if [ "$MODE" = "daemon" ]; then
  if pid="$(is_running)"; then
    echo "Antigravity Termux Bridge is already running (PID $pid) on http://127.0.0.1:$PORT_NUM"
    exit 0
  fi
  if command -v setsid >/dev/null 2>&1; then
    setsid nohup node "$SCRIPT_DIR/server/index.ts" >>"$LOG_FILE" 2>&1 </dev/null &
  else
    nohup node "$SCRIPT_DIR/server/index.ts" >>"$LOG_FILE" 2>&1 </dev/null &
  fi
  NEW_PID=$!
  echo "$NEW_PID" > "$PID_FILE"
  echo "Started Antigravity Termux Bridge in background (PID $NEW_PID)"
  echo "URL:  http://127.0.0.1:$PORT_NUM"
  echo "Logs: $LOG_FILE"
  exit 0
fi

exec node "$SCRIPT_DIR/server/index.ts"
