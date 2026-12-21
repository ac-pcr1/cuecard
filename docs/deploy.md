# Deploying with Docker

## First install (the computer that runs Cue Card)

1. Install [Docker Desktop](https://www.docker.com/products/docker-desktop/).
2. Get the code (`git clone` this repo) and, in the repo folder:

```bash
docker compose up -d --build
```

3. Open `http://localhost:8080`. Enter OBS, mixer and camera addresses on the **Setup** page. Inside Docker use `host.docker.internal` for services on the same computer (for example OBS: `ws://host.docker.internal:4455`).
4. Settings live in `config/room.json` and shows, presenters and state in Docker volumes, so they survive updates.

Optional `.env` next to `docker-compose.yml` (never commit it): `OBS_PASSWORD`, `CONTROL_PIN`, `CAMERA_DRY_RUN=0`, `CAMERA_USER`, `CAMERA_PASSWORD`, `APP_NAME`.

## Updating to a new version

```bash
git pull
docker compose up -d --build
```

Or, once a release image is published (see below), without building:

```bash
docker pull ghcr.io/ac-pcr1/cuecard:v0.8.2
```

and set `image: ghcr.io/ac-pcr1/cuecard:v0.8.2` in `docker-compose.yml` instead of `build: .`, then `docker compose up -d --force-recreate`.

`docker compose restart` does **not** pick up `.env` changes; use `up -d --force-recreate`.

Back up first if you like: Setup page, **Download settings backup**, and in the editor, Archive, **Download all my shows**.

## Making a release

1. Bump `version` in `app/package.json` (and `app/package-lock.json`), add a section to `CHANGELOG.md`.
2. Merge to `main`.
3. Tag and push the tag:

```bash
git tag v0.8.2
git push origin v0.8.2
```

The **Release** workflow checks the tag matches `package.json`, runs the tests, builds the image, pushes it to `ghcr.io/<owner>/cuecard` (as the version and as `latest`), and creates a GitHub release with the changelog section as notes.

## Windows program (no Docker)

Each release has `cuecard-<version>-windows.zip`: unzip it anywhere, double-click `start.bat`, open http://localhost:8080. It opens the page in your browser by itself; `start-app-window.bat` starts it and opens it in its own window instead (close the minimised "Cue Card server" window to stop), and in Edge or Chrome the menu has **Install Cue Card** to make it a taskbar app. Shows, settings and state are saved in the folders next to `cuecard.exe`. To update, unzip the newer version over the old one but keep `room.json`, `shows`, `presenters` and `state`. It is built by the Release workflow with `app/scripts/build-exe.mjs` (Node single-executable). Windows may show a SmartScreen warning because the program is not code-signed: More info, Run anyway.

## Setting up a new Windows machine

`scripts\install-prereqs.ps1` installs OBS, Docker Desktop, NDI Tools and VLC with winget (skipping anything already there), and points you to the DistroAV installer. Add `-EnableWebSocket` (with OBS closed) to switch on OBS's WebSocket server on port 4455 with a generated password, which it prints once. It was not run on a real machine yet, so check each program opens afterwards.

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install-prereqs.ps1 -EnableWebSocket
```

Then open Cue Card, **Setup**, **OBS setup**, and press **Create missing** to add the scenes and the countdown source inside OBS.

### Trying the Stream output without an account (Windows program)

The Windows zip already includes it: double-click `test-stream\start-test-stream.bat`. Otherwise download MediaMTX (`mediamtx_*_windows_amd64.zip`) from https://github.com/bluenviron/mediamtx/releases, unzip, run `mediamtx.exe` and leave it open. In Cue Card, Setup > OBS setup > Stream destination shows "Local test server: running"; press **Use local test server**. Watch with VLC at `rtmp://localhost:1935/live/test`. With Docker: `docker compose --profile test up -d`.

## Public demo

`Dockerfile.demo` builds one image with Cue Card and the simulators (mixer, OBS, Bolin camera, two Shure receivers) running together, for a hosted demo anyone can open. It never touches real equipment.

```bash
docker build -f Dockerfile.demo -t cuecard-demo .
docker run --rm -p 8080:8080 cuecard-demo
```

- It listens on `$PORT` if the host sets one, otherwise 8080.
- `DEMO=1` lets every visitor control the page. Settings that point the app at other machines (device addresses and tests, backup restore, OBS stream key, show import, screen and update actions) answer "Not available in the demo".
- All visitors share one room, so one person's Next is everyone's Next. State resets when the container restarts.
- To use a host that builds the file named `Dockerfile`, point it at `Dockerfile.demo` if it allows that, or deploy from a branch where `Dockerfile.demo` has replaced `Dockerfile`.
