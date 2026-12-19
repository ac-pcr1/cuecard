> **Update:** the Bolin N2 is controlled over its HTTP/JSON API (`driver: "bolin-http"`, port 80, username/password), see `docs/bolin-n2-api-notes.md`. The VISCA driver below stays available as `visca-ip`.

# Camera control

The app talks to a camera through the `CameraDriver` interface (`src/camera/camera.ts`). The only driver today is `visca-ip` (`src/camera/visca.ts`): raw VISCA frames over a TCP socket, camera address 1. Bolin PTZs normally listen for this on TCP 5678. **Everything below is unconfirmed on a real Bolin until tried on hardware**; the camera starts in dry run (`camera.dryRun` / `CAMERA_DRY_RUN`, default on), so nothing is sent until you turn it off.

| What | Bytes (hex) | Status |
|---|---|---|
| Pan/tilt drive (VV pan speed 1-24, WW tilt speed 1-20, p 01 left/02 right/03 stop, q 01 up/02 down/03 stop) | `81 01 06 01 VV WW p q FF` | unconfirmed |
| Zoom (2p tele, 3p wide, p speed 0-7; 00 stop) | `81 01 04 07 2p FF` | unconfirmed |
| Focus far / near / stop | `81 01 04 08 02 / 03 / 00 FF` | unconfirmed |
| Auto focus on / off | `81 01 04 38 02 / 03 FF` | unconfirmed |
| Home | `81 01 06 04 FF` | unconfirmed |
| Preset recall (pp = preset number - 1) | `81 01 04 3F 02 pp FF` | unconfirmed |
| Preset save | `81 01 04 3F 01 pp FF` | unconfirmed |

Safety built in: movement stops by itself 1.5 s after the last move or zoom command (the camera page repeats the command every 0.5 s while a button is held); presets must be whole numbers from 1 to `camera.presets` (default 16); saving a preset needs an explicit confirm.

## Settings (room.json `camera`, or the Devices page)
`driver` (`visca-ip`), `host`, `port` (5678), `presets` (16), `dryRun` (true), plus `obsSource` and `label`. Env: `CAMERA_HOST`, `CAMERA_PORT`, `CAMERA_DRY_RUN=0`.

## Using it
- Page: `/camera` (Advanced mode).
- Run of show: each step has a **Camera preset** picker in the editor. It fires right after the step's OBS scene, so the shot and the framing change together. Preflight is red if the camera is down or the preset doesn't exist. Cue lines `cam preset 3` and `cam home` also work, for anything more custom.
- API: see the header of `src/server/http.ts`.

## Adding another camera make or model
1. Implement `CameraDriver` in a new file under `src/camera/` (the app never needs to know its commands).
2. Add its name to `createDriver` in `src/camera/camera.ts`.
3. Write a simulator in `sim/` and tests against it (copy `test/fake-bolin.ts` and the driver tests in `test/camera.test.ts`).
4. Set `camera.driver` in room.json.
