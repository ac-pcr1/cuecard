/**
 * Seeds the fake Bolin camera (sim/fake-bolin-http.mjs) with six named presets by really moving it
 * to each position and saving it, so recalling a preset in a show visibly moves the simulated camera.
 *
 *   node demo/seed-camera.mjs [--host 127.0.0.1] [--port 8081] [--password secret]
 *
 * The sim keeps presets in memory only, so run this again after the sim restarts.
 * Positions are pan/tilt in degrees and zoom in sim units (0 = widest, 16384 = tightest).
 */
import { createHash } from 'node:crypto'

const arg = (n, d) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : d }
const HOST = arg('--host', '127.0.0.1')
const PORT = Number(arg('--port', 8081))
const PASSWORD = arg('--password', 'secret')
const base = `http://${HOST}:${PORT}`

export const PRESETS = [
  { number: 1, name: 'Wide',           pan: 0,   tilt: 0,  zoom: 0 },
  { number: 2, name: 'Host',           pan: -40, tilt: 5,  zoom: 4500 },
  { number: 3, name: 'Presenter',      pan: 35,  tilt: 8,  zoom: 7000 },
  { number: 4, name: 'Lectern close',  pan: 30,  tilt: 12, zoom: 11000 },
  { number: 5, name: 'Audience',       pan: -5,  tilt: -12, zoom: 2500 },
  { number: 6, name: 'Demo table',     pan: 70,  tilt: -6, zoom: 6000 },
]

let cookie = ''
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function call(path, Cmd, Content, retry = true) {
  const res = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify({ Cmd, Version: '2.00.000', Content }) })
  const c = (await res.json()).Content
  // The sim keeps one token, so the app logging in invalidates ours (status 37): log in again and repeat once.
  if (c?.Status === 37 && retry) { await login(); return call(path, Cmd, Content, false) }
  return c
}

async function login() {
  const Salt = String(Math.floor(Math.random() * 1e9))
  const Sign = createHash('md5').update((createHash('sha256').update(PASSWORD).digest('hex') + Salt).toUpperCase()).digest('hex')
  const c = await call('/apiv2/login', 'ReqHttpLogin', { LoginInfo: { Salt, Sign } })
  if (c?.Status !== 0) throw new Error(`login refused (status ${c?.Status}); check --password`)
  cookie = `Token=${c.Token.Value}`
}

const position = async () => (await call('/apiv2/ptzctrl', 'ReqGetPTZFPosition', {})).PTZFPosition

async function moveTo(p) {
  await call('/apiv2/ptzctrl', 'ReqSetPTZFPosition', { PTZFPosition: { PanPosition: p.pan, TiltPosition: p.tilt, ZoomPosition: p.zoom } })
  for (let i = 0; i < 100; i++) {
    await sleep(150)
    const n = await position()
    if (n.PanPosition === p.pan && n.TiltPosition === p.tilt && n.ZoomPosition === p.zoom) return
  }
  throw new Error(`camera did not reach preset ${p.number}`)
}

await login()
for (const p of PRESETS) {
  await moveTo(p)
  await call('/apiv2/ptzctrl', 'ReqSetPTZFPreset', { PresetInfo: { Action: 'Set', Number: p.number, Name: p.name } })
  console.log(`preset ${p.number} ${p.name}: saved`)
}
await call('/apiv2/ptzctrl', 'ReqGoHome', {})
console.log('camera sent home, 6 presets ready')
