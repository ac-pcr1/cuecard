# KGO Foundation (devices page, simple/advanced mode, KGO config) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The app opens without a mixer address, shows every device the room knows with its state and editable address, has a Simple/Advanced mode switch, and ships a KGO room config and show template that run against the simulators.

**Architecture:** A small `DeviceRegistry` that existing connections (mixer, OBS, Companion) report into; `/devices` page and JSON API read from it. A `ModeStore` persists simple/advanced and gates the advanced pages. Addresses are saved into `room.json` and applied on restart; "Test" does a one-off TCP connect. Bolin, Shure and Dante are later plans; they appear as "not configured" rows now.

**Tech Stack:** TypeScript (ESM, Node 22, built-in `node:test`, built-in `http`), plain HTML pages in `app/public/`. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-19-kgo-event-presentation-design.md` (sections "Design (B)" is a later plan; this plan implements "Added in v2": devices page, registry, mode, generic KGO show).

## Global Constraints

- All paths below are relative to `app/` unless they start with `docs/`.
- Every POST needs control (`Access.canControl`); GETs stay open to the LAN. Watch-only devices get 403 on POST.
- Mixer dry-run behaviour unchanged (`DLZ_DRY_RUN` default 1).
- `npm test` (`tsc` build then `node --test dist/test/*.test.js`) must pass after every task.
- No new npm dependencies; no cloud/accounts/AI.
- Addresses are never invented: an empty address means "not configured".
- Mode default is `simple`.

## Review Focus

- App started with no `DLZ_HOST` and no `dlz.host` in room.json: must serve `/devices`, not exit; mixer row "not configured".
- Saving addresses must keep every unknown key already in room.json and never leave a half-written file (write temp, rename).
- Test-connection input: empty host, scheme in host (`http://x`), port 0 / 70000 / non-numeric, unreachable host: returns `{ok:false, reason}` within 3 s, never throws or hangs.
- OBS address saved without `ws://` or `wss://` is refused with a reason; trailing spaces trimmed.
- Corrupt or missing `state/mode.json`: mode is `simple`, no crash.
- A watch-only device calling mode switch, save or test: 403, nothing changes.
- Switching mode mid-show must not change show step, outputs or any device state.

---

### Task 1: Room config gains a DLZ address; saving addresses; mixer address optional

**Files:**
- Modify: `src/room/config.ts`, `src/app.ts`, `src/main.ts`
- Test: `test/config.test.ts` (create)

**Interfaces:**
- Produces: `RoomConfig.dlz: { host: string; port: number }` (default `{ host: '', port: 80 }`); `saveAddresses(path: string, a: { dlzHost?: string; dlzPort?: number; obsUrl?: string; companionUrl?: string }): { ok: true } | { ok: false; reason: string }`; `App.start()` does nothing when `opts.host === ''`.

- [ ] **Step 1: Write failing tests in `test/config.test.ts`**
  - `loadRoom` on a file with no `dlz` key returns `dlz.host === ''` and `dlz.port === 80`.
  - `saveAddresses(p, { dlzHost: ' 10.0.0.5 ', obsUrl: 'ws://10.0.0.6:4455' })` on a file containing `{"room":"X","custom":1}` writes `dlz.host === '10.0.0.5'`, `obs.url === 'ws://10.0.0.6:4455'`, and still has `room === 'X'` and `custom === 1`.
  - `saveAddresses(p, { obsUrl: 'http://x' })` returns `{ ok: false }` and leaves the file byte-identical.
  - `saveAddresses` on a missing file creates it; on a file that is not valid JSON returns `{ ok: false }` and does not overwrite it.
  - `dlzPort` of `0` or `70000` returns `{ ok: false }`.
- [ ] **Step 2: Run** `npm test` → fails (`saveAddresses` not exported).
- [ ] **Step 3: Implement** `dlz` in `RoomConfig`/`DEFAULT_ROOM`/`loadRoom` merge (env `DLZ_HOST`/`DLZ_PORT` override like the others) and `saveAddresses` in `src/room/config.ts`; write via temp file + `renameSync`; read-modify-write on the raw parsed JSON so unknown keys survive.
- [ ] **Step 4:** In `src/app.ts`, `start()` returns early (no connect, no timer) when `opts.host` is empty. In `src/main.ts`, load room config first, take host from `process.env.DLZ_HOST ?? config.dlz.host`, drop the `process.exit(1)` for a missing host, log "mixer: not configured" instead, and skip the `dlz.once('ready')` profile load only by virtue of never being ready. Pass `ROOM_CONFIG` path onward (Task 2 needs it).
- [ ] **Step 5: Run** `npm test` → all pass. **Commit** `git add src test && git commit -m "Room config: DLZ address, saveAddresses, mixer optional at start"`.

### Task 2: Device registry, `/api/devices`, test-connection

**Files:**
- Create: `src/room/devices.ts`
- Modify: `src/room/room.ts`, `src/server/http.ts`, `src/main.ts`
- Test: `test/devices.test.ts` (create)

**Interfaces:**
- Consumes: Task 1 `saveAddresses`, `RoomConfig.dlz`.
- Produces:
  - `type DeviceStatus = 'connected' | 'connecting' | 'down' | 'not-configured'`
  - `type DeviceInfo = { id: string; kind: 'mixer'|'obs'|'companion'|'camera'|'wireless'|'dante'; label: string; address: string; status: DeviceStatus; simulated: boolean; dryRun: boolean; error: string; editable: boolean }`
  - `isSimulatedAddress(addr: string): boolean` (host part is `127.0.0.1`, `localhost` or `::1`)
  - `class DeviceRegistry { register(s: DeviceSource): void; list(): DeviceInfo[] }` with `DeviceSource = { id; kind; label; address(): string; status(): DeviceStatus; dryRun?(): boolean; error?(): string; editable?: boolean }`
  - `testConnect(host: string, port: number, timeoutMs?: number): Promise<{ ok: boolean; reason?: string }>` (TCP connect, default 2500 ms)
  - `Room.devices: DeviceRegistry`; HTTP: `GET /api/devices` → `{ devices: DeviceInfo[], control: boolean }`; `POST /api/devices/test {host, port}`; `POST /api/devices/save {dlzHost?, dlzPort?, obsUrl?, companionUrl?}` → result of `saveAddresses` plus `restartNeeded: true`.

- [ ] **Step 1: Failing tests (`test/devices.test.ts`):**
  - `isSimulatedAddress('127.0.0.1:8089')`, `('ws://localhost:4455')` true; `('192.168.1.5')` false; `('')` false.
  - Registry `list()` returns the registered source with its status and `simulated` computed from its address.
  - A source whose `address()` is `''` reports `status: 'not-configured'` regardless of `status()`.
  - `testConnect` to a local `net` server it opened returns `{ok:true}`; to a closed port returns `{ok:false}` with a non-empty `reason`; with `host: ''`, `host: 'http://x'`, `port: 0`, `port: 70000`, `port: NaN` returns `{ok:false}` immediately; against a blackhole (accepts nothing, e.g. `192.0.2.1`) returns within 3 s.
- [ ] **Step 2: Run** → fails.
- [ ] **Step 3: Implement** `src/room/devices.ts` as specified; `testConnect` via `net.createConnection` with timeout, validating inputs first.
- [ ] **Step 4:** In `Room` constructor register: mixer (address from `app` host string `host:port`, status map `ready→connected`, `connecting`-like→`connecting`, else `down`; `dryRun` from `app.dlz.dryRun`), OBS (`config.obs.url`, from `obs.status`; `error` from `obs.lastError`), Companion (`config.companion.url`; connected iff configured), plus placeholder rows `camera` (Bolin PTZ), `wireless` (Shure), `dante` with empty address and `editable: false`. Add `devices` to `Room.state()`. Add the three routes in `http.ts` (GET open; both POSTs after the control check). Update the header comment of `http.ts`.
- [ ] **Step 5: HTTP tests** in the same file using a started server (pattern: `test/e2e.test.ts` and `fake-dlz.ts`): `GET /api/devices` lists mixer, obs, companion, camera, wireless, dante; `POST /api/devices/save` from a non-local address without control returns 403 and room.json unchanged; from local with `{obsUrl:'ws://10.0.0.6:4455'}` returns `{ok:true, restartNeeded:true}`.
- [ ] **Step 6: Run** `npm test` → pass. **Commit** `git commit -m "Device registry, /api/devices, test-connection"`.

### Task 3: Simple / Advanced mode

**Files:**
- Create: `src/room/mode.ts`, `.gitignore` (add `state/`, `dist/`, `node_modules/` if missing)
- Modify: `src/room/room.ts`, `src/server/http.ts`, `src/main.ts`
- Test: `test/mode.test.ts` (create)

**Interfaces:**
- Produces: `type Mode = 'simple' | 'advanced'`; `class ModeStore { constructor(path: string); get(): Mode; set(m: Mode): void }` (JSON `{ "mode": "advanced" }`); `Room.mode: ModeStore`; `Room.state().mode: Mode`; `GET /api/mode` → `{ mode }`; `POST /api/mode/(simple|advanced)` (control required).
- Gating: in `simple`, `GET /console` (and `/console.html`, and later `/camera`, `/wireless`) respond `302 Location: /`. `/`, `/mix`, `/devices` and all `/api/*` are never gated.

- [ ] **Step 1: Failing tests:** `ModeStore` default `simple`; `set('advanced')` then a new store on the same path returns `advanced`; file containing `not json` or `{"mode":"x"}` returns `simple`; missing directory is created on `set`. HTTP: in simple, `GET /console` returns 302 to `/`; after `POST /api/mode/advanced` (local) returns 200 HTML; the same POST from a non-controlling address returns 403 and mode stays `simple`; changing mode does not change `room.show.index` or any `/api/devices` content (compare JSON before and after).
- [ ] **Step 2: Run** → fails.
- [ ] **Step 3: Implement** `ModeStore` (sync fs, tolerate errors); wire `state/mode.json` in `main.ts` (`join(root,'state','mode.json')`); add gating + routes in `http.ts`; `Room.state()` includes `mode`.
- [ ] **Step 4: Run** `npm test` → pass. **Commit** `git commit -m "Simple/Advanced mode with gated advanced pages"`.

### Task 4: Pages: `/devices`, mode switch, first-run redirect

**Files:**
- Create: `public/devices.html`
- Modify: `public/index.html`, `src/server/http.ts` (add `/devices` and `/devices.html` to `PAGES`; `GET /` returns 302 to `/devices` when the mixer address is empty and the visitor has no `?operator=1`)
- Test: `test/mode.test.ts` (extend)

**Interfaces:**
- Consumes: `/api/devices`, `/api/devices/test`, `/api/devices/save`, `/api/mode`, `/api/whoami`; page style classes from `public/console.html`.

- [ ] **Step 1: Failing test:** with no mixer address, `GET /` is 302 to `/devices`; with `/?operator=1` it is 200; with a mixer address it is 200; `GET /devices` is always 200 in either mode.
- [ ] **Step 2: Run** → fails.
- [ ] **Step 3: `devices.html`:** a table of devices (label, address, status light, `simulated`/`dry run` tags, error). Editable rows (mixer, OBS, Companion) have an address field, **Test** (calls test endpoint; mixer uses host+port split) and one **Save** button for all edits showing "Restart the app to apply". Not-configured rows show "Not set up yet". Watch-only visitors see it read-only. Top bar: link to the operator page, the mode switch, and (advanced) a Console link. Refresh via `/api/events` `room` events.
- [ ] **Step 4: `index.html`:** a Mode pill in the status strip (Simple / Advanced, tap toggles via POST, asks no confirmation); the existing `Console ▶` link and a new `Devices ▶` link are shown only when `R.mode === 'advanced'`. Nothing else on the page changes in simple mode.
- [ ] **Step 5: Manual check:** `cd ../sim && node fake-dlz.mjs --talkers 2 --zoom` and `node fake-obs.mjs`, then `cd ../app && npm run build && DLZ_HOST=127.0.0.1 DLZ_PORT=8089 npm start`; open `/devices` and see mixer and OBS connected and marked simulated; toggle mode and confirm Console link and `/console` follow it. Also start with no `DLZ_HOST` and confirm `/` lands on `/devices`.
- [ ] **Step 6: Run** `npm test` → pass. **Commit** `git commit -m "Devices page, mode switch, first-run redirect"`.

### Task 5: KGO room config, template, setup checklist, docs

**Files:**
- Create: `room.kgo.json`, `shows/templates/kgo-presentation.json`, `docs/kgo-setup.md` (repo-root `docs/`)
- Modify: `README.md`, `package.json` (version `0.4.0`)
- Test: `test/kgo.test.ts` (create)

- [ ] **Step 1: Failing test:** `loadRoom('room.kgo.json')` yields room name `KGO Event Presentation`, `dlz.host === '127.0.0.1'`, `dlz.port === 8089`, `obs.url === 'ws://127.0.0.1:4455'`, outputs with ids `zoom`, `screens`, `public`, `inhouse`, panic scene `Safe`; the template `kgo-presentation` passes `validateShow` (import from `src/show/show.ts`) with steps `pre, welcome, talk, slides, qa, close`, every `scene` one of `Holding, Presenter, Slides, Wide, Safe`, and every step with companion presses uses page 1.
- [ ] **Step 2: Run** → fails.
- [ ] **Step 3:** Write `room.kgo.json` (copy of `room.json` plus the `dlz`/simulator addresses, camera label `Bolin PTZ`, room `KGO Event Presentation`) and the template (copy of `one-presenter.json` shape, titles in KGO wording, camera preset presses as `{page:1,row:0,col:N}` placeholders noted in step notes as "Bolin preset N via Companion until the camera module lands").
- [ ] **Step 4:** `docs/kgo-setup.md`: bring-up checklist in order: addresses on `/devices`; OBS scenes to create (the five above); Companion buttons used; Dante Controller routing to record (Shure channel → DLZ/OBS input) as a table to fill in; what is still simulated. README: new "Devices page and modes" section and run-with-KGO command (`ROOM_CONFIG=room.kgo.json`).
- [ ] **Step 5: Run** `npm test` → pass. **Commit** `git commit -m "KGO room config, template and setup checklist"`.

---

## Self-review notes
- Spec coverage: devices page (T2, T4), registry (T2), mode switch (T3, T4), generic KGO starting show and config (T5), unconfigured start (T1). Bolin, Shure, Dante control are later plans (rows exist as placeholders).
- My calls (not in the spec): addresses apply on restart rather than hot-swap; `/devices` is reachable in both modes (only its link is advanced-only); first run with no mixer address redirects `/` to `/devices`; mode persists in `state/mode.json`; Test is a TCP connect only.
