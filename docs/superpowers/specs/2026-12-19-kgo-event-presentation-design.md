# KGO Event Presentation package: design

Status: draft v2 (adds devices page, simple/advanced mode, Shure wireless, Dante), awaiting approval. Date: 2026-12-19.

## Intent
Unify the DLZ mixer, OBS, a Bolin PTZ camera, the stream outputs and local feeds into one room that a non-technical operator runs with one click (Next bar), while advanced users can drop into full control surfaces for the DLZ (exists: /console) and the Bolin (new: /camera). KGO setup starts from zero: nothing is configured or wired yet.

## Goals
1. KGO configuration: `room.kgo.json`, `shows/templates/kgo-presentation.json`, an OBS scene list, a setup/bring-up checklist.
2. Bolin module + `/camera` page, same control rules, dry-run and watch-only behaviour as the mixer.
3. Run-of-show steps can recall Bolin presets directly (new cue `cam preset 3`), with preflight checks.
4. Everything runs today against simulators, and swaps to real devices by changing an address (env var or room.json) only.

## Non-goals
- NDI/SRT start/stop lights, mix-minus: stay as today until the SRT destination and wiring are known.
- No cloud, accounts or AI in the app.

## Anti-goals
- Real hardware must never be written to by accident: Bolin starts dry-run, like the DLZ.
- No protocol guesses presented as confirmed: unconfirmed commands are listed in a `KEYS.md`-style file.

## Constraints
- No device addresses or Bolin model yet. Simulator endpoints stand in.
- Follow existing patterns: `src/dlz/*` (connection, guard, console), `src/room/*`, `sim/fake-*.mjs`, access rules in `src/server/access.ts`.

## Approaches considered
- A. Config only (PTZ via Companion presses): fast, but no advanced Bolin surface.
- B. Config + native Bolin module + `/camera` page (**chosen as recommended; awaiting approval**).
- C. B + NDI/SRT control + mix-minus: deferred, needs unknown addresses.

## Design (B)
- **Camera adapter** `src/camera/`: an interface (`connect`, `status`, `move(pan,tilt,zoom)`, `stop`, `recallPreset(n)`, `savePreset(n)`, `focus`). First driver: VISCA over IP (TCP/UDP), the protocol Bolin PTZs commonly support; the driver is chosen by `camera.driver` in room.json so an HTTP driver can be added once the model is known. Address from `camera.host`/`camera.port` or `CAMERA_HOST`/`CAMERA_PORT`.
- **Guard**: allow-list of commands (move, stop, zoom, focus, preset recall/save, home), speed clamps, preset 1-N bounds, rate limit; dry-run logs instead of sending.
- **Simulator** `sim/fake-bolin.mjs`: VISCA-over-IP responder with position, zoom and 16 presets that actually moves, so the page shows something real.
- **Room wiring**: `state()` gains camera status (connected, preset, position); Camera light uses it (OBS source on-air check stays as a second signal).
- **Cues and show**: `cam preset N`, `cam home`; preflight red if camera is unreachable or preset is out of range.
- **/camera page**: joystick/arrows, zoom, focus, preset grid with save (asks first), watch-only for devices without control; linked from the status strip like Console.
- **KGO config**: scenes (Holding, Presenter, Slides, Wide, Presenter + Zoom, Safe), outputs as in room.json, a KGO template (pre-show, welcome, talk, slides, Q&A, close) with camera presets per step, pointed at the simulator addresses by default.
- **Tests**: unit tests for cue parsing and guard; end-to-end against fake-bolin like the existing fake-dlz tests.

## Left to the builder
VISCA framing details, UI styling (match `/console`), preset naming, default preset numbers per scene.

## Open items (need real hardware)
Bolin model and protocol confirmation, real addresses, SRT destination, which DLZ channel carries the Zoom return.

## Added in v2: front end, modes, Shure, Dante
Build order (separate pieces, each shippable): 1. Foundation (devices page, mode switch, KGO config), 2. Bolin, 3. Shure wireless, 4. Dante.

- **Devices page (the app's front door, `/devices`)**: lists every device the room knows (DLZ, Bolin, Shure receivers, OBS, Companion, Dante), with address, connection state, dry-run flag, and last error. Addresses are editable there and saved to room.json; each row has Test connection. Devices without an address show "simulated" or "not configured". It is the "this is what you've got connected / what we can talk to" view.
- **Device registry**: one small interface (`id`, `kind`, `address`, `status()`, `connect()`) that DLZ, OBS, Bolin and Shure implement; the page and preflight read from it. Adding a device later means adding a driver, not changing the page.
- **Simple / Advanced mode**: a switch in the status strip, remembered per room. Simple = today's operator page only (run of show, Next, Panic, mic mute). Advanced = adds Console, Camera, Wireless and Devices links and the full control surfaces. Show start works in either mode from the same generic KGO starting show; the mode only changes what is exposed. Switching never changes device state.
- **Shure wireless**: driver using Shure's text command strings over TCP (port 2202) for receivers: read RF/battery/audio levels and mute per channel, no writes beyond mute/gain at first, dry-run by default. Needs the exact model (ULX-D, QLX-D, SLX-D, other) before real use; the sim (`sim/fake-shure.mjs`) follows the documented strings. Page `/wireless`: per-channel level, battery, RF, mute.
- **Dante**: Dante routing has no open control API, so v1 does not route. It records the intended routing (which Shure channel goes to which DLZ/OBS input) in room.json, shows it on the Devices page, and the checklist lists the Dante Controller steps. Levels for wireless mics come from the Shure receivers. Revisit if Dante Domain Manager or a Dante-capable interface with its own API is in play.
- **Generic starting show**: `shows/templates/kgo-presentation.json` uses the devices that exist (DLZ mics, Bolin presets, Shure channels as mic sources) and loads with every device simulated until addresses are entered.
- **Open items added**: exact Shure model and Dante network layout (one network with the mixer, or separate).

## Update: Shure model
Receivers are Shure SLX-D4 (two channels each) with Dante, per the user ("SLX D4 QDAN plus"; exact part number to confirm). The Shure piece targets SLX-D command strings over TCP 2202, two channels per receiver, one registry row per receiver. Dante audio stays as in v2 (routing recorded, not controlled). To confirm on real hardware: that the SLX-D command strings match the simulator, and the receivers' Dante names for the routing table.

## Modularity (user requirement)
Every component except OBS (the fixed video core) must be swappable for another make or model by writing one module, with no change to the rest of the app. Rules:
- One interface per role (mixer, camera, wireless, later others) and a `driver` name in room.json picks the implementation. DLZ, Bolin (VISCA) and Shure SLX-D are the first drivers, not special cases.
- The device registry, `/devices` page, run-of-show cues and preflight depend only on the role interface, never on a specific driver.
- Network-reachable audio control may differ at another site: the mixer role is defined by what the show needs (levels, mute, snapshots/pads, meters), and the DLZ code becomes the first driver of it. Wrapping the existing DLZ code behind that interface is a planned refactor, after piece 1; piece 1 only keeps the registry and pages driver-agnostic.
- A new driver ships with a simulator in `sim/` and tests against it.
