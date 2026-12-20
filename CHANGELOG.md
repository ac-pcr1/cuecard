# Changelog

## 0.6.1

Cue Card (the room control app): operator page, devices, camera, wireless, countdown, help.

- **Look and feel:** brand name and logo (swappable via `APP_NAME` / `brand.json`), About panel, searchable Help manual, one-line header at every width, consistent header links, no layout bounce when badges change.
- **Running a show:** Ctrl+Space = Next, Ctrl+Shift+Space = Back; Next step check is a full list in Simple mode and a one-line summary in Advanced; fixed-width step rows in the editor.
- **Outputs:** Zoom/Teams, Stream, NDI and SRT shown with short names and OBS detail lines. NDI and SRT are found automatically when OBS has an output with that name and then show LIVE/OFF with Start/Stop. Start/Stop tells you what OBS says: refusals show a dialog, and an accepted-but-not-live output shows STARTING then REQUESTED. The OBS pill reads SIM when connected to the simulator.
- **Camera:** joystick with speed ramp, zoom/focus keys, preset names and pictures, live picture.
- **Safekeeping:** export/import of shows, settings backup and restore on the Devices page (passwords and PINs never included).
- **Docs:** "What you need installed" checklist with download links (Help and README); local trial for Stream (MediaMTX) and SRT.

Upgrading: `docker compose up -d --build` (or pull the new image and `docker compose up -d --force-recreate`). Your `config/` folder is kept. Older configs get the short output names on load.
