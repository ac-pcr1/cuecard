# Adding support for another make

Cue Card talks to wireless receivers, cameras and the mixer through small "drivers". Each driver is the only file that knows one make's network commands. Nothing else in the app changes.

## What is supported today

| Kind | Built in | Setup |
|---|---|---|
| Wireless receivers | Shure (command port 2202) | Setup > Devices > Wireless receivers: pick the make per receiver |
| Cameras | VISCA over IP, Bolin HTTP | Setup > Devices > Cameras: any number, each with its own make |
| Mixer | Mackie DLZ Creator | `dlz` in `room.json` |

Other makes (Sennheiser, Audio-Technica, other PTZ cameras, other consoles) are not built in yet. Their audio can still go through the console, and OBS can still show a camera as a plain video source; what is missing is Cue Card's own control (battery and RF, camera moves and presets, mixer control).

## Planned

- **Mixers:** Behringer (X32, X-Air, Wing: OSC), Allen & Heath (CQ-12T), Soundcraft (Ui12), and a DM3 (taken to be the Yamaha DM3; the brand needs confirming). The mixer needs a driver layer first (the same actions behind one interface, with the DLZ as the first), then one driver per make.
- **Wireless:** Sennheiser (SSC) and Audio-Technica drivers, when a unit is available to test against.

## Adding a camera make

1. Copy `app/src/camera/visca.ts` (or `bolin.ts` for one with image settings) and implement the `CameraDriver` interface from `camera.ts`: move, zoom, focus, home, preset recall/save, and `status`.
2. Add one line to `CAMERA_MAKES` in `camera.ts`.
3. It appears in the make list in Setup > Cameras. Several cameras can use different makes.

## Adding a wireless make

1. Copy `app/src/wireless/shure.ts` to a new file. Implement the `WirelessDriver` interface from `app/src/wireless/wireless.ts`: `connect()`, `close()`, `channels()` (name, mute, battery bars 0-5, RF dBm, audio dB), `setMute(ch, on)`, and emit `status` and `change`.
2. Add one line to `WIRELESS_MAKES` in `wireless.ts` with an id, a label, the default port and a `create` function.
3. Add tests like `test/wireless.test.ts` (parse a recorded reply, check a mute command).
4. It now appears in the make list on Setup. Try it in dry run first (`WIRELESS_DRY_RUN` stays 1) before allowing writes.

Every command string should be checked against a real unit before the dry-run flag is turned off.
