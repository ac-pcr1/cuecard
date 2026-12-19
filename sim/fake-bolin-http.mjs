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
    if (p.Action === 'Set') { presets[p.Number] = { pan: cam.pan, tilt: cam.tilt, zoom: cam.zoom }; console.log(`saved preset ${p.Number}: ${pos()}`) }
    else if (p.Action === 'Delete') { delete presets[p.Number]; console.log(`deleted preset ${p.Number}`) }
    else if (presets[p.Number]) { target = { ...presets[p.Number] }; cam.dx = cam.dy = cam.dz = 0; console.log(`recall preset ${p.Number}: going to ${target.pan.toFixed(1)}/${target.tilt.toFixed(1)}/${Math.round(target.zoom)}`) }
    else console.log(`recall preset ${p.Number}: empty, staying put`)
  } else if (cmd === 'ReqGetPTZFPosition') return { Status: 0, PTZFPosition: { PanPosition: cam.pan, TiltPosition: cam.tilt, ZoomPosition: Math.round(cam.zoom) } }
  else { console.log(`unhandled ${cmd}`); return { Status: 5 } }
  return { Status: 0 }
}

createServer((req, res) => {
  let raw = ''
  req.on('data', (d) => (raw += d))
  req.on('end', () => {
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
    if (req.url === '/apiv2/ptzctrl') {
      if (!token || !String(req.headers.cookie).includes(`Token=${token}`)) return reply({ Status: 37 })
      return reply(handle(b.Cmd, b.Content ?? {}))
    }
    res.statusCode = 404; res.end('{}')
  })
}).listen(PORT, () => console.log(`fake Bolin (HTTP API v2) on :${PORT}, password "${PASSWORD}"`))
