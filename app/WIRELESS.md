# Wireless receivers

The app talks to wireless-mic receivers through the `WirelessDriver` interface (`src/wireless/wireless.ts`), one driver instance per receiver. The only driver today is `shure-cmd` (`src/wireless/shure.ts`): Shure's ASCII command strings over TCP port 2202, written for the SLX-D family (exact part numbers still to confirm; the plan is Dante-capable SLX-D receivers, two channels each). **Every string below is unconfirmed on real hardware.** Writes (mute) start in dry run: `wireless.dryRun` / `WIRELESS_DRY_RUN=0` to send. Reading is always live.

| What | String | Status |
|---|---|---|
| Meter rate (every 500 ms) | `< SET 0 METER_RATE 00500 >` | unconfirmed |
| Channel name | `< GET n CHAN_NAME >` -> `< REP n CHAN_NAME {name} >` | unconfirmed |
| Mute state | `< GET n AUDIO_MUTE >` -> `< REP n AUDIO_MUTE ON\|OFF >` | unconfirmed |
| Mute | `< SET n AUDIO_MUTE ON\|OFF >` | unconfirmed |
| Battery bars (0-5, 255 = unknown), re-read every 30 s | `< GET n BATT_BARS >` -> `< REP n BATT_BARS 004 >` | unconfirmed |
| Meter sample: antenna (AX / XB / AB / XX), RF level, audio level | `< SAMPLE n ALL AX 100 090 >` | unconfirmed |

Conversions: RF dBm = level - 128, audio dB = level - 120. A channel with no sample for 3 s shows "no signal" rather than the last number.

## Settings (room.json `wireless`)
`driver` (`shure-cmd`), `dryRun` (true) and `receivers`: a list of `{ id, label, host, port (2202), channels (2) }`. Ids use letters, digits, `-` and `_`. Hosts can be edited on the Devices page (restart to apply); adding a receiver means adding an entry to room.json.

## Using it
Page `/wireless` (Advanced mode): battery, RF, level and a Mute button per channel. The operator page shows a Wireless pill (OK / battery low / check) when receivers are configured. API: see the header of `src/server/http.ts`.

## Dante
The receivers' Dante audio shares the mixer's VLAN. The app does not route Dante audio: record the routing in the table in `docs/kgo-setup.md` and set it in Dante Controller.

## Adding another make or model
1. Implement `WirelessDriver` in a new file under `src/wireless/`.
2. Add its name to `createWirelessDrivers` in `src/wireless/wireless.ts`.
3. Write a simulator in `sim/` and tests against it (copy `test/fake-shure.ts` and the driver tests in `test/wireless.test.ts`).
4. Set `wireless.driver` in room.json.
