# Changelog

## Unreleased

- **SAFE stops a step that is still going out**: the rest of its cues (an unmute, a camera move, a stream start) are not sent.
- **A second Next cannot run two steps over each other**: while a step is still being sent, another press is refused. After 5 s it takes over and the old step's leftover cues are dropped.
- **Pressing SAFE twice no longer loses Resume**: auto-mix comes back, and a mic that was muted before SAFE stays muted.
- **SAFE during a mixer drop-out**: mics that could not be muted are muted when the mixer comes back, while SAFE is still on. Resume waits for the mixer instead of ending SAFE with mics still muted.
- **Nothing stale after a drop-out**: a write still waiting when the link dropped is thrown away, ducking starts from the fader as it is, and a fade that was cut short says so.
- **End show cancels delayed cues** that had not fired yet.
- **Send the failed cues again**: what a step could not send can be re-sent on its own, after a confirm. Nothing is re-sent by itself.
- **Mics left muted by SAFE are shown**: Next still does not unmute them; a note names them and has an Unmute button.
- **The show survives a restart**: after a crash, update or power cut, Cue Card comes back at the step it was on (and in SAFE or rehearsal if it was), for up to six hours. Nothing is re-sent, and a closing step will not stop outputs on its own after a restart. **Start from the top** clears it.
- **Next and SAFE stay with you**: Console, Camera, Wireless, Setup, Auto-mix and Help show the current step, Next, SAFE and a way back to the run of show.
- **Two screens cannot skip a step**: if another screen or a Stream Deck key has already moved the show, a page's Next or Back is refused instead of moving again.
- **Presses are not lost**: the step list, outputs, checks and wireless strips update in place, so a button is no longer swapped out while it is being pressed.
- **Dry run and rehearsal are always visible**: the bar at the top of every page says so. It also says when the screen has lost the app and is out of date.
- **Simple or Advanced is per screen**: changing it on one device no longer changes the others.
- **One bad web address no longer stops the app**: a request for a path such as `//`, from any device on the network, crashed Cue Card. It is now refused.
- **Another web site can no longer press buttons**: this computer always has control, so a page open in its browser could send commands. Requests a browser sends from another site are now refused. Companion, Stream Deck and scripts are unaffected.
- **Auto-mix leaves a fader that is off alone**: music turned all the way down came back up to its set level about a minute later.
- **Mixer lines reach the log file**: connection status and mixer writes (including dry-run ones) were only in the window; `/api/log` has them now.
- **Startup**: a second copy says Cue Card is already running; a busy port names the program holding it; a port Windows has reserved gets a plain message; `room.json` saved by Windows PowerShell is read; a damaged current show is set aside instead of stopping the start. `start-app-window.bat` no longer opens an older copy without saying so, and `stop-cuecard.bat` is new.
- **Operator page on laptop screens**: on screens 860 px high or less the previews and type are smaller, so the next-step check and the output lights are more likely to be on screen without scrolling.
- **Dark scrollbars and drop-downs** to match the rest of the page.
- **Long names** wrap instead of pushing the layout sideways. The Next button no longer reads "Holding → Holding".

## 0.9.0

- **Camera settings**: read and change Bolin picture settings, with dropdowns for Mode and Sensitivity and sliders limited to safe ranges. Camera preset travel speed (`cam preset 3 speed 2`); recalls run in order and report the camera's real answer.
- **Step editor**: cue builder and picker with Test now, delayed cues (`after 5s ...`), and a timeline strip with durations and overlap warnings.
- **Shure ULXD4D**: channel strips on the Wireless page with meters, battery time, interference and a capped gain slider.
- **Console**: new layouts, EQ and dynamics graphs, Auto-mix panel, sends, pads, player and recorder controls.
- **Camera limits and nudge**: app-enforced pan and tilt limits, and exact small moves.
- **App log file** and `GET /api/log`; portable config export and import.

- **Red "Output" light no longer shows when nothing is wrong**: the Output light in the top bar is meant to appear only when OBS reports a stream or recording in trouble, but its style overrode the hidden setting, so it showed red all the time. Now it stays hidden until there is a real problem.
- **Camera standby is a plain grey light, not an amber warning**: a camera that is connected but not in the scene OBS is showing is normal, so it no longer turns the health light amber or shows under "needs attention". A camera that cannot be reached is still red.
- **Strip names and AutoMix opens in a pop-up**: in the small One screen panel it was cramped, so the panel is now just the AutoMix switch and a Names... button; the names and per-mic AutoMix ticks open in a pop-up.
- **Console: strip names and AutoMix** (own panel, `public/stripsetup.js`): type the name shown on each strip of the mixer (up to 16 plain characters), tick which mics take part in the mixer's AutoMix, and turn the mixer's AutoMix on or off (asks first). Strip colours and AutoMix weights are left out until their scales are known from the probe. New file route `/stripsetup.js`, so this one needs the rebuild and restart.
- **Console pad editor (part 1)**: under Sample pads, Edit a pad lets you pick a pad in the current bank, set what it does (stop, pause, restart, loop, or bleep while held) and its fade in and fade out. Keys are `B.<bank>.<pad>.type`, `.fadeIn`, `.fadeOut`; the fade range (0-1500 ms) is a guess and clamped. Loading, recording and trimming samples are not included on purpose. Not yet tried on the real desk.
- **Console recorder warns when there is nowhere to save**: the DLZ records only to an SD card or USB drive. With neither inserted the Recorder panel now says so, and Rec asks first. (Found on the real desk: it recorded 35 s but kept no file, and the mixer reports no SD or USB.)
- **Console: Set gain for me**: a button under each mic strip's gain slider. It asks first, then starts the mixer's own auto-gain (`i.N.autogain`); the speaker talks normally and the mixer sets the preamp. The button shows Listening while it runs and stops it with `AUTO_GAIN_STOP`. The write and the stop command were already allowed; only the button is new. Not yet tried on the real desk.
- **Console player extras**: tap the Player progress bar to jump to that point (`MEDIA_SEEK`, a 0-1 fraction of the track); under the transport, a trim slider (-20 to +40 dB, double-tap for 0) and a Mix-minus switch for Player 1-3. Key names and the seek argument come from the mixer web page, not yet tried on the real desk. Dry run still holds.
- **Console snapshots: save and rename**: Save current mix... and Rename selected... under Snapshots. Names are plain (1-40 letters, digits, spaces, . _ - ( )). Saving or renaming onto an existing name asks first and the server refuses it without a yes. Delete stays blocked. The reply shape and argument names (`SNAP_SAVE {name}`, `SNAP_RENAME {name, newName}`) come from the mixer web page, not yet tried on the real desk.
- **Console FX knobs**: under FX, sliders for the delay (time, feedback, low-pass) and the reverb (pre-delay, decay, low-pass). Ranges are conservative guesses, clamped by the write guard; the sliders show what the console reports. Dry run still holds.
- **Console strip editor now covers Player 1-3, Samples and Main**: the same EQ graph, compressor and gate curves and sliders as the mics (Main has no Sends tab; the de-esser stays mic-only). The write guard allows the same clamped EQ / compressor / gate keys on `p.0-2`, `s` and `m`. Dry run still holds.
- **Claude (MCP) layer rebuilt for Cue Card** (`app/optional/mcp`, still optional): read the show and room (`get_show`, `get_mixer_status`) and step the run of show (`show_next`, `show_back`, `goto_step` with a title check). Mixer-changing tools from the old version (faders, mutes, profiles, snapshots) were removed on purpose. Env var is now `CUECARD_URL` (`DLZ_APP_URL` still works). Not in the Docker image.
- **Stream Deck pages, second pass** (from the QLX Companion notes): destructive keys (SAFE, MUTE ALL, STOP ALL, output start/stop) fire only on a 1 second hold and say HOLD; live keys (SAFE, mics muted, outputs live, current step, rehearse, auto-mix) light up from a new `GET /api/companion` tally that Companion polls; step keys carry a stamp so a page made for an older show is refused with a red key and a plain reason instead of jumping to the wrong step; refused watch-only presses are now logged with the caller's address (tells you when Companion needs `control.allowFrom`); labels are terse all-caps; export uses the Companion 5.1 page format. Not yet tried against a real Companion.
- **Stream Deck / Companion wizard** (Setup > Stream Deck): builds importable Companion pages from the current show: Show (Next, Back, SAFE, Resume, rehearse and auto-mix switches, one button per step), Mics (mute and unmute each, plus all), Camera (Home and presets, per camera), Outputs (start and stop, plus stop all). Pages over 32 buttons split into more pages. Each page can also be listed button by button with its address, as a fallback if a Companion version refuses the import. Best effort: the import format has not been tried against a real Companion yet.
- **Phone and tablet bottom bar**: on phones Back shrinks to an arrow so Next keeps its title and SAFE stays reachable, and the buttons sit on a solid strip so scrolled content no longer shows through them. Tablet layouts (landscape and portrait) were checked and need no change.
- **start-app-window.bat** now starts the server in a minimised "Cue Card server" window, waits until it answers, then opens the app window (Edge, or Chrome if Edge is missing). It also honours `HTTP_PORT` and has the same optional `set` lines as `start.bat`.
## 0.8.2

- **Menu**: the top-bar "Pages" button is now **Menu** (three-line icon). Groups are Control (Console, Mix detail, Camera, Wireless) and Displays (Room screens as a collapsible sub-menu, Countdown look). Setup stays as its own button with the status light.
- **Same header on every page**: Run show and the title on the left, a round help icon on the right. Setup no longer has the Mode toggle or Console link (set the mode on the main page). WATCH ONLY shows only when you are watch-only.
- **Pages no longer get stuck in Watch only** after the app restarts: Console and the operator page retry and re-check every few seconds; Camera, Wireless, Setup and Countdown look re-check for the Unlock button. Background tabs skip these checks.
- **Console snapshots and presenters** are dropdowns with the same inline Load / Cancel question as the auto-mix profile and show templates.
- Sims: a clear "port already in use" message instead of a stack trace.
- **One pattern for "pick, then load"**: dropdowns that load something (auto-mix profile, show templates and saved shows) no longer have a separate Load button. Choosing a value shows an inline question with Load and Cancel (red for the show replace), then a short "loaded" note. Shared as `uiPick` in `ui.js` for future pickers.
- **Test sim: real microphone on channel 1**: `node fake-dlz.mjs --mic`, then open `http://localhost:8089/mic` in a browser and click Start; mic 1 shows the PC microphone's actual level (other mics stay simulated).

## 0.8.1

- **New look**: bolder amber double-chevron logo (header, tab icon, wordmark, install icons); Setup tabs are now a grouped left sidebar (Equipment, Show, System); the back link is **Run show**; Pages, Setup and Help buttons share one height and Help sits at the far right.
- **Operator page controls made clearer**: the big blue button is now a white play disc with START SHOW / NEXT STEP and the step it goes to; Back has an arrow icon; Help is a round question-mark icon; **Pages** is a bold button with a grid icon next to Setup, and its menu is wider, grouped (Control, Room screens, Look and setup) with an icon for each page, closes on Esc.
- **Setup > Devices tidied**: devices are grouped under Sound, Video and Control; each row shows one coloured status word instead of badges; "Dry run" is one line at the top (a bold LIVE marks any device that is not in dry run); the 127.0.0.1 warning is a short hint under the address box; devices that are not set up shrink to one line with a Set up button.
- Operator page: the **Setup** button in the top bar is now a bold button with a gear and an accent outline (still red-dotted when the mixer or OBS is unreachable), so it no longer looks like another status pill.
- **Wireless templates** for Sennheiser (SSCv1, EM G4) and Audio-Technica (IP control), listed in Setup > Wireless as "template, not working yet": they connect and listen but send nothing and refuse to mute, until their commands are filled in from the vendor specs. A generic text-protocol receiver (`wireless/template.ts`) does the connection work. See `docs/adding-a-driver.md`.
- **Run-of-show header uses icon buttons** (Rehearse, Record, Note, Edit) with tooltips, so they no longer jump around the title on narrow screens. Record shows a red dot when on and pulses while a show is being recorded; Rehearse turns into a stop icon while rehearsing.
- **Setup split into tabs**: Devices, Mixer, Cameras, Wireless, Shows (export/import, history), Recordings and Backup (settings backup, updates) each have their own tab, so none is one long scroll. The Devices list names the mixer make you chose (it always said Mackie DLZ before). Camera and receiver rows no longer spill past the card on narrow screens.
- **Console page follows the mixer make**: on a Yamaha DM3 the sample pads, FX, player, recorder and headphone-mix selector are hidden (they are DLZ features); faders, mutes and scenes stay. `sim/fake-dm3.mjs` is a stand-in DM3 for home testing.
- **Setup > Mixer card**: choose the mixer make, its address and port, and (for the Yamaha) which console channel is each mic, music, Zoom and main. Saved to room.json; applies after a restart.
- **Yamaha DM3 mixer driver (dry run, not yet tried on a real desk)**: set `"dlz": {"driver": "yamaha-dm3", "host": "...", "port": 49280, "map": {"i.0": "InCh 1", "p.0": "StInCh 1", "m": "St 1"}}` in room.json. Faders, mutes, desk moves, scene list and recall (banks A/B) work through the same pages, cues, fades, SAFE and recording as the DLZ. Meters are not read yet, so auto-mix is off on this make. Dry run logs the exact line it would send. See `docs/adding-a-driver.md`.

- **Show recording** (off until you switch it on, with the Record button or Setup > Recordings > Record shows; the choice is remembered): each show and rehearsal is logged with times (steps and what they fired, SAFE, outputs, OBS scene, mic and fader moves made on the desk, and notes from the new **Note** button). Setup > Backup > Show recordings shows a timeline with planned vs actual time per step, and CSV download.

- **Timed fades in cues**: `fade player1 -20 over 3s` (also `off`, `ease`, `500ms`). Starts from the live level, yields to a hand-moved fader, stopped by SAFE.
- Operator page: the camera chooser now sits at the top of the Camera tab so it is not missed.

- **Mixer layer**: the app now talks to a `Mixer` interface (`app/src/mixer/mixer.ts`) with the Mackie DLZ as the first driver, chosen by `dlz.driver` in `room.json`. No change in behaviour. How to add a make is in `docs/adding-a-driver.md`.
- **Several PTZ cameras**: Setup > Devices > Cameras (add, edit, remove; each with its own make, address, OBS source and presets). Steps choose a camera; cues can name one (`cam stage preset 2`); the camera page and the operator camera tab switch between cameras; each camera keeps its own preset names and pictures. One camera works exactly as before.

- Wireless: each receiver has its own make; Setup has a **Wireless receivers** editor (add, change, remove). `docs/adding-a-driver.md` explains supported makes and how to add one.

- The **Devices** page is now called **Setup** (same address, `/devices`); its first tab is still Devices.

## 0.8.0

- Presenter screen: added **Mark closed** and "how to get out" note; the timer page is now tracked like other room screens.

- Devices > Room screens > **Presenter screen**: send OBS Program as a smooth projector video, or the timer page, to a chosen screen. Options docs now list page addresses, URL options, npm scripts and say there are no command-line arguments.

- Presenter monitor layouts: `/presenter?layout=timer|side|corner|picture` (press L, 1-4 or double-click to switch; remembered per screen). Picture frames crossfade.

- New **Presenter monitor** page `/presenter` (confidence monitor): step time left with amber/over-time colours, step title and message, next step, clock, show end time.

- SAFE: tap **SAFE ON** to resume the current step (unmutes what SAFE muted, auto-mix back on, step scene back) without moving on. Muted mics show greyed-out, struck-through meters.

- Windows program: Devices has a **Start test server** / **Stop test server** button for the bundled MediaMTX.

- SAFE button: shows a 3-second countdown while armed, and stays red as "SAFE ON" after firing until the next step resumes the show.

- The Windows zip now includes MediaMTX in `test-stream\` (`start-test-stream.bat`) for trying the Stream output without an account.

- New `docs/options.md`: all environment variables and Docker commands in one place.  Also a Help section "Options and flags".

- Fixed: the red "Check OBS" bar showed permanently over the Program/Next previews (it ignored its hidden state).
- **Local test stream server**: `docker compose --profile test up -d` starts MediaMTX; Devices shows whether it is running and a **Use local test server** button points OBS at it.

- **Quiet mode (Windows program):** Devices > OBS setup > Quiet mode mutes Windows sounds and pop-up notifications for the current user with one button, and restores the old settings on "Turn off and restore" (`quiet-mode.ps1`, shipped in the zip). Not available in Docker.

- **PC sounds kept out of the show:** Devices > OBS setup now checks OBS's Desktop Audio and offers "Mute it" when the computer's own sounds (error beeps, notifications) would go out with the show. Help has a new section on keeping PC sounds and pop-ups out of the show (the Windows "No Sounds" scheme is the main protection when the PC's audio feeds the mixer).

- **Output trouble is no longer silent:** when OBS loses the stream server and is reconnecting, never manages to connect after a Start, or stops an output by itself, Cue Card shows a red banner on the operator page, a red header pill, a RECONNECTING / FAILED / DROPPED label on the output card, and counts it in the health indicator. Failed and dropped warnings have a Dismiss button; reconnecting clears itself. (OBS does not send its error text, so the message says to check OBS.)
- **Browser Back is blocked on the operator page,** with a short note, so it cannot drop you out of your control session. Use the page links to move around.

- Show editor: while a step is open, Save, Save as, Load, Add step and the show-wide settings are greyed out and inactive, the Done button is bright, and a note says to press Done to continue. Also fixed stray gaps in the editor's Advanced-mode help lines.

- Help: a new section, "Running it on Windows, Mac or Linux", with the steps for each system and what works where.

- Presentation helper shows a live picture of the Presentation source after "Use this", and only follows the program (any file) for PowerPoint; other windows are matched by their title.

- **Presentation helper:** Devices > OBS setup > Presentation sets up an OBS scene called "Presentation" for slides: PowerPoint on this PC (follows any slide show), a whole screen, a laptop over NDI, or a capture card. Choose the window, screen or sender from a list; use the scene in a show step.
- **Close room screens (Windows program):** Devices > OBS setup > Room screens has "Close all room screens" and an option to close them when End show runs. It closes OBS's projector windows only (`close-room-screens.ps1`, shipped in the zip). Not available in Docker.

- **App feel (Windows program):** the program opens the operator page in your browser when it starts (`CUECARD_OPEN=0` turns that off); `start-app-window.bat` opens it in its own borderless Edge window; and every page can be installed as an app from Edge or Chrome (menu > Install Cue Card), with an icon and taskbar entry.

- **Update check:** Devices > Backup > Updates can look for a newer GitHub release once a day (off by default; "Check now" always works). The About panel shows when one is available and how to update. It never installs anything and sends nothing about the room.

## 0.7.0

- **Windows program:** releases now include `cuecard-<version>-windows.zip`: unzip, double-click `start.bat`, no Docker needed. See docs/deploy.md.

- **Simple / Advanced wording:** one wording table (`copy.json`); help text, prompts and status messages are full sentences in Simple and short technical notes in Advanced. Toggling takes effect at once.

- Camera page: the Advanced panel now says why it is empty (watch only, camera not connected, or no advanced settings) and hides again in Simple. Preset hint and prompts, and the Next step check details, have short Advanced wording.

- Output cards ("Part of this show: not live yet (starts with the first step that needs it)") follow the Simple/Advanced wording; the toggle now changes wording at once instead of within 5 seconds.

- Devices page and show editor help text now follows the Simple/Advanced toggle: full sentences in Simple, short technical notes in Advanced.

- Back button restyled as an outlined blue button to match Next and SAFE.

- Header health badge is now a compact ⚠ count (or OK); in test mode (mixer dry run or simulated OBS) problems show amber instead of red.

- Operator page header: a Devices link with a status dot (red when the mixer or OBS is unreachable).

- Wording table (`app/public/copy.json`): control/watch-only messages now come in a plain (Simple) and a technical (Advanced) form and follow the Simple/Advanced toggle. Short state labels throughout.

- **Devices page tidy-up:** every tab is now a stack of cards with the same pattern (title, one-line description, controls, footer with the main action left and the status right); long explanations moved into "How this works" folds. Room screens is three steps (find and choose, open, save). In watch mode the action buttons are switched off.
- **Signal flow tab:** two diagrams drawn from your settings and live state, Picture (sources, OBS preview and program, room screens, outputs, Zoom / Teams) and Sound (mics, music, far-end voices, mixer, room, stream, mix-minus). Node dots show what is connected or live.
- **Backup tab:** settings backup now includes saved room-screen layouts and their pictures; a Shows card downloads and imports every saved show; **Show history** lists every show that was run, saved, edited or imported (newest first) with Restore and Download. Restoring keeps the show you replace in the history first.
- **Mode bar on every page:** a green CONTROL bar when this device can change the room, a striped amber WATCH ONLY bar (with Unlock when a PIN is set) when it cannot, so buttons that silently do nothing are no longer a mystery.
- **Projector tracking:** Cue Card remembers which screens it opened a projector on, shows them as open, skips ones already open (no stacked windows) and has Mark closed / Mark all closed to use after you press Esc in OBS (OBS offers no way to close a projector remotely).
- **Saved display layouts:** on Devices > OBS setup > Room screens, name a set of room screens and save it with an optional picture. Monitors are remembered by a fingerprint (name, size, position), so a layout still finds its screens if Windows renumbers them, and says which are missing. Apply opens the program projector on each found screen and loads the picture into an OBS scene called **Room screens** (use it as a step's scene for an idle picture). **Identify screens** puts a big number on every monitor.
- **Room screens:** Devices > OBS setup lists the OBS PC's monitors and opens a fullscreen program projector on every screen you tick, with one button.
- **Preview first (OBS Studio Mode):** a show's Next now stages the following scene in OBS preview and takes it to program with OBS's transition, so the operator can check the next page before it goes live. On by default; untick "Preview first" in the show editor for straight cuts. SAFE still cuts straight to program. The simulator supports Studio Mode.

## 0.6.2

- **Zoom/Teams in the presentation:** Devices page now has tabs (Devices, OBS setup, Zoom / Teams, Backup). The Zoom / Teams tab draws the picture and sound flow, finds the Zoom/Teams window source in OBS (offering capture sources as one-click choices), and marks scenes that contain it so they cannot be sent to Zoom/Teams. The Next step check warns if the scene sent to Zoom/Teams contains its own window.
- **OBS setup helper** on Devices: shows what is missing in OBS and creates missing scenes and the countdown source; Windows install script `scripts\install-prereqs.ps1`.
- **Fixes:** the Zoom/Teams source name field no longer resets while typing; the Countdown look form no longer overruns its panel; "Zoom / Teams" is named together everywhere; the release image build no longer fails on the empty presenters folder.
- 0.6.1 was tagged but its image build failed, so there is no 0.6.1 release; use 0.6.2.

## 0.6.1

Cue Card (the room control app): operator page, devices, camera, wireless, countdown, help.

- **Look and feel:** brand name and logo (swappable via `APP_NAME` / `brand.json`), About panel, searchable Help manual, one-line header at every width, consistent header links, no layout bounce when badges change.
- **Running a show:** Ctrl+Space = Next, Ctrl+Shift+Space = Back; Next step check is a full list in Simple mode and a one-line summary in Advanced; fixed-width step rows in the editor.
- **Outputs:** Zoom/Teams, Stream, NDI and SRT shown with short names and OBS detail lines. NDI and SRT are found automatically when OBS has an output with that name and then show LIVE/OFF with Start/Stop. Start/Stop tells you what OBS says: refusals show a dialog, and an accepted-but-not-live output shows STARTING then REQUESTED. The OBS pill reads SIM when connected to the simulator.
- **Camera:** joystick with speed ramp, zoom/focus keys, preset names and pictures, live picture.
- **Safekeeping:** export/import of shows, settings backup and restore on the Devices page (passwords and PINs never included).
- **Docs:** "What you need installed" checklist with download links (Help and README); local trial for Stream (MediaMTX) and SRT.

Upgrading: `docker compose up -d --build` (or pull the new image and `docker compose up -d --force-recreate`). Your `config/` folder is kept. Older configs get the short output names on load.
