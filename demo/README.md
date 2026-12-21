# Demo shows

Three demo run-of-shows plus a script that gives the simulated camera six named presets, so stepping through a show moves the camera as well as switching OBS scenes. Nothing here needs real equipment.

## Shows (`demo/shows/`)

| Show | Steps | Length | What it shows off |
|---|---|---|---|
| Harbour Summit - full day | 34 | 7 h 32 planned | A long conference day: keynote, sessions, panel, lightning talks, workshop, fireside chat, breaks. Uses presets 1 to 3. |
| Product Launch - 45 min | 13 | 60 min planned (45 min of talk plus pre-show and close) | Reveal on the lectern close-up, live demo at the table, audience reactions. Uses all six presets. |
| Town Hall - 30 min | 10 | 42 min planned (30 min of programme plus walk-in and close) | Open-floor questions on the audience shot, answers on the lectern close-up. |

Each file is a saved show in the app's own format: copy it into `data/shows/saved/` and it appears under "My shows" in the show editor. Or load it through the MCP server with `save_show_as` (name plus the steps).

## Camera presets (`seed-camera.mjs`)

| # | Name | Shot |
|---|---|---|
| 1 | Wide | Whole room |
| 2 | Host | Host's position |
| 3 | Presenter | Speaker |
| 4 | Lectern close | Tight shot for the reveal and answers |
| 5 | Audience | Room, for questions |
| 6 | Demo table | Side table for live demos |

Run with the fake camera (`sim/fake-bolin-http.mjs`, port 8081, password `secret`) already running:

```
node demo/seed-camera.mjs
```

It moves the sim to each position and saves it, so you can watch the sim log. The sim keeps presets in memory only: run the script again after the sim restarts. Options: `--host`, `--port`, `--password`.

## What the pictures show

The fake OBS (`sim/fake-obs.mjs`) draws the Holding, Slides, Presenter, Wide and Two-shot scenes as a small event instead of test bars. Presenter, Wide and Two-shot are a room seen through the fake camera, so recalling a preset pans, tilts and zooms the picture: the presets above frame the host, the presenter, the lectern, the audience and the demo table. Slides is a four-slide deck that advances every 8 seconds, and Holding is an animated holding slide. The camera sim reports where it is pointing at `GET /sim/position`, and the fake OBS reads that. If the camera sim is not running, the camera scenes stay on the wide view.

Restart the fake OBS and the fake camera after updating, because a running copy keeps the old pictures.

## Running a demo

1. Start the simulators (`sim\start-home.cmd`, or OBS, mixer and `fake-bolin-http.mjs` by hand).
2. `node demo/seed-camera.mjs`
3. Load a show from "My shows" in the editor, then press Next. Each step switches the OBS scene and recalls its camera preset.
