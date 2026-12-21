/**
 * Fake Bolin PTZ (VISCA over TCP, raw frames) for home testing. NOT part of the app.
 *
 *   node fake-bolin.mjs [--port 5678]
 *
 * Understands the commands the app sends (see ../app/CAMERA.md): pan/tilt drive, zoom, focus,
 * home, preset save/recall. Position, zoom and 16 presets really change, and every command is
 * printed with the current position. Acks each frame with 90 41 FF.
 */
import { createServer } from 'node:net'

const i = process.argv.indexOf('--port')
const PORT = Number(i >= 0 ? process.argv[i + 1] : 5678)
const cam = { pan: 0, tilt: 0, zoom: 0, panDir: 0, tiltDir: 0, zoomDir: 0, panSpeed: 0, tiltSpeed: 0, zoomSpeed: 0 }
const presets = new Array(16).fill(null)
let target = null

setInterval(() => {
  if (target) {
    for (const k of ['pan', 'tilt', 'zoom']) cam[k] += Math.sign(target[k] - cam[k]) * Math.min(Math.abs(target[k] - cam[k]), k === 'zoom' ? 40 : 60)
    if (['pan', 'tilt', 'zoom'].every((k) => cam[k] === target[k])) target = null
    return
  }
  cam.pan += cam.panDir * cam.panSpeed
  cam.tilt += cam.tiltDir * cam.tiltSpeed
  cam.zoom = Math.max(0, Math.min(16384, cam.zoom + cam.zoomDir * cam.zoomSpeed * 20))
}, 100)

const pos = () => `pan ${cam.pan} tilt ${cam.tilt} zoom ${cam.zoom}`

function handle(f) {
  const h = [...f].map((b) => b.toString(16).padStart(2, '0')).join(' ')
  const [, a, b, c, d, e, g, h1, h2] = f
  if (a === 0x01 && b === 0x06 && c === 0x01) { // pan-tilt drive
    target = null
    cam.panSpeed = d; cam.tiltSpeed = e
    cam.panDir = g === 1 ? -1 : g === 2 ? 1 : 0
    cam.tiltDir = h1 === 1 ? 1 : h1 === 2 ? -1 : 0
    console.log(`move pan ${cam.panDir} tilt ${cam.tiltDir} speed ${d}/${e}  [${h}]`)
  } else if (a === 0x01 && b === 0x04 && c === 0x07) {
    cam.zoomDir = d === 0 ? 0 : (d & 0xf0) === 0x20 ? 1 : -1
    cam.zoomSpeed = d & 0x0f
    console.log(`zoom ${cam.zoomDir} speed ${cam.zoomSpeed}  [${h}]`)
  } else if (a === 0x01 && b === 0x04 && c === 0x08) console.log(`focus ${d === 0 ? 'stop' : d === 2 ? 'far' : 'near'}  [${h}]`)
  else if (a === 0x01 && b === 0x04 && c === 0x38) console.log(`auto focus ${d === 2 ? 'on' : 'off'}  [${h}]`)
  else if (a === 0x01 && b === 0x06 && c === 0x04) { target = { pan: 0, tilt: 0, zoom: 0 }; cam.panDir = cam.tiltDir = cam.zoomDir = 0; console.log('home') }
  else if (a === 0x01 && b === 0x04 && c === 0x3f) {
    const n = e
    if (d === 0x01) { presets[n] = { pan: cam.pan, tilt: cam.tilt, zoom: cam.zoom }; console.log(`saved preset ${n + 1}: ${pos()}`) }
    else if (presets[n]) { target = presets[n]; cam.panDir = cam.tiltDir = cam.zoomDir = 0; console.log(`recall preset ${n + 1}: going to pan ${target.pan} tilt ${target.tilt} zoom ${target.zoom}`) }
    else console.log(`recall preset ${n + 1}: empty, staying put`)
  } else console.log(`unknown frame [${h}]`)
}

createServer((s) => {
  console.log('app connected')
  let buf = Buffer.alloc(0)
  s.on('data', (d) => {
    buf = Buffer.concat([buf, d])
    let k
    while ((k = buf.indexOf(0xff)) >= 0) { handle(buf.subarray(0, k + 1)); buf = buf.subarray(k + 1); s.write(Buffer.from([0x90, 0x41, 0xff])) }
  })
  s.on('close', () => console.log('app disconnected'))
  s.on('error', () => {})
}).on('error', (e) => { if (e.code === 'EADDRINUSE') { console.error(`Port ${PORT} is already in use. Is another copy of this sim running? Close it (or press q in its window), or pick another port with --port.`); process.exit(1) } throw e }).listen(PORT, () => console.log(`fake Bolin (VISCA over TCP) on :${PORT}`))
