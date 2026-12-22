# Bolin N2-220X API notes

Source: https://bolintechnology.com/api-support-models/n2-220x (Bolin API protocol v2.0, published 1 Aug 2025). Fetched 2026-12-19.

**HTTP + JSON, not VISCA.** Every call is `POST http://<ip>:<http-port>/apiv2/<area>` with a JSON body `{"Cmd","Version":"2.00.000","Content":{...}}`. Reply is `{"Cmd":"Asw...","Content":{"Status":0,...}}`; `Status` 0 = success (other codes listed on the page, e.g. 36 auth failed, 37 not logged in, 111 device busy, 155 wrong password).

## Login (`/apiv2/login`)
- `ReqHttpLogin` with `LoginInfo {Username, Salt (32 random chars), Sign}`.
- `Sign = MD5( UPPERCASE( sha256(password) + Salt ) )` (wording on the page; confirm against the real camera, hex case of the sha256 especially).
- Reply carries `Token.Value`. Later calls send header `Cookie: Username=admin;Token=<value>`. Token slides, expires after 6 hours idle: re-login on `Status` 36/37.

## PTZ (`/apiv2/ptzctrl`)
| Need | Cmd | Content |
|---|---|---|
| Move | `ReqSetPTZFMove` | `PTZFMoveInfo {Mode:1, SuperfineSpeed:1-255, Direction: Up/Down/Left/Right/LeftUp/RightUp/LeftDown/RightDown/Stop}` (Mode 0 standard 1-24, 2 separate pan/tilt speeds) |
| Zoom | `ReqSetPTZFZoom` | `PTZFZoomInfo {Speed:1-8, Direction: Wide/Tele/Stop}` |
| Focus | `ReqSetPTZFFocus` | `PTZFFocusInfo {Speed:1-8, Direction: Near/Far/Stop/Manual/Auto}` |
| Home | `ReqGoHome` | `GoHomeInfo {Action:"GoHome"}` |
| Preset recall/save/delete | `ReqSetPTZFPreset` | `PresetInfo {Action: Call/Set/Delete, Number:1-255, Name}` |
| Preset speed | `ReqSetPTZFPresetSpeed` | `PTZFPresetSpeed {PresetSpeed:0-5, PresetZoomSpeed:0-7}` |
| Read position | `ReqGetPTZFPosition` | pan -170..170, tilt -30..90, zoom 0..16384 |
| Go to position | `ReqSetPTZFPosition` | `PTZFPosition {PanPosition, TiltPosition, ZoomPosition, PanTiltSpeed, ZoomSpeed}` |

Also available: exposure, white balance, image, NDI (`ReqGet/SetNDIInfo`), SRT, RTMP, RTSP, encode, snapshot, cruise, scanning, power-on action, limits.

## Measured on a real N2-210XW (firmware 1.04.017)
- **Tilt sign differs between read and set.** `ReqGetPTZFPosition` reports tilt with the opposite sign to the one `ReqSetPTZFPosition` takes. Read tilt 16.83, then set tilt 16.83: the camera ended at read tilt -16.82 (it flipped). Setting -16.83 put it back at 16.82. Pan and zoom round-trip (within about 0.02 and 2).
- The `bolin-http` driver flips the sign once, when it reads the position, so `goto(position())` lands where it was. Moving Up lowers the raw read tilt, so after the flip Up raises the number.
- Unconfirmed: whether this is the camera's mounting or flip setting, or its API on every N2 model.
- Login worked first time with `Sign = MD5(UPPERCASE(sha256(password) + Salt))` and a lowercase hex sha256, the way `loginSign` computes it.

## Fit with room control
Maps one-to-one onto the `CameraDriver` interface (move/zoom/focus/autoFocus/home/recallPreset/savePreset). Plan: new driver `bolin-http` beside `visca-ip`; no other code changes. Not yet verified on a real camera.

## Advanced controls (built)
The `bolin-http` driver exposes an optional `advanced` interface. Groups: Exposure, White balance, Gamma/WDR, Picture (image area), Preset speed (ptzctrl), NDI, SRT, RTMP, RTSP (av area). Field types, ranges and option lists come from the camera's own `ReqGetImageCapabilities`/`ReqGetAVStreamCapabilities`; fields without a capability entry are inferred from the value. Lists (SRT/RTMP/RTSP) are written one channel at a time. Also: live position, go to position, preset names read from the camera (`ReqGetPTZFPreset`) and sent on save. The page shows this only in Advanced mode with control; reads need control because they include stream keys and passphrases. Unconfirmed on a real camera: the exact set payload shapes (we send changed fields only; lists as a one-row array).
