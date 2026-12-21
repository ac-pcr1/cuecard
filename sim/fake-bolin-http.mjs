/**
 * Fake Bolin PTZ speaking the Bolin HTTP/JSON API v2 (login + /apiv2/ptzctrl). NOT part of the app.
 *
 *   node fake-bolin-http.mjs [--port 8081] [--password secret]
 *
 * Checks the salted login, then moves a pretend camera: position, zoom and 255 presets change,
 * and every command is printed with the current position.
 */
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'

const arg = (n, d) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : d }
const PORT = Number(arg('--port', 8081))
const PASSWORD = arg('--password', 'secret')
const cam = { pan: 0, tilt: 0, zoom: 0, dx: 0, dy: 0, dz: 0, speed: 0 }
const presets = {}
const names = {}
// Generic settings groups, same shapes the real camera documents.
const store = {
  ExposureInfo: { Mode: 0, Gain: 4, GainLimit: 61, ExCompLevel: 5, SmartExposure: false, ShutterSpeed: 9, Iris: 0 },
  WhiteBalanceInfo: { Mode: 0, WBSensitivity: 2, RGain: 46, BGain: 45, RTuning: 50, GTuning: 50, BTuning: 50, ColorTemperature: 5500 },
  GammaInfo: { Level: 0, Bright: 57, WDR: false, WDRLevel: 50 },
  PictureInfo: { '2DNR': 50, '3DNR': 50, Sharpness: 50, Hue: 50, Flip: false, Mirror: false, Contrast: 50, Saturation: 53 },
  PTZFPresetSpeed: { PresetZoomSpeed: 5, PresetSpeed: 5 },
  NDIInfo: { NDIEnable: true, NDISDKVer: 'NDI Version 6.2.0.0', NDIName: 'Bolin-N2-220X', NDIChnName: 'CAM_fake', NDIHX: 3, WebCtrl: true, MulticastEnable: false, GroupName: 'Public' },
  SRTInfo: [0, 1].map((c) => ({ Channel: c, Enable: false, Mode: 2, IPAddress: '', Port: 8001 + c, StreamID: `live/channel/${c}`, Latency: 50, OverheadBandwidth: 25, Encryption: 0, Passphrase: '' })),
  RTMPInfo: [0, 1].map((c) => ({ Channel: c, Enable: false, Port: 1935, VideoTagHeader: 0, Url: '', StreamKey: '' })),
  RTSPInfo: [0, 1].map((c) => ({ Channel: c, Enable: true, Port: 554, TransMode: 'TCP', MaxClientNum: 8, StreamKey: `media/video${c + 1}`, AuthEnable: false })),
}
const caps = {
  ExposureInfo: { Mode: { Type: 'enum', Data: [{ Value: 0, Description: 'Auto' }, { Value: 1, Description: 'Manual' }, { Value: 2, Description: 'ShutterPri' }, { Value: 3, Description: 'IrisPri' }] }, Gain: { Type: 'range', Readonly: true, Data: { Min: 1, Max: 255 } }, ExCompLevel: { Type: 'range', Data: { Min: -50, Max: 50 } }, SmartExposure: { Type: 'bool' } },
  WhiteBalanceInfo: { Mode: { Type: 'enum', Data: [{ Value: 0, Description: 'Auto' }, { Value: 1, Description: 'Indoor' }, { Value: 2, Description: 'Outdoor' }, { Value: 5, Description: 'User' }] }, RGain: { Type: 'range', Data: { Min: 0, Max: 100 } }, BGain: { Type: 'range', Data: { Min: 0, Max: 100 } } },
}
let token = ''
let target = null

setInterval(() => {
  if (target) {
    for (const k of ['pan', 'tilt', 'zoom']) cam[k] += Math.sign(target[k] - cam[k]) * Math.min(Math.abs(target[k] - cam[k]), k === 'zoom' ? 400 : 3)
    if (['pan', 'tilt', 'zoom'].every((k) => cam[k] === target[k])) target = null
    return
  }
  cam.pan = Math.max(-170, Math.min(170, cam.pan + cam.dx * cam.speed / 60))
  cam.tilt = Math.max(-30, Math.min(90, cam.tilt + cam.dy * cam.speed / 60))
  cam.zoom = Math.max(0, Math.min(16384, cam.zoom + cam.dz * 200))
}, 100)
const pos = () => `pan ${cam.pan.toFixed(1)} tilt ${cam.tilt.toFixed(1)} zoom ${Math.round(cam.zoom)}`

function handle(cmd, c) {
  if (cmd === 'ReqSetPTZFMove') {
    const m = c.PTZFMoveInfo; const d = m.Direction; target = null
    cam.dx = /Left/.test(d) ? -1 : /Right/.test(d) ? 1 : 0
    cam.dy = /Up/.test(d) ? 1 : /Down/.test(d) ? -1 : 0
    cam.speed = d === 'Stop' ? 0 : m.SuperfineSpeed
    console.log(`move ${d} speed ${m.SuperfineSpeed ?? '-'}`)
  } else if (cmd === 'ReqSetPTZFZoom') {
    const z = c.PTZFZoomInfo; cam.dz = z.Direction === 'Tele' ? 1 : z.Direction === 'Wide' ? -1 : 0
    console.log(`zoom ${z.Direction} speed ${z.Speed}`)
  } else if (cmd === 'ReqSetPTZFFocus') console.log(`focus ${c.PTZFFocusInfo.Direction}`)
  else if (cmd === 'ReqGoHome') { target = { pan: 0, tilt: 0, zoom: 0 }; cam.dx = cam.dy = cam.dz = 0; console.log('home') }
  else if (cmd === 'ReqSetPTZFPreset') {
    const p = c.PresetInfo
    if (p.Action === 'Set') { presets[p.Number] = { pan: cam.pan, tilt: cam.tilt, zoom: cam.zoom }; names[p.Number] = p.Name; console.log(`saved preset ${p.Number} "${p.Name}": ${pos()}`) }
    else if (p.Action === 'Delete') { delete presets[p.Number]; console.log(`deleted preset ${p.Number}`) }
    else if (presets[p.Number]) { target = { ...presets[p.Number] }; cam.dx = cam.dy = cam.dz = 0; console.log(`recall preset ${p.Number}: going to ${target.pan.toFixed(1)}/${target.tilt.toFixed(1)}/${Math.round(target.zoom)}`) }
    else console.log(`recall preset ${p.Number}: empty, staying put`)
  } else if (cmd === 'ReqGetPTZFPreset') return { Status: 0, PresetInfo: Object.keys(presets).map((n) => ({ Number: Number(n), Name: names[n] ?? `Preset${n}` })) }
  else if (cmd === 'ReqSetPTZFPosition') { const p = c.PTZFPosition; target = { pan: p.PanPosition, tilt: p.TiltPosition, zoom: p.ZoomPosition }; cam.dx = cam.dy = cam.dz = 0; console.log(`go to ${pos()} -> ${target.pan}/${target.tilt}/${target.zoom}`) }
  else if (cmd === 'ReqGetPTZFPosition') return { Status: 0, PTZFPosition: { PanPosition: cam.pan, TiltPosition: cam.tilt, ZoomPosition: Math.round(cam.zoom) } }
  else {
    let m
    if (cmd === 'ReqGetImageCapabilities' || cmd === 'ReqGetAVStreamCapabilities') return { Status: 0, ...(cmd === 'ReqGetImageCapabilities' ? caps : {}) }
    if ((m = /^ReqGet(\w+?)(Info)?$/.exec(cmd)) && (store[m[1] + 'Info'] || store[m[1]])) { const k = store[m[1] + 'Info'] ? m[1] + 'Info' : m[1]; return { Status: 0, [k]: store[k] } }
    if ((m = /^ReqSet(\w+?)(Info)?$/.exec(cmd)) && (store[m[1] + 'Info'] || store[m[1]])) {
      const k = store[m[1] + 'Info'] ? m[1] + 'Info' : m[1]
      const v = c[k]
      if (Array.isArray(store[k])) for (const row of v) Object.assign(store[k].find((r) => r.Channel === row.Channel) ?? {}, row)
      else Object.assign(store[k], v)
      console.log(`set ${k}: ${JSON.stringify(v)}`)
      return { Status: 0 }
    }
    console.log(`unhandled ${cmd}`); return { Status: 5 }
  }
  return { Status: 0 }
}

createServer((req, res) => {
  let raw = ''
  req.on('data', (d) => (raw += d))
  req.on('end', () => {
    // Not part of the Bolin API: lets the fake OBS draw the camera view from where this camera is pointing.
    if (req.method === 'GET' && req.url === '/sim/position') { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ pan: cam.pan, tilt: cam.tilt, zoom: Math.round(cam.zoom) })) }
    let b = {}; try { b = JSON.parse(raw) } catch {}
    const reply = (Content) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ Cmd: 'Asw' + String(b.Cmd).slice(3), Version: '2.00.000', Content })) }
    if (req.url === '/apiv2/login' && b.Cmd === 'ReqHttpLogin') {
      const li = b.Content?.LoginInfo ?? {}
      const want = createHash('md5').update((createHash('sha256').update(PASSWORD).digest('hex') + li.Salt).toUpperCase()).digest('hex')
      if (li.Sign !== want) { console.log('login refused (wrong password)'); return reply({ Status: 155 }) }
      token = createHash('md5').update(String(Math.random())).digest('hex')
      console.log('login ok')
      return reply({ Status: 0, Token: { Value: token } })
    }
    if (/^\/apiv2\/(ptzctrl|image|av)$/.test(req.url ?? '')) {
      if (!token || !String(req.headers.cookie).includes(`Token=${token}`)) return reply({ Status: 37 })
      return reply(handle(b.Cmd, b.Content ?? {}))
    }
    res.statusCode = 404; res.end('{}')
  })
}).on('error', (e) => { if (e.code === 'EADDRINUSE') { console.error(`Port ${PORT} is already in use. Is another copy of this sim running? Close it (or press q in its window), or pick another port with --port.`); process.exit(1) } throw e }).listen(PORT, process.env.SIM_HOST, () => console.log(`fake Bolin (HTTP API v2) on :${PORT}, password "${PASSWORD}"`))
