# Auto-mix controller for the Mackie DLZ Creator (standalone app, optional Claude layer)

Research and plan, Dec 17 2026. Nothing here has been run against a mixer yet.

## Bottom line

- **Yes, it can be controlled over the network.** The DLZ Creator's own Node server listens on port 80 and speaks Socket.IO (v4 server that also accepts EIO3 clients). No login. Every mixer setting is one key in a flat key/value state (~3,650–3,800 keys) that you can read in full and write one key at a time. This is the same channel the mixer's own UI processes use, so there's nothing to install on the mixer.
- **Almost everything is controllable**: faders, mutes, solo, pan, preamp gain, phantom, EQ, gate, comp, de-esser, aux/headphone sends, FX, AutoMix on/off with per-mic assign and weight, auto gain, mix-minus, snapshots, presets, record/player transport, sample pads, NDI settings.
- **Meters very likely exist on the wire** (a `VU` message, 3 taps per strip: pre-gain, post-gain, post-fader), but no public client has confirmed that a LAN client receives them. That's the one thing to prove first, because a level-driven loop needs it.
- **Don't rebuild gain-sharing over the network.** The DLZ already does sample-accurate gain-sharing in its DSP (AutoMix, mics only, High/Med/Low weights). Network fader writes are ~10–20/s and would zipper. The useful build is a slower "producer" loop plus Claude on top.
- **No AI needed for the core.** The mixer control layer and the auto-mix loop are plain deterministic code that runs on the LAN with no internet. Build that as a standalone app (section 3b); Claude is an optional layer on the same API.
- **First step**: run the read-only probe (`probe/dlz-probe.mjs`) against the mixer for 30 s. It tells you the firmware build, saves a full state snapshot, and shows whether meter frames reach a LAN client.

## 1. Control protocol (what the code shows)

Sources: Bitfocus Companion module v1.2 (`bitfocus/companion-module-mackie-dlzcreator`, TypeScript, verified read-only against DLZ Creator build 1731) and the DLZ Creator Modded reverse-engineering notes (`Oulsen/DLZ-Creator-Modded`, notes/architecture.md, components/node-backend.md, components/mixergraph.md).

| Item | Detail |
|---|---|
| Transport | Socket.IO over WebSocket, `http://<ip>:80`, event name `message`. Also a raw TCP port **89** with newline-delimited JSON (same messages), bound to all interfaces. |
| Auth | None. Anyone on the subnet can control the mixer, format the SD card, or factory reset it. |
| Read state | Send `{cmd:"INIT", id:n}` → reply `{cmd:"INIT", id:n, data:{...all keys}}`. After that the hub pushes `{key: value}` to every client on any change (it broadcasts to all clients, so Companion, the mixer screen and your service all stay in sync). |
| Write state | Send `{"i.0.mute": 1}` (one or more keys). Hub stores, applies, rebroadcasts. Invalid keys are ignored silently, so read back. |
| Commands | `{cmd, id, args}`: `SNAP_LIST/SAVE/LOAD`, `PRESET_*`, `REC_START/STOP`, `MEDIA_*`, `PADPRSD`, `ALT`, `AUTO_GAIN_STOP`, `NDI_*`, plus dangerous ones (`FORMAT_SD`, `FORMAT_USB`, `FACTORY_RESET`, `FIRMWARE_UPDATE`). |
| Key scheme | `i.N` mic inputs, `p.N` players (stereo strips), `v.N` virtual (XS only), `s` samples bus, `m` master, `a.N` headphone mixes, `f.N` FX returns (0 delay, 1 reverb), `settings.*`. Per strip: `mix pan mute solo gain phantom eq.* gate.* comp.* ds.* aux.N.value fx.N.value`. |
| Units on the wire | Real units: fader `mix` in dB (−96…+10), preamp `gain` 0–80 dB integer, EQ in dB/Hz, dynamics in dB/ms/ratio. (The mixer's UI uses 0–1 internally and converts; older docs that say "0.0–1.0" are describing the UI, not the wire.) |
| AutoMix keys | `amix` (global on/off), `i.N.amix` (mic assigned), `i.N.amixweight` (priority). Mics only. |
| Auto gain | `i.N.autogain = 1` starts it; `AUTO_GAIN_DONE` pushed when finished; `AUTO_GAIN_STOP` cancels. |
| Meters | `VU` message relayed from the DSP. Per strip type it carries `<type>.pre`, `.gain`, `.post` as base64, one byte per channel; level = byte/254 on an 80 dB scale (1.0 = 0 dBFS, so dBFS = (v − 1) × 80). Master `m.post` is taken **before** the master fader. The on-board UI draws them ~30 Hz. |
| Rate | Community guidance: ≤20 writes/s per key. Companion coalesces writes and re-reads state 150 ms after a write. |

**Firmware**: everything above is from build 1731 (firmware 1.2.0). A newer build (1794) exists in the wild and isn't covered by the mod's notes. Check Settings → About on the mixer.

**DLZ Creator vs XS** (same protocol): Creator has 4 mic inputs, 3 stereo players, 4 headphone mixes, no virtual strips. XS has 2 mics, 2 players, 2 headphone mixes, 2 virtual strips. For you, AutoMix covers 4 mics.

## 2. What the DLZ already automates

From the DLZ Creator Owner's Manual v1.2 and the mixer graph notes:

- **AutoMix (Mix Agent)**: gain-sharing across assigned mic channels, each with High/Medium/Low weight. Runs in the DSP, so it reacts in milliseconds. Global switch plus per-mic assign.
- **Auto gain**: "Set Level Automatically" per mic. Holds the preamp at 10 dB while measuring, then sets gain with a −3 dB target offset.
- **Ducking**: pads can be set to duck mode (AutoDuck reads a per-group "above threshold" flag from a source).
- **Fade in/out, censor bleep, "locals only"** (intercom/mix-minus matrix) on pads.
- **NDI**: audio out over Ethernet (10/100). `settings.ndi.mode` 1 mono, 2 stereo, **3 per-strip outputs** (pairs 1-2 … 11-12). One NDI receive source.
- **USB**: 14 out × 4 in.

So the design should *drive* these, not duplicate them.

## 3. Architecture

```
          LAN (isolated VLAN, mixer on a static IP)
┌──────────────┐  Socket.IO :80   ┌────────────────────────────────────────┐
│ DLZ Creator  │◄────────────────►│ dlz-bridge (Node 22 / TS, always on)   │
│  (hub +DSP)  │  state + VU      │  • state mirror (INIT + deltas)        │
│              │                  │  • meter decoder, rolling stats        │
│  NDI out ────┼──(fallback)─────►│  • write queue: allow-list, clamps,    │
└──────────────┘                  │    rate limit, read-back check         │
                                  │  • producer loop (deterministic)       │
                                  │  • MCP server (stdio or HTTP)          │
                                  └───────────────▲────────────────────────┘
                                                  │ MCP tools
                                         Claude (supervisor)
                                 natural language, show logic, scenes
```

**Three layers, three speeds:**

1. **DSP (milliseconds)**: the DLZ's own AutoMix does mic gain-sharing. The bridge only sets which mics are assigned and their weights.
2. **Producer loop (0.5–5 s, deterministic, in the bridge)**: needs meter readback.
   - Voice balance: compare each mic's long-term post-gain level (speech-gated) and nudge its fader by ≤0.5 dB steps so hosts and guests sit at the same loudness.
   - Bed ducking: when any mic is active, ride the music/player strip down by a set depth with attack/release; back up after a hold time.
   - Output loudness: approximate short-term loudness on `m.post` (pre-master-fader) and trim the master fader toward a target, with a ceiling.
   - Clip guard: if `i.N.pre`/`.gain` sits near 0 dBFS, drop preamp gain 2–3 dB and log it.
   - Mic-off-for-a-while: optional mute or weight change for a seat nobody's using.
3. **Claude (seconds to minutes, via MCP)**: sets policy, not samples.
   - "Guest 2 is quiet, bring them up a bit", "we're going to break, bring the bed up", "save this as the Tuesday show".
   - Sets the loop's targets (duck depth, loudness target, who's host), AutoMix weights, scene recall, record start/stop.
   - Reads a summary (levels over the last N seconds, what the loop changed, clips) rather than raw meters.

**If meters are not readable from the LAN**: switch NDI to per-strip mode (`settings.ndi.mode = 3`) and have the bridge receive the NDI audio (NDI SDK, or ffmpeg built with NDI) and compute RMS/loudness per strip itself. More CPU and a few frames more latency, still fine for a 0.5 s loop. Without either, only open-loop control is possible (Claude moves faders by request, AutoMix does the rest).

## 3b. Standalone app option (no AI, LAN only)

Everything in layers 1 and 2 above runs with no AI and no internet. So the plan is: **build the standalone app first, and add Claude later as an optional plug-in.**

**What the standalone app is**

- One Node 22 / TS service on a box on the mixer's VLAN (NUC, Pi 5, or Docker on the NAS). No cloud calls, no accounts.
- **Mixer layer** (shared): state mirror, meter decoder, guarded write queue (allow-list, clamps, rate limit, read-back).
- **Auto-mix engine** (shared): the deterministic producer loop from layer 2: bed ducking, voice balance, loudness target, clip guard, operator-override back-off.
- **Show profiles** in JSON: which mic is host/guest, AutoMix weights, duck depth and timing, loudness target, which snapshot to recall. Switch profiles from the UI or a button.
- **Local web UI** served by the app (phone, tablet, laptop): per-strip meters, what the loop changed and why, profile picker, big "auto off" and per-channel "hands off" toggles.
- **Control endpoints** for your existing gear: a small HTTP and/or OSC API (`/profile/tuesday`, `/auto/off`, `/bed/up`) so Bitfocus Companion and the Stream Decks can drive it with Companion's generic HTTP/OSC modules.
- Logs every automatic change to a file for review after the show.

**What you give up without Claude**: plain-language requests ("guest 2 is quiet") and improvised show logic. Those become buttons, profiles and rules you set ahead of time.

**Companion alone isn't enough** for auto-mixing: the Companion DLZ module exposes no meters, so it can't react to levels. It's still a good front end for the app's API.

**Comparison**

| | Standalone app | Claude-supervised |
|---|---|---|
| Runs with no internet | Yes | Mixer keeps working; Claude layer needs internet (loop still runs) |
| Fast mixing (DSP AutoMix) | Same | Same |
| Level-driven loop | Same code | Same code |
| How you steer it | Profiles, web UI, Companion/Stream Deck | All of that plus plain-language requests |
| Predictability | Fully deterministic | Loop deterministic; Claude only changes policy within guarded limits |
| Extra cost/ops | None | API usage, an MCP client on the LAN |

**Shared vs added**

- Shared core: mixer layer, meter decoder, write guard, auto-mix engine, profiles, internal API.
- Standalone adds: web UI, HTTP/OSC endpoints.
- Claude adds: an MCP adapter (section 4) that calls the same internal API. Unplugging it changes nothing else.

## 4. MCP tool surface (first cut, optional Claude layer)

| Tool | Notes |
|---|---|
| `get_mixer_state(channels?)` | Names, fader dB, mute, gain, AutoMix assign/weight, recording state. |
| `get_levels(window_s)` | Per strip: avg/peak dBFS, % time active, clip count. |
| `set_fader(channel, db \| delta_db)` | Clamped to −96…+6 dB, max step 6 dB per call. |
| `set_mute(channel, on)` | |
| `set_automix(enabled, assignments{mic: weight})` | |
| `run_auto_gain(mic)` | Waits for `AUTO_GAIN_DONE`. |
| `set_loop_policy({duck_db, loudness_target, hosts[], …})` | Changes the producer loop, not the mixer. |
| `recall_snapshot(name)` / `save_snapshot(name)` | Save asks for confirmation. |
| `transport(record \| stop)` | |

**Never exposed**: `FORMAT_*`, `FACTORY_RESET`, `FIRMWARE_UPDATE`, `*_DELETE`, Bluetooth pairing, `settings.*` except NDI. The write queue enforces an allow-list of key patterns, so a confused prompt can't reach those.

## 5. Stack

- Node 22 + TypeScript, ESM (same as the Companion module and your other Node projects).
- `socket.io-client` 4.x (the hub accepts v4 clients).
- `@modelcontextprotocol/sdk` + `zod` for the MCP server.
- Optional: a small web page for the loop's status and a big "auto off" button.
- Runs on any always-on box on the same subnet (NUC, Pi 5, or the NAS in Docker). Coexists with Companion: the hub broadcasts to every client.
- Reuse from the Companion module (MIT): `state.ts` (INIT handling, model detection), `utils.ts` (dB/fader conversions), and its write-then-read-back pattern.

## 6. Prototype plan

1. **Probe (read-only, ~30 min)**: `cd probe && npm install && node dlz-probe.mjs <mixer-ip> 30`. Confirms build, key names (`amixweight` values), and whether VU frames arrive and at what rate. Saves `dlz-init-snapshot.json`.
2. **Bridge skeleton**: state mirror + write queue + one write on an unused channel (mute toggle) with read-back. Measure write→echo latency.
3. **Producer loop v1 in the standalone app**: bed ducking and voice balance only, behind an on/off key, logging every change. Test with recorded voices played into mics.
4. **Local web UI and HTTP/OSC endpoints**, so Companion and the Stream Decks can switch profiles and turn auto off.
5. **Loudness target, clip guard and show profiles.**
6. **Optional: MCP adapter** for Claude on top of the same API.

## 7. Risks and unknowns

- **No auth on port 80/89.** Put the mixer on an isolated VLAN; don't expose it beyond the control box.
- **Meter delivery to LAN clients unproven** (step 1 answers it). The VU envelope shape is also unconfirmed; the probe logs the first frame raw.
- **Firmware drift**: a Mackie update could rename keys; the bridge should validate keys against the INIT snapshot at startup.
- **Write latency and smoothing**: unknown whether the DSP ramps fader changes. Keep loop steps small (≤0.5 dB) until measured.
- **Fighting the operator**: if someone moves a fader on the surface, the loop should back off on that channel for a while (the hub echoes the change, so it's detectable).

## Sources

- Bitfocus Companion module: https://github.com/bitfocus/companion-module-mackie-dlzcreator (src/connection.ts, src/state.ts, src/actions.ts, companion/HELP.md, HISTORY.md)
- DLZ Creator Modded reverse-engineering notes: https://github.com/Oulsen/DLZ-Creator-Modded (notes/architecture.md, notes/components/node-backend.md, notes/components/mixergraph.md)
- Earlier community module and protocol notes (partly outdated, used only to cross-check): https://github.com/DSorlov/dlz-creator-companion
- DLZ Creator Owner's Manual v1.2: https://mackie.com/img/file_resources/DLZ%20CREATOR%20OM1.2.pdf

## Update: app skeleton built (Dec 17)

The standalone app is in `app/` (also `dlz-automix-app.zip`): mixer layer, auto-mix loop, web page and HTTP API, a fake mixer for testing, and the optional Claude MCP module in `app/optional/mcp`. It starts in dry-run mode. See `app/README.md`.

## Dec 17 additions (from AC on a call)

### No demo mode in the app
- The app stays production-only: no demo flag, no simulated code path.
- Home testing uses a separate simulator the app talks to unchanged:
  - Fake DLZ: a standalone Socket.IO server built from the test fake mixer. It generates mic levels and talker changes. Point the app at its address.
  - Fake cameras: test-pattern or video-file sources published as NDI, for previews.
- Deleting the simulator folder changes nothing in the app.

### Remote monitoring
- The server listens on the LAN, not only on localhost.
- Other devices get a read-only monitor view by default: meters, current talker, camera previews, status lights, output state.
- Control from other devices only when turned on (a setting or PIN).

### Outputs (OBS does all encoding)
- Zoom/Teams: OBS Virtual Camera, with a mix-minus from the DLZ.
- In-building screens: NDI out via the OBS NDI plugin.
- Public stream: OBS stream output; Multiple RTMP Outputs plugin for more than one destination.
- The app starts and stops each output and shows live/off on the monitor page through obs-websocket. No encoding in the app.
- At home, OBS runs against the simulator and test-pattern sources.
- In-house streaming platform (4th output): SRT push from OBS. Destination address is set later in config (not known yet). OBS has one main stream output, so with the public stream also running, one of the two goes out through the Multiple RTMP Outputs plugin, which also takes srt:// addresses. Same live/off light and start/stop on the monitor page as the other outputs.
