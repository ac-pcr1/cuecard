# KGO Event Presentation: setup checklist

Run against the simulators first, then swap in real addresses on the Devices page. Nothing below needs real hardware until you reach "Going live".

## 1. Start it
```
cd sim && npm install
node fake-dlz.mjs --talkers 2 --zoom      # fake mixer, port 8089
node fake-obs.mjs                         # fake OBS, port 4455
node fake-bolin-http.mjs                  # fake Bolin PTZ (Bolin HTTP API), port 8081
node fake-shure.mjs --port 2202 &         # two fake Shure receivers
node fake-shure.mjs --port 2203
cd ../app && npm install && npm run build
ROOM_CONFIG=room.kgo.json DLZ_DRY_RUN=0 CAMERA_DRY_RUN=0 WIRELESS_DRY_RUN=0 npm start   # these only write to the fakes
```
Open http://localhost:8080/. With no mixer address it opens on **Devices**; tap **Operator page** (or `/?operator=1`) to skip. Load the **KGO presentation** template from the run-of-show editor.

## 2. Simple and Advanced
- **Simple** (default): the operator page only, with Next, Back and Safe.
- **Advanced**: adds the Console and Devices links. Switch with the Mode button. It changes what is shown, never device state.

## 3. Going live (real hardware)
1. Devices page: enter the mixer IP, OBS address (`ws://host:4455`, password in `room.kgo.json`), Companion address. **Test**, then **Save addresses**, then restart the app. Keep `DLZ_DRY_RUN` at its default until the probe (`../probe`) has confirmed key names.
2. OBS scenes to create: `Holding`, `Presenter`, `Slides`, `Wide`, `Safe`.
3. Camera: enter the Bolin's IP on the Devices page (HTTP port 80 on the real camera; 8081 for the sim), put the camera password in `room.json` (`camera.password`) or `CAMERA_PASSWORD`, Save, restart, then try the `/camera` page in dry run before setting `CAMERA_DRY_RUN=0`. Save presets 1 = wide, 2 = host, 3 = presenter; the KGO steps recall them through each step's Camera preset setting (Edit on the operator page), right after the OBS scene. The `bolin-http` driver follows Bolin's published API (`docs/bolin-n2-api-notes.md`) but is unconfirmed on a real camera: the login hash is the first thing to check (a refusal shows as "login refused" in the log).
3c. Wireless: put each Shure receiver's IP in `wireless.receivers` (room.json, or the Devices page for existing entries), Test, Save, restart. Watch `/wireless` in dry run first; commands are unconfirmed on real SLX-D: see `app/WIRELESS.md`.
3b. Companion: buttons are optional; the KGO template presses none.
4. Outputs: Zoom/Teams = OBS virtual camera; stream = OBS stream; building screens (NDI) and in-house (SRT) stay manual until the SRT destination is known.

## 4. Dante routing (recorded, not controlled by the app)
The app has no way to change Dante routing (Dante has no open control API), so it records what you set. In Dante Controller: put each receiver channel's transmit flow on the routing grid, subscribe it on the device that feeds OBS or the mixer, and check clocking (one leader). Then list each route under `dante.routes` in room.json, e.g. `{ "from": "Receiver 1 ch 1 (Dana lav)", "to": "Dante-to-USB bridge ch 1", "note": "" }`; the Devices page shows them, so the next person can see how the room is wired. Restart to pick up changes.

Same VLAN as the mixer. Shure SLX-D receivers with Dante (exact part numbers to confirm). Fill in from Dante Controller:

| Shure receiver / channel | Dante name | Goes to |
|---|---|---|
| | | |

## 5. Still simulated or not built
Dante control, NDI/SRT lights, mix-minus. See `docs/superpowers/specs/2026-12-19-kgo-event-presentation-design.md`.

### To check later
- [ ] NDI and SRT lights on the operator page: find the OBS output names for the NDI plugin and the SRT/Multiple RTMP output, set `obsOutput` on those entries in `room.json` (see "Output lights"), and confirm they show LIVE/OFF against real OBS. Until then they show NOT MONITORED.
- [ ] Real Bolin camera: login hash case and settings-write format; true preset delete (Delete currently clears only the app's name and picture).

## Show-level outputs and auto-start

In the show editor, **Outputs for the whole show** (Zoom / Teams, streams) apply to every step. A step only needs its own boxes if it differs.

- **Off (default):** outputs are only checked. A step's light goes amber if a needed output is not live.
- **Start them automatically:** when a step begins, needed outputs that are not live are started. This runs after the scene and camera preset. It only starts, never stops, skips outputs already live and manual ones, and does nothing in Rehearse. It includes the public stream if ticked.

## Running in Docker

```bash
docker compose up -d --build
```

Open `http://<host>:8080`. Config lives in `./config/room.json` and the saved show, presenters and mode in `./data/`, so rebuilding the image never loses them. First start seeds them from the KGO defaults.

| Mode | When | How |
|---|---|---|
| Remote | Container on a server or any machine on the network | Set `OBS_URL` to the OBS machine's address (`ws://192.168.x.x:4455`) and the device addresses in `config/room.json`. In OBS, enable the WebSocket server for remote connections and set a password. |
| Local | Linux host that also runs OBS | Uncomment `network_mode: host`; `127.0.0.1` addresses then work. On Windows/Mac Docker Desktop, run the app directly with Node instead, or use `host.docker.internal`. |

Dry run stays on for mixer, camera and wireless until you set the `*_DRY_RUN=0` variables. Set `CONTROL_PIN` if the page is reachable beyond the room.

## Output lights (NDI, SRT)

Zoom / Teams (virtual camera) and the stream are read straight from OBS. NDI and SRT are found automatically when OBS has an output with that name or type in it (for example "NDI Main Output"); then they show LIVE/OFF and get Start/Stop. If OBS has none, they show **MANUAL** until you give the output its OBS name: add `"obsOutput": "<name>"` to that entry in `outputs` in `room.json`. The name is the one the plugin registers in OBS (check the plugin's docs or OBS's output list). The light then shows LIVE or OFF, polled every 3 seconds.

## Saving shows

Templates are never changed. **Save as…** in the editor asks for a name, refuses a template's name, and keeps a copy in `shows/saved/`. Saved shows appear under "My shows" in the editor's Load list.

## Countdown for viewers, and a timed close

- **Viewer countdown:** in OBS add a Browser source (1920x1080) pointing at `http://<this machine>:8080/countdown` (from OBS on the same PC under Docker: `http://localhost:8080/countdown`) and put it in the Holding and Thank-you scenes. It shows the current step's title, its time left ("Starting in 9:41", or "This broadcast ends in" on a closing step) and the step's **Message**. It needs no PIN: it only reads.
- **Pre-show:** make a step with the Holding scene, a length (for example 10 minutes) and a message. Open the streams first (auto-start does it when this step begins, if the show needs them) and viewers see the countdown.
- **Close:** make the last step the Thank-you scene with a length (for example 10 minutes), a message, and **Stop all outputs when time is up**. The operator page shows "Live outputs stop automatically in mm:ss" with a Cancel button. At zero it stops everything cleanly (Zoom camera, recording, then the public stream). Rehearsal never stops anything. NDI and SRT still need turning off in OBS.

**Changing how the countdown looks:** Pages menu, "Countdown look" (`/countdown-look`). Colours, title/timer/message sizes, alignment, font, show name on/off and a logo (PNG, JPG or SVG; big pictures are shrunk). Save updates OBS's browser source within a few seconds. Saved in `state/countdown-style.json`.

**Starting the show:** the first step is shown as ready, not running. Its clock, its scene and its auto-started outputs begin only when you press **START SHOW** (the Next button before the show starts). Loading, editing or saving a show never starts a clock.

**Starting a step's clock yourself:** tick "I start this step's clock myself" on a step. Pressing START SHOW (or Next) still runs the step (scene, outputs), but its time waits at the full length, and the viewer countdown shows no timer, until you press **Start clock** on the operator page. Use it for a pre-show holding step when the streams are up before you want the countdown to begin.

**Editing the run of show:** each step is a compact card (title, scene, length). Drag the handle on the left (mouse or touch) to reorder; tap Edit to open a step. The audio mix profile is chosen once for the whole show (a drop-down of the profiles on disk) and loads when the show starts. "I start the clock myself" is offered on the first step and "Stop all outputs when time is up" on the last.

## Camera: send commands to the real camera (driver on/off)
The camera starts in **dry run** (commands are logged, never sent). Put this in a file named `.env` next to `docker-compose.yml` (never commit it):

```
CAMERA_DRY_RUN=0
CAMERA_USER=admin
CAMERA_PASSWORD=your-camera-password
```

Then apply it. `docker compose restart` does **not** re-read `.env`; use:

```
docker compose up -d --force-recreate
```

Back to dry run: set `CAMERA_DRY_RUN=1` (or delete the line) and run the same command. The camera page shows a yellow "DRY RUN" tag while it is on. Set the camera's address on the Devices page (HTTP port 80 on the Bolin) and Save first.

## Trying the Stream output without an account

Run a throwaway streaming server on the same computer (Docker), point OBS at it, and watch the result in VLC. Nothing leaves the machine.

```bash
docker run --rm -it -p 1935:1935 -p 8554:8554 bluenviron/mediamtx
```

In OBS: **Settings, Stream**, Service **Custom**, Server `rtmp://localhost:1935/live`, Stream key `test`. Then press **Start** on the Stream card (it should go STARTING, then LIVE). To watch it, open VLC, **Media, Open Network Stream**, and enter `rtmp://localhost:1935/live/test` (or `rtsp://localhost:8554/live/test`). Press Ctrl+C in the Docker window to stop the server.
