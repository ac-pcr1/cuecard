# Moving a Cue Card setup to another Windows account (same computer, or another one)

The app and its code are in the repo. Everything that makes it *your room* is not, and some of it is tied to the Windows user who made it. `scripts\cuecard-portable.ps1` packs the parts it can and tells you about the rest.

## What lives where

| What | Where | Moves with the script? |
|---|---|---|
| Room addresses, OBS password, launcher, notes, snapshots | `%USERPROFILE%\cuecard-config\` | Yes (paths in the launcher are rewritten) |
| Camera password | `cuecard-config\camera.secret` | **Re-entered, not copied** (see below) |
| Saved shows, camera presets and limits, show history, edited shows/profiles | `<repo>\app\state`, `app\shows\saved`, plus locally edited files in `app\shows`, `app\presenters`, `app\profiles` | Yes. If the new account uses the **same repo folder** they are already in place and left alone |
| OBS profile + scene collection | `%APPDATA%\obs-studio\basic\` | Yes (old user paths inside the scene file are rewritten) |
| OBS WebSocket server setting | `%APPDATA%\obs-studio\plugin_config\obs-websocket\config.json` | Yes |
| Everything in the checklist below | | By hand |

## Why the camera password cannot just be copied

`camera.secret` is written with PowerShell's `ConvertFrom-SecureString`, which uses **Windows DPAPI**. The key comes from the Windows account that made it, so another account cannot decrypt it (it fails with "Key not valid for use in specified state"). Copying the file does nothing useful. The move therefore either asks for the password again, or, with `-IncludeSecrets`, the old account decrypts it into the zip and Import encrypts it again for the new account.

## The move

1. **Old account.** Nothing is changed or deleted; this only reads.

   ```powershell
   powershell -ExecutionPolicy Bypass -File C:\repos\cuecard\scripts\cuecard-portable.ps1 -Action Export
   ```

   Writes `C:\Users\Public\cuecard-portable-<time>.zip` (any account on the PC can read Public; use `-Bundle` to put it elsewhere). By default the zip has **no passwords** (room.json and the OBS WebSocket password are blanked, camera.secret left out). If the shared device password is acceptable inside the zip, add `-IncludeSecrets` and the move needs no typing; then treat the zip like a password file, keep it out of GitHub, and delete it afterwards.

2. **New account.** Sign in, make sure the repo folder is readable (see checklist), **close OBS if it is open in this account**, then:

   ```powershell
   powershell -ExecutionPolicy Bypass -File C:\repos\cuecard\scripts\cuecard-portable.ps1 -Action Import -Bundle C:\Users\Public\cuecard-portable-<time>.zip
   ```

   It asks for the camera and OBS passwords (unless the zip has them), writes `cuecard-config` under the new profile, rewrites the repo path in the launcher, restores repo data and OBS files, then runs the connection checks. If `cuecard-config` already exists it stops; `-Force` keeps the old one as `.bak-<time>`.

3. **Check at any time:** `scripts\cuecard-portable.ps1 -Action Verify` (add `-AppUrl http://localhost:8080` to also ask a running app). It confirms node, git and the build exist, `camera.secret` decrypts for this user, OBS WebSocket log-in works (a real handshake, so a wrong password shows up), the camera and the DLZ answer over HTTP. For the camera and DLZ, "answers" means the web server replied; the app's own device log-in is shown by `/api/status` with `-AppUrl`.

4. Start the app with `cuecard-config\start-cuecard.ps1` (the launcher keeps whatever `*_DRY_RUN` values it had; Import prints them).

## Checklist: things no script moves

On the **new account**:

- [ ] **Repo access.** `C:\repos\cuecard` gives *Users* read and *Authenticated Users* modify, so the new account can run it. Git refuses a repo owned by another user: `git config --global --add safe.directory C:/repos/cuecard`. Or clone your own copy and pass `-RepoDir`; then run `cd app; npm ci; npm run build` there.
- [ ] **OBS first run in the new account.** Open OBS once, then Import (or Import with OBS closed). Pick the same *Profile* and *Scene Collection* in the menus. Scenes that point at files or devices (images, capture cards, mic/camera devices) can differ per account; check each scene.
- [ ] **OBS WebSocket server** is switched on with the same port (4455) and password as `room.json` (Import writes this). Tools > WebSocket Server Settings shows it.
- [ ] **NDI / DistroAV plugin.** The plugin and NDI runtime install machine-wide, so they are already there. DistroAV settings are per account: open Tools > DistroAV Settings and compare with the old account (output name, whether outputs are on). NDI sources keep their names inside the scene collection.
- [ ] **Only one OBS and one app at a time.** OBS (port 4455) and the app (port 8080) are single-instance per PC. Close both in the old account before starting them in the new one, or the second one cannot bind its port. Fast user switching leaves the first account's programs running.
- [ ] **Chrome "Cue Card" app/shortcut.** The desktop icon is a Chrome installed web app, which belongs to the old account's Chrome profile. In the new account open the app's address in Chrome and use Install page as app (or make a normal shortcut to it).
- [ ] **Node and Git** are installed per machine (`C:\Program Files\nodejs`, `C:\Program Files\Git`), so nothing to do. If you move to a different computer, run `scripts\install-prereqs.ps1`.
- [ ] **Firewall rules** (for example *OBS - DistroAV*, in and out) are per computer, not per account, so they stay. On a different computer recreate them (NDI uses mDNS and a dynamic port range).
- [ ] **Scheduled tasks / startup shortcuts.** None existed when this was written. If you add one, create it in the new account.
- [ ] **DHCP.** The camera and DLZ use DHCP addresses. If an address changed, Verify says which one does not answer; edit `room.json` (or ask the network admin for reservations).
- [ ] **Git and GitHub sign-in** for the new account if it will pull updates or push changes (`git config --global user.name/user.email`).

## Not in the bundle on purpose

OBS `global.ini` and the Chrome-based browser-source cache (`plugin_config\obs-browser`, hundreds of MB, rebuilt automatically), OBS logs, `*.bak` scene backups, and any `*.secret`, `*.key`, `*.pem`, `*.pfx` file.

## Tests

`powershell -Command "Invoke-Pester scripts\tests"` (Pester 3.4 or newer). They use temp folders only.
