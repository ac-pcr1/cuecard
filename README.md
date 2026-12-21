<img src="app/public/logo-wordmark.svg" alt="Cue Card" height="48">

# Cue Card

Room control for an event space with a mixer (Mackie DLZ Creator, or a Yamaha DM3), OBS, PTZ cameras and wireless mic receivers. It puts the mixer, the video core and the outputs behind one operator page with a run of show, so a normal user presses **Next** and an engineer can still open the detail pages.

It runs on any computer on the mixer's network. No cloud, no accounts. The product name is a setting (`APP_NAME` or `app/public/brand.json`); the repo and package are `cuecard`.

**Status:** built and tested against simulators. Mixer, camera and wireless writes start in dry-run (they are logged, not sent). Streaming, NDI and SRT output have been run end to end against real OBS. The mixer, camera and wireless drivers have not been tested on real hardware yet; the Yamaha and the Sennheiser / Audio-Technica receivers are templates.

## What it connects to

| Device | How | What Cue Card does with it |
|---|---|---|
| Mixer: Mackie DLZ Creator / Creator XS | Socket.IO to the mixer's own hub, port 80 | Mirrors mixer state and meters; auto-mix, music ducking, mic check, loudness; presenter profiles; console page (faders, pads, FX, player, recorder, snapshots) |
| Mixer: Yamaha DM3 | RCP, port 49280 (dry-run, untested on a desk) | Faders, mutes, scenes through the same pages; DLZ-only features (pads, FX, player, recorder) are hidden |
| OBS Studio 28+ | obs-websocket v5, port 4455 | Scene changes (with Studio Mode preview first), program and next previews, start/stop of stream, virtual camera, recording, NDI and SRT outputs; a setup check that creates missing scenes and the countdown source. OBS does all encoding |
| PTZ cameras (one or several) | Bolin HTTP/JSON API, or VISCA over IP | Pan, tilt, zoom, focus, presets; a camera and preset can be set per show step |
| Wireless receivers | Shure command port 2202; Sennheiser SSC / G4 and Audio-Technica IP as templates that do not send yet | Battery, RF and audio level per channel, mute |
| Bitfocus Companion / Stream Deck | HTTP | Steps can press Companion buttons; a wizard builds importable Companion pages (show, mics, cameras, outputs) with hold-to-fire keys and live tally lights |
| Zoom / Teams | OBS Virtual Camera and the mixer's return mix | Presenter scene to the meeting, meeting window into OBS; mix-minus is set on the mixer and is not checked by the app |
| Room displays | Browser windows on other screens | Presenter monitor (timer, step, next step) and countdown page; Cue Card tracks which screens are open and can close them |
| Dante | Manual | Routes are recorded in `room.json` and shown on Setup; the app cannot change Dante routing |

Addresses are entered on the **Setup** page or in `room.json`. Swapping a simulator for the real device is an address change.

## How it works

```
 browser (operator, console, devices pages)        Companion / Stream Deck
        |  HTTP + server-sent events                        |  HTTP
        v                                                   v
 +------------------------ Cue Card (Node 22) ------------------------+
 |  server      pages, JSON API, access control (local / PIN / list)   |
 |  show        run of show, preflight checks, rehearsal, safe state   |
 |  engine      auto-mix, ducking, mic check, loudness (pure logic)    |
 |  drivers     dlz, obs, camera, wireless, companion                  |
 +-----+-----------+-------------+-------------+-----------------------+
       |           |             |             |
     mixer        OBS          camera      Shure receivers
```

- **Run of show.** A show is a list of steps. Each step names an OBS scene, a mix profile or presenter profiles, mixer cues, a camera preset, Companion presses and the outputs it needs. Pressing Next fires them in that order. Every step has a preflight light that goes red if a device is down, a scene or preset is missing, or a needed output is off.
- **Auto-mix.** The mixer's own AutoMix handles fast gain sharing. Cue Card ducks the music bed under voices, nudges each mic toward a speech target in 0.5 dB steps, drops preamp gain on repeated clipping, and backs off for 60 s on any channel an operator touches.
- **Write guard.** Every mixer write goes through an allow-list of keys. In dry-run the write is logged instead of sent.
- **Control.** The machine running the app always has control. Other devices are watch-only unless they unlock with the PIN (`CONTROL_PIN`) or their address is in `control.allowFrom`.
- **Safe.** Two taps on Safe within three seconds turn auto-mix off, mute the mics and cut OBS to a safe scene. Tapping SAFE ON afterwards resumes the current step.
- **Preview first.** By default Next puts the following scene in OBS preview (Studio Mode) and takes it to program with OBS's transition; a step can cut straight instead.
- **Recording a show.** Optional: each show and rehearsal is logged with times, what each step fired, outputs, and notes, and can be exported.
- **Outputs.** Stream, virtual camera, recording, NDI and SRT show live/off with Start and Stop. NDI and SRT are found by name in OBS's output list; if OBS has none, they stay manual.

Previews are OBS screenshots about once a second, not live video.

## Pages

| Page | Use |
|---|---|
| `/` | Operator: run of show, previews, mics, outputs, Next/Back/Safe |
| `/devices` (Setup) | Devices, mixer, cameras, wireless, OBS setup, Zoom / Teams routing, shows, recordings, backup and updates, Stream Deck wizard |
| `/console`, `/mix` | Mixer detail: strips, pads, FX, player, recorder, snapshots, auto-mix log |
| `/camera`, `/wireless` | Camera control and presets; receiver status |
| `/presenter` | Confidence monitor for a presenter's screen: time left, step, next step, clock |
| `/countdown`, `/countdown-look` | Holding-screen countdown for OBS and its look editor (sizes in pixels, favourite colours) |
| `/help` | Manual, install checklist and options |

Simple mode shows the operator page only. Advanced adds the detail pages. They are reached from the Menu button; Setup has its own button. The page can be installed as an app from the browser.

## Install

You need OBS with the WebSocket server on, and for the outputs the DistroAV plugin with NDI Tools. Cue Card itself runs as a Windows program (no Docker) or in Docker. The full list with links is on the `/help` page. `scripts/install-prereqs.ps1` installs most of the prerequisites on Windows (untested on a clean machine).

**Windows program:** download `cuecard-<version>-windows.zip` from the Releases page, unzip, double-click `start.bat` (or `start-app-window.bat` for its own window). It includes a local test stream server.

**Docker:**

```bash
git clone https://github.com/ac-pcr1/cuecard
cd cuecard
docker compose up -d --build
```

Open `http://localhost:8080`, enter the OBS, mixer and camera addresses on Setup. Inside Docker use `host.docker.internal` for services on the same computer, for example `ws://host.docker.internal:4455` for OBS. Settings live in `config/room.json`; shows, presenters and state are kept in volumes across updates. Details, updates and releases: [docs/deploy.md](docs/deploy.md). Every environment variable and Docker command is in [docs/options.md](docs/options.md).

From source (Node 22):

```bash
cd app
npm install
npm run build
DLZ_HOST=<mixer-ip> npm start
```

Main settings (environment or `.env`, never committed):

| Variable | Default | |
|---|---|---|
| `DLZ_HOST` | none | Mixer address |
| `DLZ_DRY_RUN` | 1 | `0` lets it write to the mixer |
| `CAMERA_DRY_RUN`, `WIRELESS_DRY_RUN` | 1 | `0` lets it move the camera / mute receivers |
| `OBS_URL`, `OBS_PASSWORD` | from `room.json` | OBS WebSocket |
| `CONTROL_PIN` | none | Enables control from other devices |
| `HTTP_PORT` | 8080 | |
| `ROOM_CONFIG` | `room.json` | Config file |
| `APP_NAME` | Cue Card | Name shown in page titles |

There is no login beyond the PIN. Keep the app and the mixer on an isolated network.

## Trying it without hardware

`sim/` has fake versions of the mixer (DLZ and DM3), OBS, camera and Shure receivers. Start them, point the addresses at them, and the whole app runs. See [sim/README.md](sim/README.md). The pages show an OBS SIM tag when connected to the simulator.

## Tests

```bash
cd app
npm test
```

Covers the meter decoder, write guard, auto-mix engine, run of show, access rules, config and the HTTP layer against a fake mixer.

## Repository layout

```
app/        the application (src/, public/ pages, profiles/, shows/, tests in test/)
sim/        simulators for mixer, OBS, camera and Shure
probe/      script that checks a real mixer's meters and key names
docs/       deployment, options, adding a driver, KGO setup, Bolin API notes
scripts/    Windows prerequisites installer
```

Further reference in `app/`: [README.md](app/README.md) (features and full HTTP API), [KEYS.md](app/KEYS.md) (mixer keys and which are confirmed), [CAMERA.md](app/CAMERA.md), [WIRELESS.md](app/WIRELESS.md). The mixer protocol notes come from the Bitfocus [companion-module-mackie-dlzcreator](https://github.com/bitfocus/companion-module-mackie-dlzcreator) and [DLZ-Creator-Modded](https://github.com/Oulsen/DLZ-Creator-Modded).

An optional MCP server (`app/optional/mcp`) lets Claude call the app's HTTP API; it goes through the same guard and dry-run as everything else.

## Not done yet

- Real-hardware testing of the mixer, camera and Shure drivers; protocol keys marked unconfirmed in KEYS.md.
- Yamaha DM3, Sennheiser and Audio-Technica drivers are templates; how to add a make is in [docs/adding-a-driver.md](docs/adding-a-driver.md).
- Mix-minus for Zoom / Teams is configured on the mixer and not verified by the app.
- Dante routing is recorded, not controlled.
- Previews are screenshots, not video.
