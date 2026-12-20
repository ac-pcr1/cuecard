# Deploying with Docker

## First install (the computer that runs Cue Card)

1. Install [Docker Desktop](https://www.docker.com/products/docker-desktop/).
2. Get the code (`git clone` this repo) and, in the repo folder:

```bash
docker compose up -d --build
```

3. Open `http://localhost:8080`. Enter OBS, mixer and camera addresses on the **Devices** page. Inside Docker use `host.docker.internal` for services on the same computer (for example OBS: `ws://host.docker.internal:4455`).
4. Settings live in `config/room.json` and shows, presenters and state in Docker volumes, so they survive updates.

Optional `.env` next to `docker-compose.yml` (never commit it): `OBS_PASSWORD`, `CONTROL_PIN`, `CAMERA_DRY_RUN=0`, `CAMERA_USER`, `CAMERA_PASSWORD`, `APP_NAME`.

## Updating to a new version

```bash
git pull
docker compose up -d --build
```

Or, once a release image is published (see below), without building:

```bash
docker pull ghcr.io/ac-pcr1/dlz-room-control:v0.6.2
```

and set `image: ghcr.io/ac-pcr1/dlz-room-control:v0.6.2` in `docker-compose.yml` instead of `build: .`, then `docker compose up -d --force-recreate`.

`docker compose restart` does **not** pick up `.env` changes; use `up -d --force-recreate`.

Back up first if you like: Devices page, **Download settings backup**, and in the editor, Archive, **Download all my shows**.

## Making a release

1. Bump `version` in `app/package.json` (and `app/package-lock.json`), add a section to `CHANGELOG.md`.
2. Merge to `main`.
3. Tag and push the tag:

```bash
git tag v0.6.2
git push origin v0.6.2
```

The **Release** workflow checks the tag matches `package.json`, runs the tests, builds the image, pushes it to `ghcr.io/<owner>/dlz-room-control` (as the version and as `latest`), and creates a GitHub release with the changelog section as notes.

## Setting up a new Windows machine

`scripts\install-prereqs.ps1` installs OBS, Docker Desktop, NDI Tools and VLC with winget (skipping anything already there), and points you to the DistroAV installer. Add `-EnableWebSocket` (with OBS closed) to switch on OBS's WebSocket server on port 4455 with a generated password, which it prints once. It was not run on a real machine yet, so check each program opens afterwards.

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install-prereqs.ps1 -EnableWebSocket
```

Then open Cue Card, **Devices**, **OBS setup**, and press **Create missing** to add the scenes and the countdown source inside OBS.
