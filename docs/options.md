# Options reference

Cue Card takes **no command-line arguments**. Everything is set with the environment variables below, the room settings file (`room.json`) and the Setup page. This page lists every one.

How to set them: **Docker** – in `.env` next to `docker-compose.yml` (never commit it), or edit `docker-compose.yml`. **Windows program** – set before starting (`set NAME=value` in a command window, then `cuecard.exe`), or put them in `start.bat`. **From source** – `NAME=value npm start` in `app/`.

## Environment variables

| Name | Default | What it does |
|---|---|---|
| `HTTP_PORT` | 8080 | Web page / API port. |
| `HTTP_HOST` | 0.0.0.0 | Bind address. Leave as is so phones and tablets on the LAN can reach it. |
| `CONTROL_PIN` | none | Lets other devices control (not just watch) with this PIN, 4+ characters. |
| `OBS_URL` | from room.json (Docker: `ws://host.docker.internal:4455`) | OBS WebSocket address. |
| `OBS_PASSWORD` | none | OBS WebSocket password. |
| `DLZ_HOST` / `DLZ_PORT` | room.json / 80 | Mixer address. With none, the app starts and Setup says so. |
| `DLZ_DRY_RUN` | 1 | 1 = compute and log mixer writes, never send. Set 0 to let it write to the mixer. |
| `DLZ_PROFILE` | default | Mixer profile loaded at start (`profiles/<name>.json`). |
| `CAMERA_HOST` / `CAMERA_PORT` | room.json | Camera address. |
| `CAMERA_USER` / `CAMERA_PASSWORD` | none | Camera login. |
| `CAMERA_DRY_RUN` | 1 | 0 = allow real camera moves. |
| `WIRELESS_DRY_RUN` | 1 | 0 = allow writes to wireless mics. |
| `COMPANION_URL` | none | Bitfocus Companion address (optional). |
| `ROOM_CONFIG` | `room.json` | Room config file. (`/config/room.json` in Docker.) |
| `APP_NAME` | Cue Card | Product name in page titles. |
| `CUECARD_HOME` | folder of `cuecard.exe` | Windows program: where `public/`, `shows/`, `state/` live. |
| `CUECARD_OPEN` | on | Windows program: set `0` to stop it opening the browser at start. |
| `UPDATE_REPO` | project's GitHub repo | Where the optional update check looks. |
| `BUILD_COMMIT` | set by the build | Shown in About. Not for you to set. |

Dry runs stay on until you set the `*_DRY_RUN=0` variables.

## Docker commands

| Command | Does |
|---|---|
| `docker compose up -d --build` | Build and start. |
| `docker compose logs -f room-control` | Watch the log. |
| `docker compose down` | Stop and remove. |
| `docker compose --profile test up -d` | Also start the local test stream server (MediaMTX, port 1935). |

Updating and releases: see `deploy.md`. Show-day setup: see `kgo-setup.md`.

## Windows program files

`start.bat` (console window), `start-app-window.bat` (starts the server and opens the page as an app window), `close-room-screens.ps1` and `quiet-mode.ps1` (used by the app; Windows only).

## Page addresses

All on `http://<the app computer>:8080` (or your `HTTP_PORT`).

| Address | What it is |
|---|---|
| `/` | Operator page. Add `?operator=1` to open it even before the mixer address is set. |
| `/devices` | Setup: addresses, OBS setup, screens, backup, updates. Add `?tab=<name>` to open a tab. |
| `/mix`, `/console`, `/camera`, `/wireless` | Mix, console, camera and wireless pages. |
| `/help` | The manual. |
| `/countdown` | Viewer countdown (OBS Browser source). `/countdown-look` changes how it looks. |
| `/presenter` | Presenter monitor. Add `?layout=timer`, `side`, `corner` or `picture`. On the page: **L**, **1-4** or double-click switches layout. |

## npm scripts (running from source, in `app/`)

| Command | Does |
|---|---|
| `npm start` | Run the built app. |
| `npm run build` | Compile TypeScript. |
| `npm test` | Build, then run the tests. |
| `node sim/fake-obs.mjs`, `node sim/fake-dlz.mjs` | Pretend OBS (port 4455) and mixer for trying things without hardware. |
