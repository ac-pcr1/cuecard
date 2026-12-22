# DLZ keys and commands the app uses: what's confirmed, what's guessed

Nothing below has been confirmed on our mixer yet. Monday's probe is the first real check.

Where each name came from:

- **module**: read in the Bitfocus Companion DLZ Creator module source (v1.2). Its author reports reading state on firmware build 1731. Their own README says a write only proves the mixer's server took the value, not that the hardware did it.
- **notes**: from the Oulsen DLZ-Creator-Modded reverse-engineering notes.
- **guess**: our own inference.

The app's write guard (`src/dlz/guard.ts`) only allows what's listed here. Everything else is refused, and so is anything that formats, resets, updates firmware, deletes, pairs Bluetooth or locks the mixer.

## Keys the app writes

Channels: `i.0`-`i.3` mics, `p.0`-`p.2` players, `v.0`-`v.1` virtual (XS), `s` samples, `a.0`-`a.3` phones, `f.0`-`f.1` FX returns, `m` main.

| Key | What | Range sent | Source | Probe check |
|---|---|---|---|---|
| `<ch>.mix` | fader | -96 to +6 dB | module | |
| `<ch>.mute` | mute | 0/1 | module | |
| `i.N.gain` | preamp gain | 0-80 dB | module | |
| `amix`, `i.N.amix` | AutoMix on, mic assigned | 0/1 | module | now also on the console page |
| `<i,p,v,a,s>.name` | name shown on the strip | up to 16 plain characters | web-ui | the console's own length limit |
| `i.N.amixweight` | AutoMix weight | not clamped | guess | find the range |
| `<i,p,v,s>.solo` | solo | 0/1 | module | master solo is refused by the mixer (notes) |
| `p.N.trim` | player input trim | -20 to +40 dB | web-ui | |
| `p.N.mixminus` | player mix-minus | 0/1 | web-ui | |
| `<i,p,v>.pan` | pan | 0 left, 0.5 centre, 1 right | module | |
| `i.N.phantom` | 48 V | 0/1 | module | page asks before turning it on |
| `<i,p,v>.eq/comp/gate.bypass` | processing bypass | 0/1 | module | do players have these? |
| `i.N.ds.bypass` | de-esser bypass | 0/1 | module | |
| `i.N.comp.thresh` | compressor threshold | -60 to 0 dB | module | units: dB? (presenter profiles) |
| `i.N.comp.ratio` | compressor ratio | 1 to 20 | module | is it the ratio or a 0-1 knob? (presenter profiles) |
| `i.N.comp.gain` | compressor makeup | 0 to 24 dB | module | units (presenter profiles) |
| `i.N.gate.thresh` | gate threshold | -60 to 0 dB | module | units (presenter profiles) |
| `<i,p,v,s>.aux.N.value` | phones send | -96 to +10 dB | module | |
| `<i,p,v,s>.aux.N.mute` | phones send mute | 0/1 | module | |
| `<i,p,v>.fx.N.value` | FX send | -96 to +10 dB | module | |
| `f.N.bypass` | FX return bypass | 0/1 | module | |
| `fx.rev/del/phone/voice.enabled` | FX channel on/off | 0/1 | module | are these global or per mic? |
| `fx.voice.mode` | voice FX | pitch, disguise, robot | module | |
| `censorBleep`, `autoDucking`, `ctrl.fade.enable` | control toggles | 0/1 | module | |
| `bank` | sample pad bank | 0-7 | module | |
| `B.<bank>.<pad>.type` | pad behaviour | stop, pause, retrigger, loop, bleep | web-ui | does the pad change on the desk? |
| `B.<bank>.<pad>.fadeIn` / `.fadeOut` | pad fades | 0-1500 ms (guess) | guess | units and real range |

## Keys the app only reads

| Key | What | Source | Probe check |
|---|---|---|---|
| `B.<bank>.<pad>.name` / `.active` / `.mode` | pad name, playing, mode (0 sample, 1 control, 2 FX) | module | does `.active` follow playback live? |
| `B.<bank>.<pad>.colorhex` | pad colour | notes | |
| `player.state` | 0 closed, 1 error, 2 stop, 3 play, 4 loop, 5 pause | module | |
| `player.name` | track | module | |
| `player.pos`, `player.length` | position, length | guess (seconds assumed) | units, and whether pos updates live |
| `recState` | 0 ready, 1 rec, 2 paused, 3 saving, 4 saved, 5 full | module | |
| `recTime`, `recFile` | time, file name | guess | units |
| `snapshot` | current snapshot | module | |
| `f.N.fxtype` | 0 reverb, 1 delay, 2 telephone, 3 voice | module | which return is which on ours |

## Commands the app sends

| Command | Args | Source | Probe check |
|---|---|---|---|
| `INIT` | | module | (already in the probe) |
| `SNAP_LIST` | | module | reply shape: run the probe with `--snaplist` |
| `SNAP_LOAD` | `{name}` | module | |
| `SNAP_SAVE` | `{name}` | web-ui | does the list refresh? does an existing name overwrite? |
| `SNAP_RENAME` | `{name, newName}` | web-ui | |
| `AUTO_GAIN_STOP` | | module | |
| `PADPRSD` | `{idx 0-5, val 1 press / 0 release}` | module | is idx within the current bank? does an FX pad stop on release? |
| `STOP_ACTIVE_PADS` | | module | |
| `MEDIA_PLAY/PAUSE/STOP/NEXT/PREV` | | module | |
| `MEDIA_SEEK` | `{pos 0-1}` | web-ui | is pos a fraction of the track (the web page sends position / length)? |
| `REC_START/PAUSE/CONT/STOP` | | module | where does it record, SD or USB? |

Read-only commands (`INIT`, `SNAP_LIST`) go out even in dry run. Every other command and every key write is only logged in dry run.

## What the show features lean on

| Feature | Needs | Probe check |
|---|---|---|
| Presenter profiles | `i.N.gain`, `pan`, bypasses, `comp.thresh/ratio/gain`, `gate.thresh` | the comp and gate keys exist and their units; change a compressor knob on the mixer and watch the value |
| Mixer cues | the keys and commands above | same as above |
| Music ducking | per-mic and far-end meters, `p.0.mix` | meters arrive at all (assumption 1 in README) |
| Mic check | per-mic `gain` (or `pre`) meter tap | the tap moves with the preamp gain knob |
| Stream loudness | `m.post` meter plus `m.mix` | is `m.post` before or after the master fader? Line it up against OBS's meter with `loudness.offsetDb` |
| Zoom leveling | meter on the channel the PC's audio comes back on | which channel that is (USB return on Player 2 is a guess); set `farEnd.ch` |

## Monday probe

1. On a laptop on the mixer's network: `npm install`, then `node dlz-probe.mjs <mixer-ip> 60 --snaplist`.
2. While it runs, on the mixer itself: press a sample pad, hold an FX pad, play and stop the media player, start and stop a short recording, change bank. Then turn Mic 1's compressor threshold, ratio and makeup, and its gate threshold, and play something from the PC so it comes back on the mixer.
3. The probe prints FOUND or missing for each console key, the snapshot-list reply and every pad, player, recorder and FX change it sees.
4. Send back `dlz-init-snapshot.json` and `dlz-probe-log.json`. I'll mark this table from them.
