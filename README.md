# Antigravity Mobile — Termux Web Bridge

A mobile-first web UI and local Termux Express backend bridge for **Antigravity CLI (`agy`)**.

## Quick Start (Termux)

```bash
npm install
npm run build
npm run start
```

Or run the launcher script (supports foreground, background daemon, status, and stop):

```bash
./start-termux.sh             # Foreground (builds dist/ if needed)
./start-termux.sh --daemon    # Detached background daemon with wake-lock + PID/log files
./start-termux.sh --status    # Check if the daemon is running
./start-termux.sh --stop      # Stop the background daemon
```

Then open **`http://127.0.0.1:8787`** in Chrome on your Android phone (you can also tap Chrome's **Add to Home screen** to use it like a native app).

## Remote Start & Auto-Start (`Remote` Tab in Backend Settings)

Because mobile browsers cannot directly spawn OS processes when a local server is stopped, the app includes built-in remote management in **Backend Settings → Remote**:

- **Antigravity CLI (`agy`) Remote Control**: Start, inspect, or stop `agy remote-control` right from the web UI (`POST /control/agy-remote`).
- **Server Restart**: Restart the Termux bridge daemon remotely from the UI (`POST /control/restart-server`).
- **1-Tap Home Screen Shortcuts (`Termux:Widget`) & Auto-Start (`Termux:Boot`)**: Tap **Install** (`POST /control/install-launchers`) to generate:
  - `~/.shortcuts/Antigravity Web.sh` — starts the bridge daemon, acquires `termux-wake-lock`, and opens `http://127.0.0.1:8787` in Chrome in 1 tap.
  - `~/.shortcuts/Start agy Remote.sh` — starts `agy remote-control` in 1 tap.
  - `~/.termux/boot/start-antigravity-bridge.sh` — auto-starts the bridge on phone boot.
- **SSH Remote Start**: Copyable `ssh -p 8022 ...` commands to remotely start the server or `agy` from another device.

## Development Mode

Run the backend bridge and Vite HMR dev server separately:

```bash
# Terminal 1 — Termux backend bridge (port 8787)
npm run server:dev

# Terminal 2 — Vite frontend dev server (port 3000)
npm run dev
```

## Backend Endpoints (`server/`)

| Method & Path | Description |
|---|---|
| `GET /health` | Reports CLI availability (`agy`), working directory, hostname, platform, and active session count. |
| `GET /models` | Queries live `agy models` (cached 5m; `?refresh=1` to force refresh). |
| `POST /chat` | Runs `agy -p --output-format stream-json` and streams SSE (`event: status`, `step`, `thought`, `text`, `sources`, `error`, `done`). Persists `sessionId -> conversation_id` mappings in `~/.gemini/antigravity-web-bridge/sessions.json` for multi-turn continuity and supports aborting active turns. |
| `POST /exec` | Executes a shell command in Termux and returns `{ exitCode, stdout, stderr, cwd }`. |
| `GET /files?dir=...` | Lists directory entries for the composer's Termux workspace file browser. |
| `GET /file?path=...` | Reads a text file (up to 512 KB) to attach directly into a chat turn. |
| `GET /sessions` / `DELETE /sessions/:id` | Lists or resets stored frontend-to-Antigravity conversation mappings. |

## Configuration

Copy `.env.example` to `.env` to customize:

- `PORT` (default `8787`) & `HOST` (default `0.0.0.0`)
- `BRIDGE_TOKEN` (optional Bearer token for LAN / remote access)
- `DEFAULT_CWD` (defaults to `$HOME`)
- `AGY_CMD` (defaults to auto-detected `agy`)
- `AGY_DANGEROUSLY_SKIP_PERMISSIONS` (default `true` for headless tool execution)
