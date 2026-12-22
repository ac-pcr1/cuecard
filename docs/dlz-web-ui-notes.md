# DLZ Creator web UI: read-only study

Source: GET only from `http://172.24.51.114/` on firmware 01.04.2023 (build 1240): `index.html`, `app.js` (441 KB, minified), `style.css`. No control calls, nothing changed.
Compared with `dlz-init-snapshot-fw1240.json` (1244 keys) and `app/src/dlz/guard.ts`.

## What the web UI is
- The same canvas GUI as the front panel (`<canvas cagui ...>`), drawn by `app.js`. It speaks socket.io `message` events, the same protocol CUECARD uses:
  - `{cmd:'INIT'}` for the snapshot, `{cmd:'SUBSCRIBE', keys, wildcard}` for updates, bare `{key: value}` maps to write a key, and `{cmd, id, args}` for commands.
  - No separate REST endpoints (only static `fetch`es for icons and fonts).
- Key schema is built in code: strips `i.0-3`, `p.0-2`, `s`, `m`, `a.0-3` (phones), `f.0-1` (FX returns), plus `B.<bank>.<pad>.*`, `settings.*`, `K.*`, `pad.*`, `player.*`, `sample.*`.

## Corrected names for the 11 keys the probe called missing
| CUECARD name | What the console really has |
|---|---|
| `i.0.aux.0.mute` | none. Aux sends are `i.N.aux.M.value` (dB, `-200` = off) and `.value2` (pan, 0 to 1). Mute a send by writing `value` to -200. |
| `fx.rev.enabled`, `fx.del.enabled` | `f.1.bypass` (reverb) and `f.0.bypass` (delay): 1 = bypassed. `f.N.fxtype` names the effect. Sends to them: `i.N.fx.0.value`, `i.N.fx.1.value` (dB, -200 off). |
| `fx.phone.enabled`, `fx.voice.enabled`, `fx.voice.mode` | not in this firmware's web UI. The Creator has only delay and reverb returns (`f.0`, `f.1`) plus `ez.hp.play`. Telephone and voice effects appear to be a different model or firmware. |
| `censorBleep` | the Censor Bleep is sample pad `B.0.4` (type `bleep`); `Bleep.sample.mute` is the bleep sample channel's mute, not a toggle. Fire it like any pad (`pad.4.pressed`, see below). |
| `autoDucking` | `settings.rec.autoDucking` (the recorder's Auto-Ducking option, 0 or 1). No console-wide ducking key. |
| `ctrl.fade.enable` | not found in the web UI or the snapshot. Pad fades are `B.0.N.fadeIn` and `fadeOut`. |
| `B.0.0.active` | `B.0.0.state` (a number; meaning not confirmed, the snapshot shows 2 for an idle pad) |
| `B.0.0.mode` | `B.0.0.type` (`stop`, `pause`, `retrigger`, `loop`, `bleep`) |

## Keys and controls the web UI exposes that CUECARD does not use
- **Pads:** `pad.N.pressed` (N = 0 to 5), `B.<bank>.<pad>.name/color/colorhex/type/state/file/length/startTime/endTime/fadeIn/fadeOut/trim`, `bank`. Sample recording: `sample.rec.*`, `sample.prev.*`.
- **Strip processing:** `*.gain`, `*.pan`, `*.phantom`, `*.autogain`, `*.amix`, `*.amixweight`, `*.eq.b1-b3.freq/gain/q`, `*.eq.hp.freq/bypass`, `*.eq.bypass`, `*.comp.thresh/ratio/attack/release/knee/gain/bypass`, `*.gate.thresh/attack/hold/release/depth/knee/bypass`, `*.ds.thresh/freq/q/range/bypass`.
- **FX returns:** delay `f.0.time/feedback/lpf`, reverb `f.1.predelay/time/lpf`, both `.bypass`, `.fxtype`, `.mix`, `.mute`, `.pan`, `.solo`.
- **Headphones:** `a.N.mix/mute/color/send2usb/auxMixMode`.
- **Player:** `player.state/name/pos/seekPos/length/path`; commands in the next section.
- **Settings:** `settings.layout`, `settings.brightness.*` (screen, pad, button, k, lit, dim), `settings.stream.enabled/dest/namekey/url`, `settings.bt.enabled`, `settings.rec.*` (toComputer, toUSB, mtk, bypassProc, postFader, autoDucking, onetap), `settings.player.dateSort`, `settings.demo`, `settings.didSetup`, `settings.didTour`.
- **Read-only status:** `ip`, `version`, `usb*`, `sd*`, `timerTime`, `streaming`, `hw_rec`, `hw_amix`, `hw_home`, `lock`.

## Commands seen in the web UI source
`INIT`, `SUBSCRIBE`, `SNAP_LIST/LOAD/SAVE/RENAME/DELETE/DEFAULT_LOAD`, `REC_START/PAUSE/CONT/STOP`, `SAMPLE_LOAD/CLEAR/REC/REC_STOP/REC_STORE/REC_RESET/REC_PREVIEW/PREVIEW_START/PREVIEW_STOP`, `UPDATE_DIRS`, `BT_PAIR/PAIR_CANCEL/PAIR_DISCONNECT`, `FORMAT_SD/FORMAT_USB`, `FACTORY_RESET`, `FIRMWARE_UPDATE`. CUECARD's allow-list refuses format, factory reset, Bluetooth and firmware commands. Keep it that way.

## Firmware update handling (described only, not used)
- The UI has strings for FIRMWARE_FOUND, FIRMWARE_UPDATE, FIRMWARE_UPDATE_SUCCESS/FAILED, FIRMWARE_FILE_CORRUPTED and "Do not unplug mixer".
- I did not trace how the file reaches the console. I found no upload code in `app.js`, and `FIRMWARE_FOUND` suggests the console looks for a file itself, but that is a guess. Follow Mackie's instructions.
- Stop CUECARD before the update either way.

## Suggested order for CUECARD
1. Fix the key names above (pads `state`/`type`, FX bypass, recorder ducking). Drop the keys this firmware doesn't have.
2. Pad triggering through `pad.N.pressed`, for the sound pads and Censor Bleep. Check the press and release behaviour on the wire first.
3. Aux and FX sends, so the headphone and FX levels can be set from a cue.
4. Strip EQ, compressor and gate (partly there already via presenter profiles).
5. Player and recorder, and snapshots (some already used).
6. Read-only status (USB, SD, version, IP) on the setup page.
