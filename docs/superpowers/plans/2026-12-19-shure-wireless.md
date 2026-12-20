# Shure wireless receivers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Monitor Shure SLX-D receivers (battery, RF, audio level, mute per channel) and mute a channel from a `/wireless` page, through a swappable wireless driver, one device row per receiver, tested against a fake receiver.

**Architecture:** A `WirelessDriver` interface (one instance per receiver) with one driver, `shure-cmd` (Shure's ASCII command strings over TCP 2202). `WirelessControl` holds all receivers, applies the guard and dry-run, and produces the state the page and API read. Room registers one device row per configured receiver (a single placeholder row when none).

**Tech Stack:** TypeScript (ESM, Node 22, `node:net`, `node:test`), plain HTML. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-19-kgo-event-presentation-design.md` ("Added in v2: Shure wireless", "Update: Shure model", "Modularity"). Builds on the foundation and Bolin plans (registry, mode gating, address saving).

## Global Constraints

- Paths relative to `app/` unless they start with `docs/` or `sim/`.
- Starts in dry-run: reads always work; writes (mute) are logged, not sent, until `WIRELESS_DRY_RUN=0` / `wireless.dryRun: false`.
- Every POST needs control; `/wireless` is Advanced-mode only; `/api/wireless*` is never gated by mode.
- All Shure command strings are UNCONFIRMED on real SLX-D hardware: list them in `app/WIRELESS.md`.
- No Shure names outside `src/wireless/shure.ts`; a new driver ships with a simulator and tests.
- Dante routing is not controlled (recorded in docs only).
- `npm test` passes after every task. No new dependencies.

## Review Focus

- Garbage, a frame split across TCP packets, two frames in one packet, an unknown key, a non-numeric value: ignored without crashing, and the next good frame still parses.
- Receiver unplugged mid-show: its row goes `down`, its channels show no stale level, it reconnects by itself.
- Audio level not updating for 3 s: shown as no signal (null), never a frozen old number.
- Mute with channel 0, 3 (on a 2-channel receiver), "x", or an unknown receiver id: refused with a reason, nothing sent.
- Battery "unknown" (255) shown as unknown, not as empty or full.
- Watch-only device calling mute: 403.
- No receivers configured: Devices shows one "not set up" wireless row, `/api/wireless` returns an empty list, nothing crashes.

---

### Task 1: Shure command-string parsing, the driver, and a fake receiver

**Files:** Create `src/wireless/wireless.ts` (types), `src/wireless/shure.ts`, `test/fake-shure.ts`; Test `test/wireless.test.ts`.

**Interfaces:**
- Produces in `wireless.ts`: `type Result = { ok: boolean; reason?: string }`; `type WirelessStatus = 'connected' | 'connecting' | 'down'`; `type WirelessChannel = { rx: string; ch: number; name: string; muted: boolean | null; battBars: number | null; rfDbm: number | null; audioDb: number | null; antenna: string }`; `interface WirelessDriver extends EventEmitter<{ status: [WirelessStatus]; change: [] }> { readonly id: string; readonly status: WirelessStatus; readonly channelCount: number; channels(): WirelessChannel[]; connect(): void; close(): void; setMute(ch: number, on: boolean): Result }`.
- Produces in `shure.ts`: `parseFrames(buf: string): { frames: ShureFrame[]; rest: string }` where `ShureFrame = { type: 'REP' | 'REPORT' | 'SAMPLE'; ch: number; key: string; args: string[] }` (frames are `< ... >`, braces group `{Name With Spaces}`); `buildGet(ch: number, key: string): string` (`< GET 1 CHAN_NAME >`); `buildSet(ch, key, value): string`; `class ShureReceiver extends EventEmitter implements WirelessDriver` with `constructor(cfg: { id: string; host: string; port: number; channels: number }, log: (m: string) => void, now?: () => number)`. On connect it sends `< SET 0 METER_RATE 00500 >` and a GET of `CHAN_NAME`, `AUDIO_MUTE`, `BATT_BARS` per channel, and re-GETs `BATT_BARS` every 30 s. Mapping: `BATT_BARS` n (255 → null); `AUDIO_MUTE ON|OFF`; `CHAN_NAME {x}`; `SAMPLE ch ALL ant rf audio` → antenna letter from ant code (`A`, `B`, `X` = both/none), `rfDbm = rf - 128`, `audioDb = audio - 120`; audio older than 3 s reads as `null`. `channels()` always returns `channelCount` entries.
- Produces in `test/fake-shure.ts`: `startFakeShure(port = 0, channels = 2): Promise<{ port: number; received: string[]; sample(ch, ant, rf, audio): void; raw(s: string): void; close(): void }>` (TCP; answers GETs from a small state table, accepts `SET n AUDIO_MUTE ON|OFF` and echoes a `REP`).

- [ ] **Step 1: Failing tests** (`test/wireless.test.ts`): `parseFrames('< REP 1 BATT_BARS 004 >< REP 2 CHAN_NAME {Lapel Dana} >')` gives two frames, second `args[0] === 'Lapel Dana'`; a frame split across two calls (rest carried) parses once complete; junk before `<` and between frames is dropped; `buildGet(1,'CHAN_NAME') === '< GET 1 CHAN_NAME >'`, `buildSet(2,'AUDIO_MUTE','ON') === '< SET 2 AUDIO_MUTE ON >'`. Driver vs fake: after `connect()` status `connected` and the fake `received` includes `< GET 1 BATT_BARS >` and `< GET 2 CHAN_NAME >`; fake replies populate `channels()` name and `battBars`; `battBars` 255 → `null`; `fake.sample(1,'A',100,90)` gives `rfDbm -28`, `audioDb -30`, antenna `A`; with an injected clock 4 s later `audioDb` is `null`; `fake.raw('garbage <')` then a good `REP` still parses; `setMute(1,true)` sends `< SET 1 AUDIO_MUTE ON >` and the `REP` reply flips `muted`; `setMute(0,true)`, `(3,true)` return `{ok:false}`; before connect `setMute(1,true)` is `{ok:false}`; after `fake.close()` status leaves `connected`.
- [ ] **Step 2: Run** `npm test` → fails (modules missing).
- [ ] **Step 3: Implement** per Interfaces; reconnect every 3 s like `ViscaIpCamera`; ignore unknown keys and unparsable numbers.
- [ ] **Step 4: Run** → pass. **Commit** "Shure command-string driver and fake receiver".

### Task 2: `WirelessControl` and wireless config

**Files:** Modify `src/wireless/wireless.ts`, `src/room/config.ts`; Test `test/wireless.test.ts`.

**Interfaces:**
- Consumes: Task 1 `WirelessDriver`, `ShureReceiver`.
- Produces: `RoomConfig.wireless: { driver: string; dryRun: boolean; receivers: { id: string; label: string; host: string; port: number; channels: number }[] }` (defaults: driver `shure-cmd`, dryRun true, receivers `[]`; env `WIRELESS_DRY_RUN=0`; receiver `port` default 2202, `channels` default 2, ids must match `/^[a-z0-9_-]{1,20}$/i` or the receiver is dropped with a log line); `createWirelessDrivers(cfg, log): WirelessDriver[]` (unknown driver name → `[]`, receivers with empty host skipped); `class WirelessControl { constructor(drivers: WirelessDriver[], opts: { dryRun: boolean; log: (m: string) => void }); get dryRun(); mute(rx: string, ch: number, on: boolean): Result & { dryRun?: boolean }; state(): { receivers: { id: string; status: WirelessStatus; channels: WirelessChannel[] }[]; worst: 'ok' | 'warn' | 'bad' | 'none' }; connect(): void; close(): void }`. `worst`: `bad` when any receiver is not connected or any channel's `battBars <= 1`; `warn` when any `battBars === 2`; `none` with no receivers; else `ok`.

- [ ] **Step 1: Failing tests** with stub drivers: `mute('rx9',1,true)` → `{ok:false}` unknown receiver; `mute('rx1', 1.5, true)`, `mute('rx1', 'x' as any, true)` refused; dry run returns `{ok:true, dryRun:true}` and the stub is untouched; live calls `setMute`; `state().worst` for the cases above; `loadRoom` defaults (`wireless.receivers` is `[]`, `dryRun` true, `WIRELESS_DRY_RUN=0` → false); a config receiver with id `"a b"` is dropped; `createWirelessDrivers` with a bad driver name returns `[]`.
- [ ] **Step 2: Run** → fails. **Step 3: Implement. Step 4: Run** → pass. **Commit** "WirelessControl and wireless config".

### Task 3: Room wiring and HTTP API

**Files:** Modify `src/room/room.ts`, `src/server/http.ts`, `src/room/config.ts` (`saveAddresses` accepts `wirelessHosts?: Record<string, string>`), Test `test/wireless.test.ts`.

**Interfaces:**
- Consumes: Task 2.
- Produces: `Room.wireless: WirelessControl` (`connect()` in `Room.start()`, `close()` in `Room.stop()`); one device row per receiver: id `wireless-<rxId>`, kind `wireless`, label from config, address `host:port`, status from the driver, `editable: true`; with no receivers, the existing single `wireless` placeholder row stays; `Room.state().wireless = WirelessControl.state() & { dryRun }`; `GET /api/wireless` → `{ ...state, control }`; `POST /api/wireless/:rx/:ch/mute/(on|off)`; wireless driver `change` events trigger `pushRoom`; `/api/devices/save` accepts `wirelessHosts: { [rxId]: host }`, written to the matching receiver's `host` in room.json (unknown id → `{ok:false}`; host with spaces or slashes refused).

- [ ] **Step 1: Failing tests** (HTTP harness from `test/camera.test.ts`; stub drivers injected through `(room as any).wireless`): `GET /api/wireless` with no receivers is `{ receivers: [], worst: 'none', ... }`; with a stub receiver shows its channels; `POST .../mute/on` dry run → `{ok:true, dryRun:true}`, live → stub got `setMute(1,true)`; unknown receiver or channel → `ok:false`; watch-only `Access` → 403; `/api/devices` lists `wireless-rx1` for a configured receiver and a single `wireless` row for none; saving `wirelessHosts` updates room.json and keeps other receiver fields; a bad id returns `ok:false`.
- [ ] **Step 2: Run** → fails. **Step 3: Implement. Step 4: Run** → pass. **Commit** "Wireless room wiring and API".

### Task 4: `/wireless` page, operator pill, Devices rows

**Files:** Create `public/wireless.html`; Modify `src/server/http.ts` (`PAGES`, `ADVANCED_PAGES`), `public/index.html` (Wireless link in Advanced, status pill), `public/devices.html` (receiver rows editable host, save sends `wirelessHosts`); Test `test/mode.test.ts`.

- [ ] **Step 1: Failing test:** Simple mode `GET /wireless` → 302 to `/`; Advanced → 200; `GET /api/wireless` 200 in both.
- [ ] **Step 2: Run** → fails. **Step 3: Implement.** `/wireless` page: one card per receiver (name, status, DRY RUN tag), one strip per channel: name, battery (5 bars, "unknown"), RF dBm with antenna letter, an audio meter bar (empty with "no signal" when null), Mute button (lit when muted; disabled without control). Operator page: a Wireless pill (hidden with no receivers; ok/warn/bad from `worst`; text "Wireless OK / battery low / check") and a link in Advanced. **Step 4: Run** `npm test` → pass; screenshot `/wireless` against the fake receiver and look. **Commit** "Wireless page, pill and Devices rows".

### Task 5: Simulator, KGO config, docs

**Files:** Create `sim/fake-shure.mjs`, `app/WIRELESS.md`; Modify `room.kgo.json`, `sim/README.md`, `sim/start-home.cmd`, `docs/kgo-setup.md`, `app/README.md`, `test/kgo.test.ts`; version `0.6.0`.

- [ ] **Step 1: Failing test** (`kgo.test.ts`): `room.kgo.json` has `wireless.driver === 'shure-cmd'`, `wireless.dryRun === true` and two receivers `rx1`, `rx2` on `127.0.0.1` with ports `2202` and `2203`, 2 channels each.
- [ ] **Step 2: Run** → fails. **Step 3: Implement.** `fake-shure.mjs` (`--port 2202 --channels 2`): speaks the same strings as `test/fake-shure.ts`, with talking audio levels, one low battery, RF wandering, honours mute. `WIRELESS.md`: table of every string used, status "unconfirmed on real SLX-D", how to add a driver, Dante note (same VLAN, routing recorded not controlled). Docs and start script updated.
- [ ] **Step 4: Run** `npm test` → pass; run app + fake receivers, open `/wireless`, mute a channel with `WIRELESS_DRY_RUN=0`, see it in the fake's log. **Commit** "Fake Shure, KGO wireless config, docs".
