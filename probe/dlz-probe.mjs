// Read-only probe for a Mackie DLZ Creator / XS (firmware 1.2.0, build 1731 is the known-good build).
// Usage:  npm install && node dlz-probe.mjs <mixer-ip> [seconds] [--snaplist]
// By default it sends exactly one thing to the mixer: the INIT request (a state read). It never writes a key.
// --snaplist also sends SNAP_LIST (a read) once, to record what the snapshot-list reply looks like.
// For the console page: while it runs, press a sample pad, hold an FX pad, play/stop the media player
// (and for presenter profiles: turn Mic 1's compressor and gate knobs)
// and start/stop a recording on the mixer itself; every state change is saved to dlz-probe-log.json.
// Output: model guess, key counts, AutoMix/gain keys, and whatever meter (VU) traffic arrives.
import { io } from 'socket.io-client'
import { writeFileSync } from 'node:fs'

const host = process.argv[2]
const seconds = Number(process.argv[3] && !process.argv[3].startsWith('--') ? process.argv[3] : 30)
const SNAPLIST = process.argv.includes('--snaplist')
if (!host) { console.error('usage: node dlz-probe.mjs <mixer-ip> [seconds]'); process.exit(1) }

const socket = io(`http://${host}:80`, { transports: ['websocket'], reconnection: false, timeout: 8000 })
const seen = { cmds: {}, vuFrames: 0, vuSample: null, otherSamples: [], changes: [], replies: [] }

// Keys the app's console page reads or writes. Source: companion module (module), Oulsen notes (notes) or our guess.
const EXPECT = [
  ['i.0.solo', 'module'], ['i.0.pan', 'module'], ['i.0.phantom', 'module'], ['i.0.eq.bypass', 'module'], ['i.0.comp.bypass', 'module'],
  ['i.0.gate.bypass', 'module'], ['i.0.ds.bypass', 'module'], ['i.0.aux.0.value', 'module'], ['i.0.aux.0.value2', 'web-ui'], ['i.0.fx.0.value', 'module'], ['i.0.fx.1.value', 'web-ui'],
  ['p.0.pan', 'module'], ['s.solo', 'module'], ['f.0.mix', 'module'], ['f.0.bypass', 'module'], ['f.0.fxtype', 'module'], ['f.1.fxtype', 'module'],
  // names the console's own web UI uses (firmware 01.04.2023); the Companion module's fx.*.enabled, censorBleep, autoDucking and ctrl.fade.enable do not exist on it
  ['f.1.bypass', 'web-ui'], ['settings.rec.autoDucking', 'web-ui'], ['pad.4.pressed', 'web-ui'], ['Bleep.sample.mute', 'web-ui'], ['bank', 'module'],
  ['B.0.0.name', 'module'], ['B.0.0.state', 'web-ui'], ['B.0.0.type', 'web-ui'], ['B.0.0.colorhex', 'notes'],
  ['player.state', 'module'], ['player.name', 'module'], ['player.pos', 'guess'], ['player.length', 'guess'],
  ['recState', 'module'], ['recTime', 'guess'], ['recFile', 'guess'], ['snapshot', 'module'],
  ['i.0.comp.thresh', 'module'], ['i.0.comp.ratio', 'module'], ['i.0.comp.gain', 'module'], ['i.0.gate.thresh', 'module'],
]
const t0 = Date.now()

// Meter bytes: value = byte/254, 1/80 per dB, 1.0 = 0 dBFS  ->  dBFS = (v - 1) * 80
const decodeMeters = (b64) => [...Buffer.from(b64, 'base64')].map((b) => +(((b / 254) - 1) * 80).toFixed(1))

function handle(msg) {
  if (Array.isArray(msg)) return msg.forEach(handle)
  if (!msg || typeof msg !== 'object') return
  const cmd = msg.cmd ?? '(state)'
  seen.cmds[cmd] = (seen.cmds[cmd] ?? 0) + 1
  if (cmd === 'INIT' && msg.data) {
    const d = msg.data
    const keys = Object.keys(d)
    const model = 'i.3.gain' in d ? 'DLZ Creator (4 mic)' : 'v.0.mix' in d ? 'DLZ Creator XS' : 'unknown'
    console.log(`INIT: ${keys.length} keys, model: ${model}, version: ${d.version ?? '?'}`)
    const pick = keys.filter((k) => /(^amix$|\.amix|amixweight|\.autogain|^i\.\d\.(mix|gain|mute)$|^m\.mix$|^settings\.ndi\.)/.test(k))
    for (const k of pick) console.log(`  ${k} = ${JSON.stringify(d[k])}`)
    writeFileSync('dlz-init-snapshot.json', JSON.stringify(d, null, 1))
    console.log('  full snapshot saved to dlz-init-snapshot.json')
    console.log('console keys (FOUND / missing), with where we got each name:')
    for (const [k, src] of EXPECT) console.log(`  ${k in d ? 'FOUND  ' : 'missing'} ${k}${k in d ? ' = ' + JSON.stringify(d[k]) : ''}  [${src}]`)
    if (SNAPLIST) socket.emit('message', { cmd: 'SNAP_LIST', id: 2 })
  } else if (cmd === 'VU') {
    seen.vuFrames++
    if (!seen.vuSample) {
      seen.vuSample = msg
      const body = msg.args ?? msg.data ?? msg
      console.log('first VU frame keys:', Object.keys(body))
      for (const [k, v] of Object.entries(body)) if (typeof v === 'string') console.log(`  ${k} dBFS:`, decodeMeters(v))
    }
  } else {
    if (seen.otherSamples.length < 5) seen.otherSamples.push(msg)
    if (msg.cmd && msg.cmd !== 'INIT') { seen.replies.push(msg); console.log(`reply ${msg.cmd}:`, JSON.stringify(msg).slice(0, 400)) }
    else if (!msg.cmd && seen.changes.length < 2000) {
      seen.changes.push({ t: +((Date.now() - t0) / 1000).toFixed(2), ...msg })
      const interesting = Object.keys(msg).filter((k) => /^(B\.|pad\.|player\.|rec|f\.\d\.bypass|settings\.rec\.|bank$|snapshot$|i\.\d\.(comp|gate|aux|fx)\.)/.test(k))
      if (interesting.length) console.log('change:', JSON.stringify(Object.fromEntries(interesting.map((k) => [k, msg[k]]))))
    }
  }
}

socket.on('connect', () => {
  console.log(`connected to ${host}:80`)
  socket.emit('message', { cmd: 'INIT', id: 1 })
})
socket.on('message', handle)
socket.onAny((event, msg) => { if (event !== 'message') { seen.cmds[`event:${event}`] = (seen.cmds[`event:${event}`] ?? 0) + 1; handle(msg) } })
socket.on('connect_error', (e) => { console.error('connect error:', e.message); process.exit(2) })

setTimeout(() => {
  const s = (Date.now() - t0) / 1000
  console.log(`\n--- ${s.toFixed(0)} s summary ---`)
  console.log('messages by cmd:', seen.cmds)
  console.log(`VU frames: ${seen.vuFrames} (${(seen.vuFrames / s).toFixed(1)}/s)`)
  if (!seen.vuFrames) console.log('No meter frames arrived: meters may need a request/subscription, or only reach the on-board UI. See plan, "If meters are not readable".')
  console.log('sample state messages:', JSON.stringify(seen.otherSamples).slice(0, 800))
  writeFileSync('dlz-probe-log.json', JSON.stringify(seen, null, 1))
  socket.close(); process.exit(0)
}, seconds * 1000)
