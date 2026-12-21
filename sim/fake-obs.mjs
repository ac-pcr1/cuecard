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
import { demoPicture, setTracking } from './demo-pictures.mjs'

const i = process.argv.indexOf('--port')
const PORT = Number(i >= 0 ? process.argv[i + 1] : 4455)

const scenes = ['Holding', 'Presenter', 'Two-shot', 'Wide', 'Slides', 'Presenter + Zoom', 'Safe']
const inputs = ['Camera', 'Slides PC', 'Zoom window', 'DLZ audio (NDI)']
let program = 'Holding'
let preview = 'Presenter'
let studio = false
let tracking = false
// the camera input is whatever the room calls it ("Camera", "Video Capture Device 2", ...)
const isCam = (n) => /^(camera|video capture device)/i.test(String(n))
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
  // face-tracking filter on the Camera input (state only; the pictures follow a face while it is on)
  GetSourceFilter: (d) => { if (!isCam(d.sourceName) || d.filterName !== 'Face Tracker') throw 600; return { filterEnabled: tracking, filterIndex: 0, filterKind: 'face_tracker_filter', filterSettings: {} } },
  SetSourceFilterEnabled: (d) => { if (!isCam(d.sourceName) || d.filterName !== 'Face Tracker') throw 600; tracking = !!d.filterEnabled; setTracking(tracking); console.log(`filter ${d.filterName} on ${d.sourceName} -> ${tracking ? 'on' : 'off'}`) },
  GetSourceActive: (d) => {
    if (!inputs.includes(d.sourceName) && !scenes.includes(d.sourceName)) throw 600
    const onAir = d.sourceName === 'Camera' ? /presenter|two|wide/i.test(program) : d.sourceName === program
    return { videoActive: onAir, videoShowing: true }
  },
  GetSourceScreenshot: (d) => {
    if (!inputs.includes(d.sourceName) && !scenes.includes(d.sourceName)) throw 600
    return { imageData: (demoPicture(d.sourceName, Math.min(960, Number(d.imageWidth) || 480)) ?? pattern(d.sourceName, Math.min(960, Number(d.imageWidth) || 480))) }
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
