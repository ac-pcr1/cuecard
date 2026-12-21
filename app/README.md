<img src="public/logo-wordmark.svg" alt="Cue Card" height="48">

# Cue Card (DLZ room control)

The product name is set in one place: `APP_NAME` (env) or `app/public/brand.json`. Change it there and restart; page titles and the log pick it up from `/brand.js`. Folder and package names (`cuecard`) are internal and do not need to change.

Room control for the lunchroom / event space: auto-mix for the Mackie DLZ Creator, OBS outputs and previews, a run of show, and an operator page on the LAN. Runs on any box on the mixer's network. No AI, no cloud, no accounts. A Claude layer is available as a separate, optional module (`optional/mcp`).

**Status: rough-in, tested against a fake mixer and a fake OBS only.** It has not touched a real DLZ yet. Mixer writes start in dry-run mode: it connects, reads state and meters, and logs the writes it *would* make without sending them. There is no demo mode: for home testing, run the separate simulator in `../sim` and point the app at it by address.

## Operator page (`/`)

Landscape tablet layout:
- **Status strip**: Mixer, OBS, Camera, Zoom/Teams lights; MIXER DRY RUN and REHEARSAL tags; CONTROL or WATCH ONLY; who's talking; time of day.
- **Run of show** (left): steps with a preflight light each; current step highlighted, next one dashed. Tap a step to jump to it (asks first). **Edit** opens the editor: title, notes, OBS scene, mix profile, length, Companion presses, outputs the step needs; add, delete, reorder; start from a template (one presenter, two presenters, presenter plus Zoom guest). **Rehearse** walks the steps with nothing going out (no scene changes, profiles, Companion presses, output starts or the safe state).
- **Middle**: Program preview and the next step's scene preview (OBS screenshots, about once a second), current step notes, what the last step fired, time in step and presenter countdown, the next step's preflight checks, and the four outputs with live/off lights and Start/Stop.
- **Mics** (right): meters, current talker, per-mic mute, auto-mix on/off. **/mix** keeps the engineer page with faders, holds and the auto-mix log.
- **Bottom**: wide **Next** bar (asks first if the next step's check is red), Back, and **Safe** (tap twice within 3 s): auto-mix off, mute the mics, OBS to the `Safe` scene, optional Companion presses; set in `room.json`.

## Devices page (`/devices`) and modes

- **Devices** lists everything the room talks to (mixer, OBS, Companion, and placeholders for the camera, Shure wireless and Dante) with state, address, SIMULATED / DRY RUN tags and last error. Mixer, OBS and Companion addresses are editable there: **Test** does a one-off TCP connect, **Save addresses** writes `room.json` and applies on restart. With no mixer address set, `/` opens on Devices (`/?operator=1` skips it). `DLZ_HOST` is optional now; `dlz.host` / `dlz.port` in `room.json` work too.
- **Simple / Advanced** (Mode button): Simple shows the operator page only; Advanced adds the Console and Devices links. `/console` redirects to `/` in Simple. The choice is kept in `state/mode.json` and never changes device state.
- **Dante** shows as a manual row: the app can't change Dante routing, so the routes you set in Dante Controller are recorded under `dante.routes` in `room.json` and listed on the Devices page.
- **KGO**: `ROOM_CONFIG=room.kgo.json` and the `kgo-presentation` show template; see `../docs/kgo-setup.md`.

## Camera (`/camera`, Advanced mode)

Pan/tilt/zoom (hold a button to move), focus, auto focus, home, and a preset grid with a confirmed Save. Starts in dry run: `CAMERA_DRY_RUN=0` to send. Each run-of-show step has a Camera preset picker (Edit): the preset is recalled right after the step's OBS scene, and preflight is red if the camera is down or the preset doesn't exist. The cues `cam preset N` and `cam home` still work. Movement stops by itself if the page goes quiet. Driver, commands and how to add another make: [CAMERA.md](CAMERA.md).

## Wireless (`/wireless`, Advanced mode)

Per-receiver, per-channel battery, RF level, audio level and a Mute button, for Shure receivers configured under `wireless` in room.json. Reading is live; Mute starts in dry run (`WIRELESS_DRY_RUN=0` to send). A Wireless pill on the operator page turns amber at 2 battery bars and red at 1 or when a receiver is unreachable. Details and the command strings (unconfirmed on real hardware): [WIRELESS.md](WIRELESS.md).

## Console page (`/console`): advanced DLZ control

Open it from **Console ▶** in the status strip. Same control rule as the operator page: watch-only devices see it but can't change anything, and dry run still holds (the MIXER DRY RUN tag shows, and changes are logged, not sent).

- **Channel strips**: Mic 1-4, Player 1-3, Samples, Phones 1-4, FX 1-2, Main. Fader, meter, mute, solo, pan; on mics also gain, 48 V (asks first) and EQ / COMP / GATE / DS (lit = in circuit, tap to bypass).
- **Faders layer**: switch the faders to Phones 1-4 sends or FX 1-2 sends (sends on faders).
- **Sample pads**: banks 1-8, six pads with names and colours, lit while playing. A pad press goes on touch-down and the release on lift, so FX pads (FX hits) last while held and sample pads play out. Stop all pads, Censor, Ducking, Fade.
- **FX**: Reverb, Delay, Telephone, Voice on/off, voice mode (pitch, disguise, robot), FX return bypass with its type.
- **Player**: track, state, position, previous / play / pause / stop / next.
- **Recorder**: time, state, file; Rec, Pause, Stop (asks first).
- **Snapshots**: current one, list from the mixer, load (asks first).

Which key and command names are confirmed and which are guessed: [KEYS.md](KEYS.md).

Who can control: the machine running the app always can. Other devices watch only, unless `control.remote` is on and they unlock with the PIN, or their address is in `control.allowFrom` (put the Companion box here so its HTTP buttons work).

## Show features

All six follow the same rules as everything else: only a device with control can use them, and in dry run their mixer changes are logged, not sent.

- **Presenter profiles**: on the Console page, under Presenters, pick a mic, type a name and tap Save this mic. It keeps that mic's gain, pan, EQ / comp / gate / de-ess on-off, comp threshold, ratio and makeup, and gate threshold, in `presenters/<name>.json`. Tap a name to load it onto the picked mic. A run-of-show step can load presenters too (below).
- **Run-of-show cues**: in Edit, each step has a presenter picker per mic and a Mixer cues box, one cue per line. They fire with the step, after the OBS scene and before Companion presses. Preflight turns the step red for a presenter that isn't saved or a cue that won't parse, and the step list shows the presenter names and the cue count.

  | Cue | Does |
  |---|---|
  | `pad 2 3` | sample pad 3 in bank 2 (picks the bank, presses, releases) |
  | `stop pads` | stops every playing pad |
  | `snapshot Lunch talk` | recalls a mixer snapshot |
  | `mute mic2`, `unmute player1` | mic1-4, player1-3, samples, main |
  | `fx reverb on`, `fx voice off` | reverb, delay, phone, voice |
  | `player play` | play, pause, stop, next, prev |
  | `rec start` | start, pause, stop |
  | `set i.0.comp.thresh -18` | any key the write guard allows (KEYS.md) |

- **Music ducking**: Duck music, under Auto-mix in the Mics panel (right side). The music channels (`beds` in the mix profile, Player 1 by default) dip by `duck.depthDb` while any unmuted mic or the Zoom return is talking, and come back after `duck.holdSec`. Works with auto-mix off. Auto-mix on also ducks, as before.
- **Mic check**: the small Mic check… link in the Mics panel header opens a list of the profile's mics. Have the person talk, tap Listen, and after 6 s the mic gets a verdict: OK, Low, Hot, Clipping, Dead or Muted, read from the mic's pre-fader meter. An OK mic moves on to the next; a problem mic stays so you can fix it and listen again. For Low, Hot or Clipping it offers Set gain with a suggested preamp gain (aiming at -20 dBFS speech); nothing changes until you tap it.
- **Stream loudness**: the Loudness pill in the status strip shows short-term loudness of the program feed, and turns amber with LOUD or QUIET once it has been more than `loudness.toleranceLu` off `loudness.targetLufs` for `loudness.warnAfterSec` seconds. Tap it to reset the integrated value. It is approximate: it's worked out from the mixer's master meter plus the master fader, without the K-weighting a real LUFS meter uses, and we don't yet know what kind of meter the DLZ sends. Use `loudness.offsetDb` to line it up with a real meter (OBS or the stream's own). It's a drift warning, not a compliance meter.
- **Zoom/Teams leveling**: Level Zoom/Teams, next to Duck music. While the far end is talking, the app rides that channel's fader 0.5 dB at a time toward a steady level (`farEnd` in the mix profile: channel `p.1`, target -22 dBFS, at most ±10 dB from `baseDb`). It holds still while they're silent, and backs off for a minute if you move that fader. Which channel the Zoom/Teams audio comes back on depends on how the PC is wired to the DLZ; set `farEnd.ch` to match.

## Auto-mix: what it does

- **Mixer layer** (`src/dlz/`): Socket.IO client to the mixer's own hub on port 80, full state mirror (INIT snapshot plus live changes), meter decoder, and a write guard that every write goes through: allow-list of keys (faders, mutes, mic preamp gain, AutoMix only), clamps (faders ≤ +6 dB), per-key rate limit with coalescing. Dangerous commands (format, factory reset, firmware, deletes) can't be sent at all.
- **Auto-mix loop** (`src/engine/`): pure, deterministic logic.
  - Leaves fast mic gain-sharing to the mixer's own AutoMix (turns it on and assigns mics from the profile).
  - Ducks the music bed under voice (attack/release/hold).
  - Balances voices: nudges each mic's fader 0.5 dB at a time, at most every 2 s, toward a long-term speech target, within ±6 dB.
  - Clip guard: drops a mic's preamp gain 3 dB if it keeps hitting −1 dBFS, then waits.
  - Optional master loudness trim (off by default).
  - Backs off for 60 s on any channel an operator touches; stops moving if meters stop arriving.
- **Show profiles** (`profiles/*.json`): who's on which mic, bed channel and level, duck depth, targets.
- **Web page and API** (`src/server/`, `public/`): live meters, Auto on/off, profile picker, hands-off holds, a log of every change. The HTTP API is what Companion / Stream Deck buttons call.

## What you need installed

The full checklist with steps is in the app's **Help** page (`/help`, topic "What you need installed"). In short:

- **This app**: [Docker Desktop](https://www.docker.com/products/docker-desktop/) (`docker compose up -d --build`), or Node 22.
- **[OBS Studio](https://obsproject.com/download) 28+** with the WebSocket server on (port 4455). Required for pictures, scenes and every output.
- **[DistroAV](https://github.com/DistroAV/DistroAV/releases)** plugin plus the NDI runtime from [NDI Tools](https://ndi.video/tools/), for the NDI output (use the installer, with OBS closed).
- An **SRT output** in OBS ([Multiple RTMP Outputs plugin](https://github.com/sorayuki/obs-multi-rtmp/releases) or a custom output) with "SRT" in its name, for the SRT output.
- A **stream service and key** in OBS (Settings, Stream). To try it without an account, run [MediaMTX](https://github.com/bluenviron/mediamtx): `docker run --rm -it -p 1935:1935 -p 8554:8554 bluenviron/mediamtx`, set OBS to Custom, `rtmp://localhost:1935/live`, key `test`, and watch `rtmp://localhost:1935/live/test` in [VLC](https://www.videolan.org/vlc/).
- **Zoom / Teams**: choose "OBS Virtual Camera" as the camera.
- The mixer, camera and Shure receivers reachable on the network (addresses on the Devices page).

NDI and SRT are watched automatically when OBS has an output with NDI or SRT in its name; otherwise they stay MANUAL.

## Run

```bash
npm install
npm run build

# Home, against the simulator: see ../sim/README.md (Windows: double-click sim\start-home.cmd)

# Against the real mixer, read-only (default)
DLZ_HOST=<mixer-ip> npm start

# Live, only after the probe has confirmed meters and key names
DLZ_HOST=<mixer-ip> DLZ_DRY_RUN=0 npm start

npm test   # meters, guard, engine, run of show, access, end-to-end against a fake mixer
```

| Env | Default | |
|---|---|---|
| `DLZ_HOST` | (required) | Mixer IP, Settings → Network |
| `DLZ_PORT` | 80 | |
| `DLZ_DRY_RUN` | 1 | `0` sends writes to the mixer |
| `DLZ_PROFILE` | default | Loaded once the mixer syncs |
| `HTTP_PORT` | 8080 | Web page and API |
| `HTTP_HOST` | 0.0.0.0 | All interfaces so LAN devices can watch; set the control-VLAN address to narrow it |
| `ROOM_CONFIG` | room.json | OBS, Companion, outputs, safe, control |
| `OBS_URL`, `OBS_PASSWORD` | from room.json | obs-websocket 5 (OBS → Tools → WebSocket Server Settings) |
| `COMPANION_URL` | from room.json | e.g. http://192.168.10.20:8000; empty means presses are skipped and logged |
| `CONTROL_PIN` | none | Turns on control from other devices with this PIN |

## room.json

- `obs`: address and password of OBS's websocket server.
- `companion`: Companion's HTTP address. Steps press buttons by page/row/column (Companion 3 and later: `POST /api/location/<page>/<row>/<col>/press`).
- `camera.obsSource`: the OBS source whose on-air state drives the Camera light.
- `outputs`: `virtualcam` (Zoom/Teams), `stream` (OBS main stream output), `record`, or `manual` (shown with a note, not controlled). OBS does all encoding.
- `safe`: the safe state (older configs may call it `panic`; still read).
- `loudness`: `targetLufs` (-16), `toleranceLu` (2), `offsetDb` (0), `warnAfterSec` (10).
- `control`: `remote`, `pin`, `allowFrom`.

## What's stubbed in this rough-in

- **NDI** and **SRT** are `manual` outputs: shown with a note, no light or Start/Stop yet. NDI out is a DistroAV setting that's on whenever OBS runs; the SRT push goes through the Multiple RTMP Outputs plugin, which has no websocket control I can rely on, and the destination isn't known yet. If the public stream moves to that plugin instead, the SRT push can take OBS's main stream output and get a real light.
- **Camera** light says whether the `Camera` source is on program in OBS; the camera's own link state and presets are on `/camera` (see CAMERA.md; unconfirmed on a real Bolin).
- **Zoom/Teams** light is OBS's Virtual Camera. Whether the meeting is actually joined, and the mix-minus, aren't checked.
- **Previews** are OBS screenshots about once a second, not live video.
- Mix-minus, NDI audio to OBS and Stream Deck page layouts are not built.

## HTTP API (for Companion's Generic HTTP module)

GETs are open to the LAN. Every POST needs control (this machine, `control.allowFrom`, or a PIN-unlocked device).

| Method | Path | |
|---|---|---|
| GET | `/api/status` | Mixer, faders, engine state, recent changes |
| GET | `/api/room` | Everything the operator page shows |
| GET | `/api/events` | Server-sent events: meters (~10 Hz), previews and room state (~1 Hz), changes |
| POST | `/api/show/next`, `/api/show/back`, `/api/show/goto/<n>` | Run of show (`n` from 0) |
| POST | `/api/show/rehearsal/on`, `/off` | Rehearsal |
| POST | `/api/safe` | Safe state |
| POST | `/api/output/<id>/start`, `/stop` | e.g. `zoom`, `public` |
| POST | `/api/mute/i.0/on`, `/off` | Mic mute |
| POST | `/api/auto/on`, `/api/auto/off` | Auto-mix loop on/off |
| POST | `/api/profile/<name>` | Load `profiles/<name>.json` |
| POST | `/api/release/<ch>` | End a hands-off hold, e.g. `i.1` |
| POST | `/api/set` | `{"key":"i.1.mix","value":-3}` through the guard; counts as an operator move |
| POST | `/api/snapshot/<name>` | Recall a mixer snapshot |
| GET | `/api/console` | Everything the console page shows |
| POST | `/api/cmd` | `{"cmd":"PADPRSD","args":{"idx":0,"val":1}}`, `{"cmd":"MEDIA_PLAY"}` and the other commands in KEYS.md |
| POST | `/api/assist/duck/on`, `/off`, `/api/assist/zoom/on`, `/off` | Music ducking, Zoom/Teams leveling |
| POST | `/api/loudness/reset` | Reset the integrated loudness |
| POST | `/api/miccheck/start`, `/listen`, `/next`, `/goto/<n>`, `/stop`, `/apply/<ch>` | Mic check; apply sets the suggested gain |
| POST | `/api/presenters/save`, `/api/presenters/load` | `{"name":"Dana","ch":"i.0"}` |
| POST | `/api/unlock` `{"pin":"..."}`, `/api/lock` | PIN control on another device |

**Scoped tokens.** For a tool that should do less than a person at the console, run `npm run token -- claude read,show.step`. It prints a random token once and a `{ "name", "sha256", "scope" }` entry to add to `control.tokens` in room.json, which then holds only the hash. Give the tool the token and have it send `Authorization: Bearer <token>`. A request with a token is held to its scopes from any address (even this machine) and can never do more: `read` is the GETs. `show.step` is `POST /api/show/next`, `/back` and `/goto/<n>`. `mixer.trim` mutes or unmutes a mic (`/api/mute/i.0..3/on|off`) and sets a mic fader (`/api/set`, key `i.0.mix`..`i.3.mix` only, -60 to +6 dB, still through the write guard). `show.edit` saves, saves-as or imports a show and turns rehearsal on; a show saved this way may not carry cues, Companion presses, auto-start or auto-stop, since those make a show fire the mixer, Companion or outputs by itself. Everything else (SAFE, outputs, devices, camera, OBS setup, backups, turning rehearsal off) can never be granted to a token and is refused with 403, an unknown token with 401, and each use is logged. `GET /api/whoami` reports the token's name and scopes, never the token.

No login beyond the PIN: keep the app and the mixer on an isolated VLAN.

## Optional Claude layer

`optional/mcp` is a separate package: an MCP server that is deliberately narrow. Claude can **read** the room (`get_show`, `get_mixer_status`) and **step the show** (`show_next`, `show_back`, `goto_step`, which refuses if the step's title is not what Claude expected). It cannot touch faders, mutes, SAFE, cameras or outputs. It only calls the app's HTTP API, so access rules, preflight and dry-run apply as they do to a button. Run it on the app box, or add its box to `control.allowFrom`. Delete the folder and nothing else changes.

```bash
cd optional/mcp && npm install && npm run build
CUECARD_URL=http://<app-box>:8080 CUECARD_TOKEN=<token> node dist/index.js   # stdio MCP server for Claude Desktop / Claude Code
```

With `CUECARD_TOKEN` set (a `control.tokens` entry), the server offers only the tools that token's scopes allow: `read` gives `get_show`, `get_mixer_status` and `get_show_definition`, `show.step` adds `show_next`, `show_back` and `goto_step`, `mixer.trim` adds `set_mic_mute` and `set_mic_level`, `show.edit` adds `save_show_as` and `rehearsal_on`, and `camera.ptz` adds `get_camera` (position, presets, status), `camera_recall_preset`, `camera_nudge` (at most 20 degrees of pan or tilt, or 3000 zoom units, per call) and `camera_home`. `camera.ptz` cannot save or delete presets, move freely, change focus or image settings, or read stream settings. These move the camera for real, on air or not, and ignore rehearsal mode. Without a token the address decides, as before; a watch-only address gets the read tools.


## Assumptions to confirm with the probe

1. **Meters reach a LAN client** and their envelope is `{cmd:"VU", args:{"i.gain": base64, ...}}`. The decoder also accepts `data` or a bare map, and any Socket.IO event name. If no meters arrive, the loop holds still and the page shows "no meters".
2. **Meter scale**: byte/254, 1/80 per dB (from the reverse-engineering notes).
3. **`i.N.amixweight` scale** is unknown, so profiles don't write weights until `writeAutomixWeights: true` is set.
4. **Fader writes**: `i.N.mix` in dB, −96…+10 (from the Companion module).
5. **Console keys and commands** (pads, player, recorder, FX, sends, processing): see KEYS.md for each one's source and what the probe checks.
6. **Show features**: presenter profiles depend on the comp and gate keys, mic check on per-mic pre-fader meters, loudness on the master meter, Zoom leveling on the far-end channel's meter. KEYS.md lists each with its probe check.

## Where the protocol details come from

- Bitfocus Companion DLZ module: https://github.com/bitfocus/companion-module-mackie-dlzcreator
- DLZ Creator Modded notes: https://github.com/Oulsen/DLZ-Creator-Modded

### Show-level outputs
The show editor has "Outputs for the whole show" plus an optional "Start them automatically" box (off by default). Steps inherit the show outputs unless their own boxes differ. Auto-start only starts outputs, never stops them, and does not run in Rehearse.
