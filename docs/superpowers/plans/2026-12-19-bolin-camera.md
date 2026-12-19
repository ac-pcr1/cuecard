# Bolin PTZ camera module Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Control a PTZ camera from the app (pan/tilt/zoom/focus/presets) through a swappable camera driver, a `/camera` page, and `cam preset N` run-of-show cues, all testable against a fake camera.

**Architecture:** A `CameraDriver` interface (role) with one driver, `visca-ip` (raw VISCA over TCP, Bolin default port 5678). `CameraControl` wraps any driver with the guard (range clamps), dry-run (default on) and a movement dead-man timer. Room registers it in the device registry; cues, preflight, HTTP API and the page depend only on `CameraControl`, never on VISCA.

**Tech Stack:** TypeScript (ESM, Node 22, `node:net`, `node:test`), plain HTML. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-19-kgo-event-presentation-design.md` ("Design (B)", "Modularity"). Builds on `docs/superpowers/plans/2026-12-19-kgo-foundation.md` (device registry, mode gating).

## Global Constraints

- Paths relative to `app/` unless they start with `docs/` or `sim/`.
- Camera starts in dry-run: commands are logged, never sent, until `CAMERA_DRY_RUN=0` or `camera.dryRun: false`.
- Every POST needs control (`Access.canControl`); `/camera` page is Advanced-mode only; `/api/camera*` is never gated by mode.
- VISCA bytes are unconfirmed on real Bolin hardware: list them in `app/CAMERA.md` marked unconfirmed.
- A new driver must come with a simulator and tests; no VISCA names outside `src/camera/visca.ts`.
- `npm test` passes after every task. No new dependencies.

## Review Focus

- Page closed or network lost while the camera is moving: it must stop on its own within 1.5 s (dead-man timer), not drift forever.
- Preset 0, 17, -1, 2.5, "abc" for recall or save: refused with a reason, nothing sent.
- Camera unreachable at start or dropping mid-show: status `down`, commands refused with a reason, reconnects by itself.
- `cam preset 99` in a step when the camera has 16 presets: preflight red, not a silent no-op.
- Save preset by accident: the page asks first; the API refuses without `{confirm: true}`.
- Watch-only device calling any camera POST: 403.
- Rehearsal mode: `cam` cues fire nothing.

---

### Task 1: VISCA frames and the `visca-ip` driver

**Files:** Create `src/camera/camera.ts` (types only), `src/camera/visca.ts`, `test/fake-bolin.ts`; Test `test/camera.test.ts`.

**Interfaces:**
- Produces in `camera.ts`: `type Result = { ok: boolean; reason?: string }`; `type CameraStatus = 'connected' | 'connecting' | 'down'`; `interface CameraDriver extends EventEmitter<{ status: [CameraStatus] }> { readonly status: CameraStatus; connect(): void; close(): void; move(pan: -1|0|1, tilt: -1|0|1, speed: number): Result; zoom(dir: -1|0|1, speed: number): Result; focus(dir: -1|0|1): Result; autoFocus(on: boolean): Result; home(): Result; recallPreset(n: number): Result; savePreset(n: number): Result }`.
- Produces in `visca.ts`: pure frame builders returning `Buffer`: `moveFrame(pan, tilt, speed)`, `zoomFrame(dir, speed)`, `focusFrame(dir)`, `autoFocusFrame(on)`, `homeFrame()`, `presetFrame('recall'|'save', n)` (camera address 1; preset byte is `n - 1`); `class ViscaIpCamera extends EventEmitter implements CameraDriver` with `constructor(host: string, port: number, log: (m: string) => void)`; reconnects every 3 s while down.
- Produces in `test/fake-bolin.ts`: `startFakeBolin(port = 0): Promise<{ port: number; frames: Buffer[]; close(): void }>` (TCP server; records each `FF`-terminated frame; replies ack `90 41 FF`).

- [ ] **Step 1: Failing tests.** Exact bytes: `moveFrame(-1, 1, 8)` = `81 01 06 01 08 08 01 01 FF` (left=01, up=01); `moveFrame(1,-1,8)` low nibbles `02 02`; `moveFrame(0,0,8)` = `... 03 03 FF`; speed clamps to 1-24 pan/1-20 tilt so `moveFrame(1,0,99)` pan byte is `18`, tilt byte `14`; `zoomFrame(1,5)` = `81 01 04 07 25 FF`, `zoomFrame(-1,5)` = `...35 FF`, `zoomFrame(0,5)` = `...00 FF`; `homeFrame()` = `81 01 06 04 FF`; `presetFrame('recall', 3)` = `81 01 04 3F 02 02 FF`, `'save'` uses `01`; `focusFrame(1)` = `81 01 04 08 02 FF`, `(-1)` `03`, `(0)` `00`; `autoFocusFrame(true)` = `81 01 04 38 02 FF`, false `03`. Driver: against `startFakeBolin()`, `connect()` then status becomes `connected`; `recallPreset(2)` makes `frames` contain the recall frame; before connect `recallPreset(1)` returns `{ok:false}` with a reason; after `fake.close()` status becomes `down` within 2 s.
- [ ] **Step 2: Run** `npm test` → fails (modules missing).
- [ ] **Step 3: Implement** the three files per Interfaces; builders are pure; driver uses `net.createConnection`, `setNoDelay`, ignores inbound bytes except to log.
- [ ] **Step 4: Run** `npm test` → pass. **Commit** "VISCA frames and visca-ip driver".

### Task 2: `CameraControl` (guard, dry-run, dead-man) and camera config

**Files:** Modify `src/camera/camera.ts`, `src/room/config.ts`; Test `test/camera.test.ts`.

**Interfaces:**
- Consumes: Task 1 `CameraDriver`.
- Produces: `RoomConfig.camera` becomes `{ obsSource; label; driver: string; host: string; port: number; presets: number; dryRun: boolean }` (defaults: driver `visca-ip`, host `''`, port 5678, presets 16, dryRun true; env `CAMERA_HOST`, `CAMERA_PORT`, `CAMERA_DRY_RUN=0` override); `class CameraControl` with `constructor(driver: CameraDriver | null, opts: { presets: number; dryRun: boolean; log: (m: string) => void; deadmanMs?: number })`, methods `move(pan, tilt, speed)`, `zoom(dir, speed)`, `focus(dir)`, `autoFocus(on)`, `home()`, `recall(n)`, `save(n, confirm: boolean)` all returning `Result & { dryRun?: boolean }`; getters `status: CameraStatus | 'not-configured'`, `lastPreset: number | null`, `dryRun`; `stop()` clears timers; `createDriver(cfg: RoomConfig['camera'], log): CameraDriver | null` (null when host empty or driver unknown; `visca-ip` is the only name).

- [ ] **Step 1: Failing tests** using a recording stub driver: `recall(0)`, `recall(17)`, `recall(-1)`, `recall(2.5)`, `recall(NaN)` → `ok:false`, driver untouched; `recall(3)` → driver called, `lastPreset === 3`; `save(3, false)` → `ok:false` ("needs confirm"), `save(3, true)` calls driver; dry run: `recall(3)` returns `{ok:true, dryRun:true}` and driver untouched, `lastPreset` unchanged; no driver: `status === 'not-configured'` and every command `ok:false`; driver status `down`: commands `ok:false` with reason "camera not connected"; speed 0 or NaN refused; **dead-man**: with `deadmanMs: 50`, `move(1,0,8)` then 120 ms of silence makes the driver receive `move(0,0,..)` and `zoom(0,..)`; repeated `move` calls inside the window keep it moving; an explicit `move(0,0,1)` cancels the timer. Config: `loadRoom` defaults `camera.port 5678`, `presets 16`, `dryRun true`; `CAMERA_DRY_RUN=0` sets false.
- [ ] **Step 2: Run** → fails. **Step 3: Implement** (dead-man default 1500 ms, only armed when a non-zero move or zoom is sent). **Step 4: Run** → pass. **Commit** "CameraControl: guard, dry-run, dead-man; camera config".

### Task 3: Room wiring, `cam` cues, preflight

**Files:** Modify `src/room/room.ts`, `src/room/cues.ts`, `src/show/show.ts`, `src/main.ts`, `test/show.test.ts` (add the two new deps to `setup()`); Test `test/camera.test.ts`, `test/show.test.ts`.

**Interfaces:**
- Consumes: Task 2 `CameraControl`, `createDriver`.
- Produces: `Room.camera: CameraControl` (driver `connect()`ed in `Room.start()`, closed in `Room.stop()`); the `camera` device row uses `camera.host:port`, `camera.status`, `dryRun`; `Room.state().camera = { label, active, status, lastPreset, dryRun, presets }`; `Cue` gains `{ kind: 'cam'; action: 'preset'; n: number } | { kind: 'cam'; action: 'home' }`; `parseCue('cam preset 3')`, `parseCue('cam home')`; `ShowDeps` gains `cameraStatus(): string` and `cameraPresets(): number`.

- [ ] **Step 1: Failing tests.** `parseCue('cam preset 3')` → `{kind:'cam', action:'preset', n:3}`; `'cam home'` ok; `'cam preset 0'`, `'cam preset x'`, `'cam fly'` → error strings; `describeCue` gives "Camera preset 3". Preflight (stub deps): a step with `cues:['cam preset 3']` is `ok` when `cameraStatus()==='connected'` and `cameraPresets()===16`; red with detail "camera not connected" when `'down'` or `'not-configured'`; red "preset 99 is beyond the camera's 16 presets" when n > presets. Show fire: in rehearsal a `cam` cue reports "rehearsal: not sent" and calls nothing (existing mechanism: confirm by test). Room: `runCue` for a `cam` cue calls `room.camera.recall(n)` and works when the mixer is not connected.
- [ ] **Step 2: Run** → fails. **Step 3: Implement.** In `Room`, `runCue` handles `cam` before the mixer-ready check. `main.ts`: no new env beyond config (camera env handled in `loadRoom`). **Step 4: Run** → pass. **Commit** "Room camera wiring, cam cues, preflight".

### Task 4: HTTP API and address saving

**Files:** Modify `src/server/http.ts`, `src/room/config.ts` (`AddressEdit` gains `cameraHost?`, `cameraPort?`), `src/room/room.ts`; Test `test/camera.test.ts`.

**Interfaces:**
- Produces: `GET /api/camera` → `{ ...Room.state().camera, control: boolean }`; POSTs (control required): `/api/camera/move {pan,tilt,speed}`, `/api/camera/zoom {dir,speed}`, `/api/camera/focus {dir}`, `/api/camera/autofocus/(on|off)`, `/api/camera/home`, `/api/camera/preset/:n/recall`, `/api/camera/preset/:n/save {confirm:true}`; `/api/devices/save` accepts `cameraHost`, `cameraPort`.

- [ ] **Step 1: Failing tests** (HTTP, same harness as `test/mode.test.ts`; camera dry-run, stub driver injected through `room.camera`): `GET /api/camera` has `status:'not-configured'` with no host; `POST /api/camera/preset/3/recall` → `{ok:true, dryRun:true}`; `/preset/99/recall` → `ok:false`; `/preset/3/save` without confirm → `ok:false`; with a watch-only `Access` every camera POST is 403; `/api/devices/save {cameraHost:'10.0.0.9', cameraPort:5678}` writes `camera.host`/`camera.port` into room.json, port 0 is refused.
- [ ] **Step 2: Run** → fails. **Step 3: Implement** routes (parse numbers strictly; all validation lives in `CameraControl`). **Step 4: Run** → pass. **Commit** "Camera HTTP API".

### Task 5: `/camera` page and Devices row

**Files:** Create `public/camera.html`; Modify `src/server/http.ts` (`PAGES`, `ADVANCED_PAGES`), `public/index.html` (Camera link in Advanced), `public/devices.html` (camera row editable host+port like the mixer, save sends `cameraHost`/`cameraPort`), `src/room/room.ts` (camera device `editable: true`); Test `test/mode.test.ts`.

- [ ] **Step 1: Failing test:** in Simple mode `GET /camera` is 302 to `/`; in Advanced it is 200 and `GET /api/camera` is 200 in both modes.
- [ ] **Step 2: Run** → fails. **Step 3: Implement** the page in the style of `console.html`: direction pad (hold to move: send `move` on pointerdown and every 500 ms, send stop on pointerup/pointerleave/blur/visibilitychange), zoom +/- (hold), focus near/far/auto, speed slider, preset grid 1..N (tap recalls; the last recalled is lit), a **Save preset** toggle that asks "Overwrite preset N?" before the confirmed save; status pill and DRY RUN tag; controls disabled without control. **Step 4: Run** `npm test` → pass; screenshot the page with Playwright against the fake camera and look at it. **Commit** "Camera page".

### Task 6: Simulator, KGO config, docs

**Files:** Create `sim/fake-bolin.mjs`, `app/CAMERA.md`; Modify `room.kgo.json`, `shows/templates/kgo-presentation.json`, `sim/README.md`, `sim/start-home.cmd`, `docs/kgo-setup.md`, `app/README.md`, `test/kgo.test.ts`.

- [ ] **Step 1: Failing test** (`kgo.test.ts`): `room.kgo.json` has `camera.host === '127.0.0.1'`, `camera.port === 5678`, `camera.driver === 'visca-ip'`; every `cues` line in the KGO template parses with `parseCue` to a `cam` cue, preset numbers ≤ 16.
- [ ] **Step 2: Run** → fails. **Step 3: Implement.** `fake-bolin.mjs`: TCP server on 5678 (`--port`), decodes the frames from Task 1, keeps pan/tilt/zoom and 16 presets that really move (recall animates toward the saved position), prints each command; acks `90 41 FF` then completion `90 51 FF`. Template steps get `cues: ["cam preset N"]` (1 wide, 2 host, 3 presenter, 1 wide) and drop the notes' "once the camera module lands". `CAMERA.md`: table of every VISCA command used with status "unconfirmed on real Bolin"; how to add a driver (implement `CameraDriver`, add to `createDriver`, add a sim). Docs updated; version `0.5.0`.
- [ ] **Step 4: Run** `npm test` → pass; run app + both fakes, press a preset on `/camera`, and see the fake camera log it with `CAMERA_DRY_RUN=0`. **Commit** "Fake Bolin, KGO camera cues, docs".
