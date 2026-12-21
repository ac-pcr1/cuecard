# Demo shows

Three run-of-shows for a fictional TV station, Harbour City 7, plus a script that gives the simulated camera six named presets, so stepping through a show moves the camera as well as switching OBS scenes. Nothing here needs real equipment, and none of the names, logos or content belong to a real station.

## Shows (`demo/shows/`)

| Show | Steps | Planned | What it shows off |
|---|---|---|---|
| Holiday Lunch - Station Party | 19 | 2 h 16 | The long one: staff holiday lunch with a GM welcome, year-in-review slides, awards, remote offices on Zoom, a "Who's the Grinchiest?" gift-wrap contest, raffle and toast. |
| Quarterly All-Hands | 12 | 1 h 6 | Quarterly update: numbers on slides, speaker close-ups, remote questions on the Zoom scene, questions from the room. |
| Grinchiest Game Show | 11 | 40 min | The contest on its own: rules and scoreboard slides, two rounds at the contest tables, winner and crowd reaction. |

Each file is a saved show in the app's own format: copy it into `data/shows/saved/` and it appears under "My shows" in the show editor. Or load it through the MCP server with `save_show_as` (name plus the steps).

## Camera presets (`presets.mjs`, `seed-camera.mjs`)

| # | Name | Shot |
|---|---|---|
| 1 | Wide room | Whole lunchroom: logo wall, monitors, speaker, host, tables |
| 2 | Host | Host in the Santa hat, by the pillar |
| 3 | Speaker | Speaker at the logo wall with the handheld mic |
| 4 | Speaker close | Tight shot of the speaker |
| 5 | Audience | Staff at the round tables |
| 6 | Contest table | The two red-clothed tables for the gift-wrap contest |

Run with the fake camera (`sim/fake-bolin-http.mjs`, port 8081, password `secret`) already running:

```
node demo/seed-camera.mjs
```

It moves the sim to each position and saves it, so you can watch the sim log. The sim keeps presets in memory only: run the script again after the sim restarts. Options: `--host`, `--port`, `--password`.

## Face tracking

Steps with the host (preset 2) switch tracking on, and the speaker close-up (preset 4) switches it off. In the demo this is the fake OBS's "Face Tracker" filter; with real OBS it would be a face-tracking plugin's filter on the camera source (see `trackingFilter` in `app/src/room/config.ts`). The apps need this version to keep the `tracking` field: an older Cue Card ignores it.

## What the pictures show

The fake OBS (`sim/fake-obs.mjs`, pictures in `sim/demo-pictures.mjs`) draws these scenes instead of test bars:

- **Presenter, Wide, Two-shot**: the lunchroom seen through the fake camera. The picture follows the camera's pan, tilt and zoom, so recalling a preset moves it.
- **Presenter + Zoom**: the same camera view next to a Zoom gallery of eight remote offices.
- **Slides**: a four-slide deck that advances every 8 seconds (happy holidays, year in review, households chart, the contest scoreboard).
- **Holding**: a snowy holiday holding slide with a clock.

The camera sim reports where it is pointing at `GET /sim/position`, and the fake OBS reads that. If the camera sim is not running, the camera scenes stay on the wide view. Restart the fake OBS and the fake camera after updating, because a running copy keeps the old pictures.

The fake OBS must be the one the app talks to. If real OBS is already on port 4455 the fake one cannot start there: run it on another port (`node sim/fake-obs.mjs --port 4456`) and set `OBS_URL=ws://host.docker.internal:4456` for the app.

## Running a demo

1. Start the simulators (`sim\start-home.cmd`, or OBS, mixer and `fake-bolin-http.mjs` by hand).
2. `node demo/seed-camera.mjs`
3. Load a show from "My shows" in the editor, then press Next. Each step switches the OBS scene and recalls its camera preset.

## Run-through report (`run-through.mjs`)

Records a run of a show and builds a report with the program picture, scene, camera preset, viewer message and notes for every step, and checks that the scene on program and the camera position match the plan.

```
node demo/run-through.mjs capture <step>    after each step is fired
node demo/run-through.mjs report [show.json]
```

`capture` waits for the fake camera to stop moving, then saves what the fake OBS shows on program (`OBS_WS`, default `ws://127.0.0.1:4456`). The output goes to `demo/run-through/`; open `index.html` there.
