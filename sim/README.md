# Home simulator (not part of the app)

Stand-ins for the gear you don't have at home, so you can run the room-control app and click around the operator page. The app talks to these exactly as it talks to the real things: by address. Nothing here is inside the app, and deleting this folder changes nothing in `../app`.

- `fake-dlz.mjs`: a fake DLZ Creator. Same Socket.IO protocol as the mixer on port 80 (state snapshot, writes, meter frames). 1 to 4 talkers take turns with gaps, the odd overlap and different voice levels; `--zoom` adds a far-end voice on Player 2. Fader, mute and gain writes change its meters. It also keeps the console page's state: solo, pan, 48 V, processing bypass, phones and FX sends, FX toggles, 8 pad banks (bank 1 the stock samples, bank 2 FX hits that last while held), a media player with three tracks, a recorder and four snapshots. Those names follow the app's best information, which the Monday probe still has to confirm (see `../app/KEYS.md`).
- For the show features: each `--zoom` far-end turn comes in at a different level (-34 to -16 dB), so Level Zoom has something to do. `--dead 3` makes Mic 3 send nothing but hiss and `--hot 2` makes Mic 2 run about 19 dB too hot, for the mic check. Soloing a mic on the Console page makes that person talk (sim only), so you can walk the mic check mic by mic. Mics have compressor and gate settings to save as presenters.
- `--mic` makes **mic 1 a real microphone**: with the sim running, open `http://localhost:8089/mic` in a browser on the PC with the mic, click Start and allow access. Channel 1 then follows that mic (gain knob applies, `--mic-trim N` shifts the level in dB); the other mics stay simulated. Keep the tab open; if it stops, channel 1 drops back to room noise.
- `fake-obs.mjs`: a fake OBS (obs-websocket 5, no password) with the scene names the run-of-show templates use. Program and Next previews for Holding, Slides, Presenter, Wide and Two-shot are drawn pictures: an animated holding slide, a four-slide deck that advances by itself, and a small room (stage, host, presenter, lectern, demo table, audience) seen through the fake camera. The camera view follows the fake Bolin's pan, tilt and zoom (it reads `GET /sim/position` from `SIM_CAMERA_URL`, default `http://127.0.0.1:8081`), so recalling a preset moves the picture. The other scenes are colour-bar test patterns with the scene name and a running clock. `../demo/seed-camera.mjs` saves presets that frame each part of the room. A "Face Tracker" filter on the camera input ("Camera" or "Video Capture Device ...") can be switched with `SetSourceFilterEnabled`: while it is on the camera pictures ease toward the nearest face and zoom in a little (TRACK shows in the overlay). Virtual camera, stream and recording start and stop.
- `fake-bolin-http.mjs`: a fake Bolin speaking the real Bolin HTTP API v2 (port 8081, password `secret`). Moves, zooms and presets really change and every command is printed. This is what `room.kgo.json` points at.
- `fake-bolin.mjs` (older, VISCA only): a fake Bolin PTZ (VISCA over TCP, port 5678). Pan, tilt, zoom and 16 presets really change, and every command it receives is printed. Run it, then `CAMERA_HOST=127.0.0.1 CAMERA_DRY_RUN=0` (or `ROOM_CONFIG=room.kgo.json`) so the app sends to it.
- `fake-shure.mjs`: a fake Shure receiver (command strings over TCP, port 2202, 2 channels): names, battery, RF, talking audio levels, mute. Run two (`--port 2202`, `--port 2203`) for the KGO config, then `WIRELESS_DRY_RUN=0` so Mute reaches them.
- Prefer real OBS? Skip the fake OBS and build the same scenes in OBS (below).

## Windows, quickest way

Needs Node 22 or newer (`node -v`).

1. Unzip so `app` and `sim` sit side by side.
2. Double-click `sim\start-home.cmd`. First run installs packages and builds the app (a minute).
3. Three windows open (Fake DLZ, Fake OBS, Room control app) and the operator page opens at http://localhost:8080/
4. Close the three windows to stop.

Updating to a newer zip: close all three windows from the old copy first. If the old app is still running, the new one can't take port 8080 and says so, and the browser keeps showing the old page. The version shows at the top right of the operator page (0.3.0 has Duck music and Level Zoom).

In the Fake DLZ window: `1`-`4` makes that mic talk, `0` silence, `a` back to automatic, `c` a clip burst.

## By hand (any OS)

```
cd sim
npm install
node fake-dlz.mjs --talkers 2 --zoom        # port 8089; add --dead 3 --hot 2 for the mic check
node fake-obs.mjs                           # port 4455 (skip if using real OBS)

cd ../app
npm install
npm run build
set DLZ_HOST=127.0.0.1                      # PowerShell: $env:DLZ_HOST="127.0.0.1"
set DLZ_PORT=8089
set DLZ_DRY_RUN=0                           # writes only reach the fake mixer
npm start
```

`DLZ_DRY_RUN=0` is what makes mutes and the auto-mix visibly change the fake mixer. Leave it out and the app logs the writes it would make, and mute buttons won't change state.

## From a phone or tablet on your Wi-Fi

1. The app window prints an `other devices:` line with this PC's address, for example `http://192.168.1.23:8080/`. Open that on the phone.
2. The first time Node listens on the network, Windows asks whether to allow it. Allow it on private networks, or the phone can't connect.
3. The phone gets the watch-only view: meters, current talker, previews, status, outputs, run of show. Buttons are hidden.
4. To try control from the phone, start the app with a PIN: `set CONTROL_PIN=2468` before `npm start` (or set `control.remote` and `control.pin` in `app/room.json`). An Unlock button appears on the phone.

## Real OBS instead of the fake

1. OBS → Tools → WebSocket Server Settings: enable, port 4455. If you set a password, `set OBS_PASSWORD=...` before starting the app.
2. Make scenes named: `Holding`, `Presenter`, `Two-shot`, `Wide`, `Slides`, `Presenter + Zoom`, `Safe` (or edit the steps on the operator page to use your names).
3. Add a source named `Camera` to the camera scenes: a Media Source looping any video file, an Image, or a Color Source. The Camera light follows whether that source is on program.
4. For NDI previews of a test source: the DistroAV plugin can send any OBS source as NDI, and another OBS can pick it up.
5. Run `start-home.cmd realobs` so the fake OBS isn't started.

Starting Zoom/Teams on the page starts OBS's Virtual Camera; Public stream starts OBS's stream output, so check OBS's stream settings point nowhere live before you press it.

- `fake-dm3.mjs`: a Yamaha DM3 stand-in (RCP text over TCP). `node fake-dm3.mjs [--port 49280] [--wiggle]`; set the mixer make to Yamaha DM3 and the address to this machine. Prints everything the app sends it.
