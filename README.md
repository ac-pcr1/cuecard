<img src="app/public/logo-wordmark.svg" alt="Cue Card" height="48">

# Cue Card

Room control for an event space with a Mackie DLZ Creator mixer, OBS, a PTZ camera and Shure wireless receivers. It puts the mixer, the video core and the outputs behind one operator page with a run of show, so a normal user presses **Next** and an engineer can still open the detail pages.

It runs on any computer on the mixer's network. No cloud, no accounts. The product name is a setting (`APP_NAME` or `app/public/brand.json`); the repo and package are `cuecard`.

**Status:** built and tested against simulators. Mixer, camera and wireless writes start in dry-run (they are logged, not sent). Streaming, NDI and SRT output have been run end to end against real OBS. The mixer, camera and Shure drivers have not been tested on real hardware yet.

## What it connects to

| Device | How | What Cue Card does with it |
|---|---|---|
| Mackie DLZ Creator | Socket.IO to the mixer's own hub, port 80 | Mirrors mixer state and meters; auto-mix, music ducking, mic check, loudness; presenter profiles; console page (faders, pads, FX, player, recorder, snapshots) |
| OBS Studio 28+ | obs-websocket v5, port 4455 | Scene changes, program and next previews, start/stop of stream, virtual camera and recording, NDI and SRT outputs; OBS does all encoding |
| Bolin PTZ camera | HTTP/JSON API (VISCA over IP also available) | Pan, tilt, zoom, focus, presets; presets recalled per show step |
| Shure SLX-D receivers | ASCII commands over TCP, port 2202 | Battery, RF and audio level per channel, mute |
| Bitfocus Companion | HTTP | Steps can press Companion buttons; Companion can call Cue Card's HTTP API |
| Zoom / Teams | OBS Virtual Camera and the mixer's return mix | Presenter scene to the meeting, meeting window into OBS; mix-minus is set on the mixer and is not checked by the app |
| Dante | Manual | Routes are recorded in `room.json` and shown on Devices; the app cannot change Dante routing |

Addresses are entered on the **Devices** page or in `room.json`. Swapping a simulator for the real device is an address change.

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
- **Safe.** Two taps on Safe turns auto-mix off, mutes the mics and cuts OBS to a safe scene.
- **Outputs.** Stream, virtual camera, recording, NDI and SRT show live/off with Start and Stop. NDI and SRT are found by name in OBS's output list; if OBS has none, they stay manual.

Previews are OBS screenshots about once a second, not live video.

## Pages

| Page | Use |
|---|---|
| `/` | Operator: run of show, previews, mics, outputs, Next/Back/Safe |
| `/devices` | Addresses and tests, OBS setup checks, Zoom / Teams routing, backup and restore |
| `/console`, `/mix` | Mixer detail: strips, pads, FX, player, recorder, snapshots, auto-mix log |
| `/camera`, `/wireless` | Camera control and presets; receiver status |
| `/countdown`, `/countdown-look` | Holding-screen countdown for OBS and its look editor |
| `/help` | Manual and install checklist |

Simple mode shows the operator page only. Advanced adds the detail pages.

## Install

You need Docker Desktop (or Node 22), OBS with the WebSocket server on, and for the outputs the DistroAV plugin with NDI Tools. The full list with links is on the `/help` page. `scripts/install-prereqs.ps1` installs most of it on Windows (untested on a clean machine).

```bash
git clone https://github.com/ac-pcr1/cuecard
cd cuecard
docker compose up -d --build
```

Open `http://localhost:8080`, enter the OBS, mixer and camera addresses on Devices. Inside Docker use `host.docker.internal` for services on the same computer, for example `ws://host.docker.internal:4455` for OBS. Settings live in `config/room.json`; shows, presenters and state are kept in volumes across updates. Details, updates and releases: [docs/deploy.md](docs/deploy.md).

Without Docker:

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

`sim/` has fake versions of the mixer, OBS, camera and Shure receivers. Start them, point the addresses at them, and the whole app runs. See [sim/README.md](sim/README.md). The pages show an OBS SIM tag when connected to the simulator.

## Moving to another Windows account

The room setup (room.json, launcher, camera password, saved shows, OBS scenes) lives outside git. To move it to another account on the same PC: run `scripts\cuecard-portable.ps1 -Action Export` as the old user, then `-Action Import -Bundle <zip>` as the new one, then `-Action Verify`. The camera password is encrypted per Windows user (DPAPI), so Import re-enters it (or re-encrypts it, if you exported with `-IncludeSecrets`). Secret-free examples are in `config-example\`. Full steps and the checklist of things no script moves: [docs/portable-setup.md](docs/portable-setup.md).

Step by step for Windows: [docs/windows-setup.md](docs/windows-setup.md). Before trusting it in a room: [docs/real-gear-checklist.md](docs/real-gear-checklist.md).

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
docs/       deployment, KGO setup, Bolin API notes
scripts/    Windows prerequisites installer
```

Further reference in `app/`: [README.md](app/README.md) (features and full HTTP API), [KEYS.md](app/KEYS.md) (mixer keys and which are confirmed), [CAMERA.md](app/CAMERA.md), [WIRELESS.md](app/WIRELESS.md). The mixer protocol notes come from the Bitfocus [companion-module-mackie-dlzcreator](https://github.com/bitfocus/companion-module-mackie-dlzcreator) and [DLZ-Creator-Modded](https://github.com/Oulsen/DLZ-Creator-Modded).

An optional MCP server (`app/optional/mcp`) lets Claude call the app's HTTP API; it goes through the same guard and dry-run as everything else.

## Not done yet

- Real-hardware testing of the mixer, camera and Shure drivers; protocol keys marked unconfirmed in KEYS.md.
- Mix-minus for Zoom / Teams is configured on the mixer and not verified by the app.
- Dante routing is recorded, not controlled.
- Previews are screenshots, not video.
