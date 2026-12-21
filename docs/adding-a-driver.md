# Adding support for another make

Cue Card talks to wireless receivers, cameras and the mixer through small "drivers". Each driver is the only file that knows one make's network commands. Nothing else in the app changes.

## What is supported today

| Kind | Built in | Setup |
|---|---|---|
| Wireless receivers | Shure (command port 2202) | Setup > Devices > Wireless receivers: pick the make per receiver |
| Cameras | VISCA over IP, Bolin HTTP | Setup > Devices > Cameras: any number, each with its own make |
| Mixer | Mackie DLZ Creator / XS | `dlz.driver` in `room.json` (default `mackie-dlz`), address on Setup |

Other makes (Sennheiser, Audio-Technica, other PTZ cameras, other consoles) are not built in yet. Their audio can still go through the console, and OBS can still show a camera as a plain video source; what is missing is Cue Card's own control (battery and RF, camera moves and presets, mixer control).

## Planned

- **Mixers:** Yamaha DM3 first (Yamaha's ASCII remote control protocol, RCP / SCP, over TCP port 49280. A DM3 is available for the hardware test; the Bitfocus Yamaha RCP module is a reference for the command syntax). Then Behringer (X32, X-Air, Wing: OSC), Allen & Heath (CQ-12T), Soundcraft (Ui12). The mixer layer is in place (see below); each make is now one driver file. See `docs/reference-notes.md`.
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

## Adding a mixer make

The app talks to a `Mixer` (`app/src/mixer/mixer.ts`), never to one console's protocol. The Mackie DLZ driver (`app/src/dlz/connection.ts`) is the first make.

A driver does three things:
1. **Speaks its console's protocol** and keeps `status`, `model`, `dryRun`, `lastMeterAt` and `snapshots` up to date.
2. **Presents the console in the common key vocabulary** so the auto-mix, profiles, show cues and the mic-check work unchanged: inputs `i.0`..`i.3`, players `p.0`..`p.2`, samples `s`, main `m`; per channel `<ch>.mix` (fader, dB), `<ch>.mute` (0/1), `<ch>.gain` (input gain, dB); effects `fx.<name>.enabled`. It fills `state` and emits `change` when the console moves, and turns `set(key, value)` into the console's own write. A key the console does not have is refused with a reason.
3. **Emits `meters` frames** (levels per channel) if the console can stream them, so auto-mix and the talker display work. Without meters the app still mutes, unmutes and recalls, but auto-mix holds still.

Then add one line to `MIXER_MAKES` in `mixer.ts` and set `"dlz": { "driver": "<id>" }` in `room.json`. `app/test/mixer.test.ts` shows a minimal stand-in make.

Still DLZ-specific today: the Console page (`/console`: pads, snapshots and the DLZ's own parameters) and the write guard's list of allowed keys. A new make supplies its own guard inside its driver; the Console page will hide what the make does not have once a second make exists to design it against.


## Yamaha DM3 driver

`app/src/mixer/yamaha-dm3.ts`. Choose it with `dlz.driver = "yamaha-dm3"`; channels are mapped in `dlz.map` as `"InCh 3"` (section and the number on the desk). Sections and counts (from Yamaha's DM3 OSC specification): `InCh` 1-16, `StInCh` 1-2, `FxRtnCh` 1-4, `Mix` 1-6, `St` 1-2, `Mtrx` 1-2, `Fx` 1-2. The default map is mics CH1-4 (`i.0`-`i.3`), music CH5 (`p.0`), Zoom CH6 (`p.1`), main ST 1 (`m`); change it in `dlz.map` if the desk is patched differently.

Set the console's network under SETUP > NETWORK (For Mixer Control).

What the Yamaha OSC spec confirms: parameter paths `MIXER:Current/<Section>/Fader/Level` (centi-dB, -32768 = -inf, max +10 dB) and `.../Fader/On` (1 = on); scenes `ssrecall_ex scene_a|scene_b 0-99` and `sscurrent_ex`; head-amp gain `IO:Current/InCh/HAGain` (0-64 dB) and `48VOn`. The OSC form goes over UDP 49900 and counts channels from 1 (`/yosc:req/set/MIXER:Current/InCh/Fader/Level/1/1 -32768`), and the spec lists no reading or notifications. This driver uses the text form (RCP) over TCP, which does have `get` and `NOTIFY`, and counts from 0.

Run with `DLZ_DRY_RUN` left on and watch the log; every write shows as `[dry-run] dm3 would send: set MIXER:Current/...`. First check, in this order:
1. Port: 49280 or 49281 (ShowRevue and Cuez disagree). If RCP will not answer, an OSC/UDP 49900 variant is the fallback (writes only).
2. `devinfo productname` answers `DM3`.
3. `get MIXER:Current/InCh/Fader/Level 0 0` and `.../Fader/On 0 0` return values (RCP is believed to count from 0 and use Y = 0; the OSC spec counts from 1 and uses Y = 1).
4. Moving a fader on the desk updates Cue Card (NOTIFY lines).
5. `ssinfo_ex scene_a N` returns the scene name as the first quoted text.
6. Then turn dry run off and try one mute on an unused channel.

7. OSC or RCP: if the RCP steps above fail or the unit stays silent, try OSC (UDP 49900, `/yosc:req/set/MIXER:Current/InCh/Fader/Level/1/1 -32768`, counted from 1) with a throwaway script first; note which one answers, and whether OSC replies or notifies at all.

Not done: meters (so auto-mix cannot run on this make), preamp gain and phantom power (the paths are known; phantom is deliberately not written), sends.
