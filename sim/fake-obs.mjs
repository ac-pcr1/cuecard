/**
 * Fake OBS (obs-websocket v5, JSON) for home testing. NOT part of the app.
 * Use it when you don't want to run real OBS at home. With real OBS, skip this and
 * build the same scene names from OBS test sources instead (see README).
 *
 *   node fake-obs.mjs [--port 4455]
 *
 * No password. Scenes match the run-of-show templates. Program and preview screenshots
 * are generated pictures: the Holding, Slides, Presenter, Wide and Two-shot scenes look like a small
 * event (the camera scenes follow the fake Bolin camera's pan, tilt and zoom), and the other scenes are
 * test patterns (colour bars, scene name, running clock). Stream, virtual
 * camera and recording start and stop, and their state changes are announced like OBS does.
 */
import { WebSocketServer } from 'ws'

const i = process.argv.indexOf('--port')
const PORT = Number(i >= 0 ? process.argv[i + 1] : 4455)

const scenes = ['Holding', 'Presenter', 'Two-shot', 'Wide', 'Slides', 'Presenter + Zoom', 'Safe']
const inputs = ['Camera', 'Slides PC', 'Zoom window', 'DLZ audio (NDI)']
let program = 'Holding'
let preview = 'Presenter'
let studio = false
const outputs = { stream: false, virtualcam: false, record: false }
const startedAt = { stream: 0, virtualcam: 0, record: 0 }

const hue = (name) => [...name].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7)
function pattern(name, w = 480) {
  const h = Math.round((w * 9) / 16)
  const bars = ['#c0c0c0', '#c0c000', '#00c0c0', '#00c000', '#c000c0', '#c00000', '#0000c0']
  const t = new Date()
  const clock = t.toLocaleTimeString('en-US', { hour12: false })
  const x = ((t.getTime() / 20) % (w + 60)) - 60
  const cam = /presenter|two|wide/i.test(name) ? 'CAM 1 (sim)' : /slides/i.test(name) ? 'SLIDES (sim)' : /zoom/i.test(name) ? 'CAM 1 + ZOOM (sim)' : 'GRAPHIC (sim)'
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
${bars.map((c, k) => `<rect x="${(k * w) / 7}" y="0" width="${w / 7 + 1}" height="${h * 0.62}" fill="${c}"/>`).join('')}
<rect x="0" y="${h * 0.62}" width="${w}" height="${h * 0.38}" fill="hsl(${hue(name)},45%,22%)"/>
<rect x="${x}" y="${h * 0.62}" width="60" height="6" fill="#fff" opacity=".7"/>
<text x="${w / 2}" y="${h * 0.78}" font-family="Arial,sans-serif" font-size="${w / 16}" font-weight="bold" fill="#fff" text-anchor="middle">${name.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</text>
<text x="${w / 2}" y="${h * 0.92}" font-family="monospace" font-size="${w / 28}" fill="#ddd" text-anchor="middle">${cam}  ${clock}</text>
</svg>`
  return 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64')
}

// ---- Demo pictures --------------------------------------------------------------------------
// The scenes the demo shows use look like a small event instead of test bars: an animated holding
// slide, a slide deck that advances by itself, and a room (stage, host, presenter, lectern, demo
// table, audience) seen through the fake camera. The camera view follows where fake-bolin-http.mjs
// is pointing, so recalling a preset visibly pans, tilts and zooms the picture.
const uri = (svg) => 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64')
const CAMERA_URL = process.env.SIM_CAMERA_URL ?? 'http://127.0.0.1:8081'
let camPos = { pan: 0, tilt: 0, zoom: 0 }
setInterval(() => {
  fetch(CAMERA_URL + '/sim/position', { signal: AbortSignal.timeout(400) })
    .then((r) => r.json())
    .then((p) => { if (Number.isFinite(p.pan)) camPos = p })
    .catch(() => { /* no camera sim running: the view stays at home */ })
}, 250).unref()

// The room in world coordinates (2000 x 800). Camera pan 0 / tilt 0 looks at (1000, 400); one pan or
// tilt degree is 8 world units. The presets in demo/seed-camera.mjs are placed so each one frames its subject.
const ROOM = (() => {
  let seed = 11
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const person = (x, headY, shirt, hair) => `<g><rect x="${x - 34}" y="${headY + 30}" width="68" height="170" rx="16" fill="${shirt}"/><rect x="${x - 26}" y="${headY + 195}" width="22" height="90" fill="#1d2230"/><rect x="${x + 4}" y="${headY + 195}" width="22" height="90" fill="#1d2230"/><circle cx="${x}" cy="${headY}" r="28" fill="#d9a77d"/><path d="M${x - 29} ${headY - 4} A29 29 0 0 1 ${x + 29} ${headY - 4} Q${x} ${headY - 22} ${x - 29} ${headY - 4}Z" fill="${hair}"/></g>`
  let s = `<defs><linearGradient id="wall" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#12304a"/><stop offset="1" stop-color="#1f4d6e"/></linearGradient><linearGradient id="floor" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3b2e25"/><stop offset="1" stop-color="#17110d"/></linearGradient><radialGradient id="spot" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#fff3c4" stop-opacity=".38"/><stop offset="1" stop-color="#fff3c4" stop-opacity="0"/></radialGradient></defs>`
  s += `<rect width="2000" height="525" fill="url(#wall)"/><rect y="525" width="2000" height="275" fill="url(#floor)"/>`
  s += `<rect x="420" y="470" width="1500" height="62" fill="#54402f"/><rect x="420" y="470" width="1500" height="8" fill="#7b6046"/>`
  s += `<rect x="820" y="80" width="660" height="290" rx="6" fill="#0b1b2b" stroke="#2f6f96" stroke-width="6"/>`
  s += `<text x="1150" y="205" font-family="Arial,sans-serif" font-size="68" font-weight="bold" fill="#fff" text-anchor="middle">HARBOUR SUMMIT</text><text x="1150" y="262" font-family="Arial,sans-serif" font-size="30" fill="#7fc8ea" text-anchor="middle">Tidewater launch  -  2026</text>`
  s += [0, 1, 2, 3].map((k) => `<path d="M850 ${320 + k * 11} q70 -22 140 0 t140 0 t140 0 t140 0 t100 0" fill="none" stroke="#2f9bd1" stroke-width="3" opacity="${0.8 - k * 0.18}"/>`).join('')
  s += `<rect x="520" y="110" width="150" height="360" fill="#1d6f8f"/><text x="595" y="300" font-family="Arial,sans-serif" font-size="30" font-weight="bold" fill="#fff" text-anchor="middle" transform="rotate(-90 595 300)">TIDEWATER</text>`
  s += `<ellipse cx="1280" cy="470" rx="330" ry="330" fill="url(#spot)"/><ellipse cx="690" cy="470" rx="280" ry="300" fill="url(#spot)"/>`
  // host (camera preset 2 frames here), on the left, with a mic stand
  s += person(680, 345, '#7a2e3b', '#3a2517') + `<line x1="745" y1="360" x2="745" y2="520" stroke="#999" stroke-width="5"/><circle cx="745" cy="352" r="9" fill="#444"/>`
  // presenter (preset 3), behind the lectern (preset 4)
  s += person(1292, 322, '#264d7a', '#1b1b1f')
  s += `<polygon points="1180,380 1300,380 1316,562 1164,562" fill="#5d4232"/><rect x="1172" y="370" width="136" height="14" rx="3" fill="#8a6849"/><rect x="1205" y="352" width="56" height="18" rx="2" fill="#aeb4bd"/><path d="M1236 370 L1236 335 Q1236 322 1250 322" fill="none" stroke="#bbb" stroke-width="4"/><circle cx="1252" cy="322" r="6" fill="#333"/>`
  s += `<text x="1240" y="470" font-family="Arial,sans-serif" font-size="22" font-weight="bold" fill="#e9d9bd" text-anchor="middle">HARBOUR</text>`
  // demo table (preset 6) with a laptop
  s += `<rect x="1470" y="440" width="180" height="16" rx="3" fill="#6d5846"/><rect x="1485" y="456" width="10" height="70" fill="#4a3a2d"/><rect x="1625" y="456" width="10" height="70" fill="#4a3a2d"/><rect x="1520" y="430" width="80" height="10" fill="#9aa0a8"/><rect x="1527" y="388" width="66" height="42" rx="3" fill="#10202f"/><rect x="1532" y="393" width="56" height="32" fill="#1b6ca8"/><path d="M1536 418 l10 -8 l8 5 l12 -12 l16 10" fill="none" stroke="#bfe6fb" stroke-width="2"/>`
  // audience (preset 5) in rows from behind, front rows lower and larger
  for (let r = 0; r < 4; r++) {
    const y = 548 + r * 50, hr = 17 + r * 3
    for (let x = 250 + (r % 2) * 26 + rnd() * 10; x < 1760; x += 52 + rnd() * 10) {
      const hue = Math.floor(rnd() * 360), tone = 25 + Math.floor(rnd() * 30)
      s += `<ellipse cx="${x.toFixed(0)}" cy="${y + hr + 14}" rx="${hr + 12}" ry="${hr + 4}" fill="hsl(${hue},30%,${tone}%)"/><circle cx="${x.toFixed(0)}" cy="${y}" r="${hr}" fill="hsl(${20 + Math.floor(rnd() * 20)},${35 + Math.floor(rnd() * 20)}%,${30 + Math.floor(rnd() * 28)}%)"/>`
    }
  }
  return s
})()

function cameraView(name, w) {
  const h = Math.round((w * 9) / 16)
  const { pan, tilt, zoom } = camPos
  const scale = 1 + (zoom / 16384) * 3.5
  const vw = 1000 / scale, vh = (1000 * 9) / 16 / scale
  const vx = 1000 + pan * 8 - vw / 2, vy = 400 - tilt * 8 - vh / 2
  const clock = new Date().toLocaleTimeString('en-US', { hour12: false })
  const f = Math.max(9, Math.round(w / 38))
  return uri(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
<svg x="0" y="0" width="${w}" height="${h}" viewBox="${vx.toFixed(1)} ${vy.toFixed(1)} ${vw.toFixed(1)} ${vh.toFixed(1)}" preserveAspectRatio="xMidYMid slice">${ROOM}</svg>
<rect x="0" y="${h - f * 2.2}" width="${w}" height="${f * 2.2}" fill="#000" opacity=".55"/>
<text x="${f}" y="${h - f * 0.7}" font-family="monospace" font-size="${f}" fill="#9fe3a8">CAM 1 (sim)  P ${pan.toFixed(1)}  T ${tilt.toFixed(1)}  Z ${Math.round(zoom)}</text>
<text x="${w - f}" y="${h - f * 0.7}" font-family="monospace" font-size="${f}" fill="#ddd" text-anchor="end">${/camera/i.test(name) ? 'CAMERA' : name.toUpperCase()}  ${clock}</text>
</svg>`)
}

function slideView(w) {
  const h = Math.round((w * 9) / 16)
  const n = Math.floor(Date.now() / 8000) % 4
  const head = (t) => `<rect width="1280" height="110" fill="#12304a"/><text x="60" y="72" font-family="Arial,sans-serif" font-size="44" font-weight="bold" fill="#fff">${t}</text><rect x="60" y="640" width="1160" height="3" fill="#cfd8e0"/><text x="60" y="690" font-family="Arial,sans-serif" font-size="22" fill="#6b7a88">Tidewater  -  Harbour Summit 2026</text><text x="1220" y="690" font-family="Arial,sans-serif" font-size="22" fill="#6b7a88" text-anchor="end">${n + 1} / 4</text>`
  const body = [
    `<rect width="1280" height="720" fill="#12304a"/><rect y="470" width="1280" height="250" fill="#1d6f8f"/><text x="640" y="300" font-family="Arial,sans-serif" font-size="120" font-weight="bold" fill="#fff" text-anchor="middle">Tidewater</text><text x="640" y="380" font-family="Arial,sans-serif" font-size="44" fill="#9fd6ef" text-anchor="middle">Harbour logs, finally readable</text><text x="640" y="600" font-family="Arial,sans-serif" font-size="30" fill="#fff" text-anchor="middle">Harbour Summit 2026</text>`,
    head('The problem') + ['Logs scattered across five systems', 'Two days to answer a simple question', 'No one trusts the numbers'].map((t, k) => `<circle cx="100" cy="${230 + k * 120}" r="12" fill="#1d6f8f"/><text x="140" y="${243 + k * 120}" font-family="Arial,sans-serif" font-size="46" fill="#1b2733">${t}</text>`).join(''),
    head('Logs processed per week') + [120, 190, 250, 330, 430].map((v, k) => `<rect x="${160 + k * 200}" y="${600 - v}" width="130" height="${v}" fill="#1d6f8f"/><text x="${225 + k * 200}" y="${590 - v}" font-family="Arial,sans-serif" font-size="30" fill="#1b2733" text-anchor="middle">${v}k</text><text x="${225 + k * 200}" y="628" font-family="Arial,sans-serif" font-size="26" fill="#6b7a88" text-anchor="middle">W${k + 1}</text>`).join(''),
    `<rect width="1280" height="720" fill="#12304a"/><text x="640" y="330" font-family="Arial,sans-serif" font-size="110" font-weight="bold" fill="#fff" text-anchor="middle">Thank you</text><text x="640" y="430" font-family="Arial,sans-serif" font-size="46" fill="#9fd6ef" text-anchor="middle">Questions?</text><text x="640" y="600" font-family="Arial,sans-serif" font-size="30" fill="#fff" text-anchor="middle">hello@tidewater.example</text>`,
  ][n]
  return uri(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 1280 720"><rect width="1280" height="720" fill="${n === 0 || n === 3 ? '#12304a' : '#f4f7fa'}"/>${body}</svg>`)
}

function holdingView(w) {
  const h = Math.round((w * 9) / 16)
  const t = Date.now() / 1000
  const clock = new Date().toLocaleTimeString('en-US', { hour12: false })
  const waves = [0, 1, 2, 3, 4].map((k) => `<path d="M${-200 + ((t * (30 + k * 12)) % 200)} ${470 + k * 38} q50 -26 100 0 t100 0 t100 0 t100 0 t100 0 t100 0 t100 0 t100 0 t100 0 t100 0 t100 0 t100 0 t100 0 t100 0" fill="none" stroke="#2f9bd1" stroke-width="${4 - k * 0.5}" opacity="${0.85 - k * 0.14}"/>`).join('')
  return uri(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 1280 720"><defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0b1b2b"/><stop offset="1" stop-color="#16456a"/></linearGradient></defs><rect width="1280" height="720" fill="url(#bg)"/>${waves}<text x="640" y="260" font-family="Arial,sans-serif" font-size="108" font-weight="bold" fill="#fff" text-anchor="middle">HARBOUR SUMMIT</text><text x="640" y="340" font-family="Arial,sans-serif" font-size="44" fill="#9fd6ef" text-anchor="middle">We start shortly</text><text x="640" y="660" font-family="monospace" font-size="34" fill="#cfe9f7" text-anchor="middle">${clock}</text></svg>`)
}

const picture = (name, w) =>
  /^(presenter|two-shot|wide|camera)$/i.test(name) ? cameraView(name, w)
  : /^(slides|slides pc)$/i.test(name) ? slideView(w)
  : /^holding$/i.test(name) ? holdingView(w)
  : pattern(name, w)

const wss = new WebSocketServer({ port: PORT, host: process.env.SIM_HOST, handleProtocols: (p) => (p.has('obswebsocket.json') ? 'obswebsocket.json' : false) })
wss.on('error', (e) => { if (e.code === 'EADDRINUSE') { console.error(`Port ${PORT} is already in use. Is another copy of this sim running? Close it (or press q in its window), or pick another port.`); process.exit(1) } throw e })
wss.on('error', (e) => {
  if (e.code === 'EADDRINUSE') console.error(`\nPort ${PORT} is already in use, so something else (probably real OBS or another fake) is answering there. Nothing to do: the app will talk to that. Close it first if you want the fake.\n`)
  else console.error(e)
  process.exit(1)
})
const sockets = new Set()
const event = (eventType, eventData) => {
  for (const s of sockets) s.send(JSON.stringify({ op: 5, d: { eventType, eventIntent: 0, eventData } }))
}
const outState = (k) => ({ outputActive: outputs[k], outputDuration: outputs[k] ? Date.now() - startedAt[k] : 0, outputTimecode: '00:00:00.000', outputReconnecting: false, outputBytes: 0, outputSkippedFrames: 0, outputTotalFrames: 0 })
const setOut = (k, on) => {
  if (outputs[k] === on) return false
  outputs[k] = on
  startedAt[k] = Date.now()
  const ev = { stream: 'StreamStateChanged', virtualcam: 'VirtualcamStateChanged', record: 'RecordStateChanged' }[k]
  event(ev, { outputActive: on, outputState: on ? 'OBS_WEBSOCKET_OUTPUT_STARTED' : 'OBS_WEBSOCKET_OUTPUT_STOPPED' })
  console.log(`${k} ${on ? 'STARTED' : 'stopped'}`)
  return true
}

// plugin-style outputs (what DistroAV / an SRT plugin would register)
const plugin = { 'NDI Main Output': { kind: 'ndi_output', active: false }, 'SRT Output': { kind: 'srt_output', active: false } }
const sceneItems = { 'Presenter + Zoom': ['Camera', 'Zoom window'], 'Presenter': ['Camera'], 'Two-shot': ['Camera'], 'Wide': ['Camera'], 'Slides': ['Slides PC'], 'Holding': [], 'Safe': [] }
const kinds = {}
const muted = {}
const handlers = {
  GetSceneItemList: (d) => { if (!scenes.includes(d.sceneName)) throw 600; return { sceneItems: (sceneItems[d.sceneName] ?? []).map((sourceName, i) => ({ sourceName, sceneItemId: i + 1, isGroup: null })) } },
  GetInputList: () => ({ inputs: inputs.map((inputName) => ({ inputName, inputKind: kinds[inputName] ?? (/Slides PC|Zoom window/.test(inputName) ? 'window_capture' : 'sim'), unversionedInputKind: 'sim' })) }),
  GetInputKindList: () => ({ inputKinds: ['browser_source', 'text_gdiplus_v3', 'color_source_v3', 'window_capture', 'monitor_capture', 'dshow_input', 'ndi_source'] }),
  GetInputPropertiesListPropertyItems: (d) => {
    if (!inputs.includes(d.inputName)) throw 600
    const k = kinds[d.inputName]
    const items = { window_capture: [['[POWERPNT.EXE]: PowerPoint Slide Show - Gala.pptx', 'PowerPoint Slide Show - Gala.pptx:screenClass:POWERPNT.EXE'], ['Notepad', 'Untitled - Notepad:Notepad:notepad.exe']], monitor_capture: [['Display 1', '0'], ['Display 2', '1']], ndi_source: [['LAPTOP (NDI Screen Capture)', 'LAPTOP (NDI Screen Capture)']], dshow_input: [['USB Capture HDMI', 'USB Capture HDMI:abc']] }[k] || []
    const prop = { window_capture: 'window', monitor_capture: 'monitor_id', ndi_source: 'ndi_source_name', dshow_input: 'video_device_id' }[k]
    if (d.propertyName !== prop) throw 600
    return { propertyItems: items.map(([itemName, itemValue]) => ({ itemName, itemEnabled: true, itemValue })) }
  },
  RemoveInput: (d) => { const i = inputs.indexOf(d.inputName); if (i < 0) throw 600; inputs.splice(i, 1); delete kinds[d.inputName] },
  RemoveScene: (d) => { const i = scenes.indexOf(d.sceneName); if (i < 0) throw 600; scenes.splice(i, 1); event('SceneListChanged', {}) },
  CreateScene: (d) => { if (scenes.includes(d.sceneName)) throw 601; scenes.push(d.sceneName); event('SceneListChanged', {}) },
  CreateInput: (d) => { if (inputs.includes(d.inputName)) throw 601; if (!scenes.includes(d.sceneName)) throw 600; inputs.push(d.inputName); kinds[d.inputName] = d.inputKind },
  SetStreamServiceSettings: () => {},
  GetOutputList: () => ({ outputs: Object.entries(plugin).map(([outputName, p]) => ({ outputName, outputKind: p.kind, outputActive: p.active })) }),
  GetOutputStatus: (d) => { if (!plugin[d.outputName]) throw 600; return { outputActive: plugin[d.outputName].active } },
  StartOutput: (d) => { if (!plugin[d.outputName]) throw 600; plugin[d.outputName].active = true },
  StopOutput: (d) => { if (!plugin[d.outputName]) throw 600; plugin[d.outputName].active = false },
  GetVersion: () => ({ obsVersion: '31.0.0 (fake)', obsWebSocketVersion: '5.5.0', rpcVersion: 1, availableRequests: Object.keys(handlers), platform: 'sim' }),
  GetSceneList: () => ({ currentProgramSceneName: program, currentPreviewSceneName: preview, scenes: scenes.map((sceneName, sceneIndex) => ({ sceneName, sceneIndex })).reverse() }),
  GetCurrentProgramScene: () => ({ currentProgramSceneName: program, sceneName: program }),
  GetCurrentPreviewScene: () => ({ currentPreviewSceneName: preview, sceneName: preview }),
  SetCurrentProgramScene: (d) => {
    if (!scenes.includes(d.sceneName)) throw 600
    program = d.sceneName
    event('CurrentProgramSceneChanged', { sceneName: program })
    console.log(`program scene -> ${program}`)
  },
  GetMonitorList: () => ({ monitors: [{ monitorName: 'Sim display 1', monitorIndex: 0, monitorWidth: 1920, monitorHeight: 1080, monitorPositionX: 0, monitorPositionY: 0 }, { monitorName: 'Sim display 2', monitorIndex: 1, monitorWidth: 1920, monitorHeight: 1080, monitorPositionX: 1920, monitorPositionY: 0 }] }),
  OpenVideoMixProjector: (d) => { console.log(`projector ${d.videoMixType} on monitor ${d.monitorIndex}`) },
  SetInputSettings: (d) => { if (!inputs.includes(d.inputName)) throw 600; console.log(`input ${d.inputName} -> ${JSON.stringify(d.inputSettings)}`) },
  OpenSourceProjector: (d) => { if (!inputs.includes(d.sourceName) && !scenes.includes(d.sourceName)) throw 600; console.log(`source projector ${d.sourceName} on monitor ${d.monitorIndex}`) },
  GetStudioModeEnabled: () => ({ studioModeEnabled: studio }),
  SetStudioModeEnabled: (d) => { studio = !!d.studioModeEnabled; event('StudioModeStateChanged', { studioModeEnabled: studio }) },
  TriggerStudioModeTransition: () => {
    if (!studio) throw 506
    program = preview
    event('CurrentProgramSceneChanged', { sceneName: program })
    console.log(`transition -> program ${program}`)
  },
  SetCurrentPreviewScene: (d) => { if (!scenes.includes(d.sceneName)) throw 600; preview = d.sceneName; event('CurrentPreviewSceneChanged', { sceneName: preview }) },
  GetSourceActive: (d) => {
    if (!inputs.includes(d.sourceName) && !scenes.includes(d.sourceName)) throw 600
    const onAir = d.sourceName === 'Camera' ? /presenter|two|wide/i.test(program) : d.sourceName === program
    return { videoActive: onAir, videoShowing: true }
  },
  GetSourceScreenshot: (d) => {
    if (!inputs.includes(d.sourceName) && !scenes.includes(d.sourceName)) throw 600
    return { imageData: picture(d.sourceName, Math.min(960, Number(d.imageWidth) || 480)) }
  },
  GetStreamStatus: () => outState('stream'),
  // test hook, not a real OBS request: announce any output state, e.g. {kind:'stream', state:'RECONNECTING', active:true}
  SimOutputEvent: (d) => { const ev = { stream: 'StreamStateChanged', virtualcam: 'VirtualcamStateChanged', record: 'RecordStateChanged' }[d.kind]; event(ev, { outputActive: !!d.active, outputState: 'OBS_WEBSOCKET_OUTPUT_' + d.state }) },
  GetSpecialInputs: () => ({ desktop1: 'Desktop Audio', desktop2: null, mic1: null, mic2: null, mic3: null, mic4: null }),
  GetInputMute: (d) => ({ inputMuted: !!muted[d.inputName] }),
  SetInputMute: (d) => { muted[d.inputName] = !!d.inputMuted; console.log(`mute ${d.inputName} -> ${!!d.inputMuted}`) },
  StartStream: () => { if (!setOut('stream', true)) throw 500 },
  StopStream: () => { if (!setOut('stream', false)) throw 501 },
  GetVirtualCamStatus: () => ({ outputActive: outputs.virtualcam }),
  StartVirtualCam: () => { if (!setOut('virtualcam', true)) throw 500 },
  StopVirtualCam: () => { if (!setOut('virtualcam', false)) throw 501 },
  GetRecordStatus: () => ({ ...outState('record'), outputPaused: false }),
  StartRecord: () => { if (!setOut('record', true)) throw 500 },
  StopRecord: () => { if (!setOut('record', false)) throw 501 },
}

wss.on('connection', (ws) => {
  sockets.add(ws)
  console.log(`client connected (${sockets.size})`)
  ws.on('close', () => { sockets.delete(ws); console.log(`client left (${sockets.size})`) })
  ws.send(JSON.stringify({ op: 0, d: { obsWebSocketVersion: '5.5.0', rpcVersion: 1 } }))
  ws.on('message', (raw) => {
    let m
    try { m = JSON.parse(String(raw)) } catch { return }
    if (m.op === 1) return ws.send(JSON.stringify({ op: 2, d: { negotiatedRpcVersion: 1 } }))
    if (m.op === 3) return
    if (m.op !== 6) return
    const { requestType, requestId, requestData = {} } = m.d
    const reply = (requestStatus, responseData) => ws.send(JSON.stringify({ op: 7, d: { requestType, requestId, requestStatus, ...(responseData ? { responseData } : {}) } }))
    const h = handlers[requestType]
    if (!h) return reply({ result: false, code: 204, comment: 'not in fake OBS' })
    try {
      const data = h(requestData)
      reply({ result: true, code: 100 }, data)
    } catch (code) {
      reply({ result: false, code: typeof code === 'number' ? code : 0, comment: String(code) })
    }
  })
})

console.log(`Fake OBS (obs-websocket 5, no password) on ws://127.0.0.1:${PORT}`)
console.log(`Scenes: ${scenes.join(', ')}`)
