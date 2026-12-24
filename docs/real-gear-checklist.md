# Real-gear test checklist

In order: read first, then write one thing at a time, with nobody depending on the room. Start Cue Card as in [windows-setup.md](windows-setup.md).

**Stop button:** Ctrl+C in the Cue Card window. The mixer keeps working without it.

## Already seen on real gear (check again only if something looks wrong)

- DLZ: web protocol and meter names on firmware build 1240. With no SD card or USB drive the recorder keeps no file.
- Bolin N2-210XW (firmware 1.04.017): login works; tilt reads with the opposite sign and the app corrects it.
- Shure ULXD4D: reading names, gain, frequency and transmitter state.

## 0. Before you touch anything

- [ ] Mixer, computer, camera and receivers on the same network. The mixer has no password, so keep it off shared and guest networks.
- [ ] Write down each address. Reserve them in the router so they do not change.
- [ ] On the mixer, save a snapshot called `before cue card`.
- [ ] Turn monitors and PA down.

## 1. Mixer, read only

```powershell
cd $env:USERPROFILE\cuecard\probe
npm.cmd install
node dlz-probe.mjs 192.168.1.60 60 --snaplist
```

Use your mixer's address. It only asks for the state and the snapshot list. During the 60 seconds, on the mixer: press a sample pad, play and stop the player, record briefly, change pad bank, turn Mic 1's compressor and gate knobs.

- [ ] It says how many keys it read and which model.
- [ ] It prints meter (VU) frames.
- [ ] Keep `dlz-init-snapshot.json` and `dlz-probe-log.json`. **They can hold your stream key and network settings: do not commit or post them.**

## 2. Cue Card in dry run

- [ ] Setup page: mixer, OBS, camera (and its password, under Cameras) and receiver addresses; **Test** each; save; restart.
- [ ] Meters on screen move with the right mic.
- [ ] Move a fader on the desk: the page follows.
- [ ] Press mute on the page: the Cue Card window says `[dry-run] would write` and the mixer does not change.

## 3. Mixer live (`$env:DLZ_DRY_RUN = "0"`)

- [ ] Mute and unmute one unused mic from the page. Watch the desk.
- [ ] Move a send or a fader a little. The number matches the desk.
- [ ] SAFE mutes the four mics. Resume brings them back.
- [ ] Load `before cue card` from the Console page (it asks first).
- [ ] Save and rename a test snapshot.
- [ ] Sample pad from the page: does it play, and does it stop?
- [ ] Player: play, pause, seek, trim, mix-minus.
- [ ] Recorder, with a card or USB drive in: a file appears.
- [ ] Set gain for me on one mic: it listens, then stops.

## 4. Auto-mix (mixer live, someone talking)

- [ ] Turn on music ducking: the music dips under speech and comes back.
- [ ] Pull the music fader all the way down and wait two minutes: it **stays** down.
- [ ] Move a fader by hand during auto-mix: it is left alone for a minute.
- [ ] Mic check walks each mic.
- [ ] Zoom / Teams: confirm which channel the far end arrives on (`p.1` is a guess), and that they do not hear themselves.

## 5. OBS (always live)

- [ ] Point OBS's stream at a test server or nowhere before pressing Stream.
- [ ] Setup > OBS setup: create missing scenes; add the camera source.
- [ ] Each step changes to the right scene. SAFE goes to `Safe`.
- [ ] Virtual camera shows up in Zoom / Teams.

## 6. Camera (`$env:CAMERA_DRY_RUN = "0"`)

- [ ] Set pan and tilt limits first.
- [ ] Short move, stop, zoom. Movement stops by itself if you close the page mid-move.
- [ ] Save presets 1 to 3, recall each, try `cam preset 2 speed 2`.
- [ ] Change one picture setting and change it back.

## 7. Wireless (`$env:WIRELESS_DRY_RUN = "0"`)

- [ ] Meters and battery move (meter readings are not yet confirmed on a receiver).
- [ ] Mute and unmute one channel (not confirmed). Check on the receiver.
- [ ] Gain change shows the same number on the receiver (not confirmed).

## 8. A whole show

- [ ] Rehearse first, then run it start to end.
- [ ] A phone with the PIN can press Next; without it, it can only watch.
- [ ] Restart Cue Card mid-show: it comes back on the same step, says so, and nothing is re-sent (mixer, OBS and camera stay as they were). **Start from the top** clears it.

## Send back

What failed, what the Cue Card window said at that moment, the last lines of http://localhost:8080/api/log, and the two probe files (privately).
