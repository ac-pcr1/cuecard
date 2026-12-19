/**
 * Fake Mackie DLZ Creator for home testing. NOT part of the app.
 * Speaks the mixer hub's Socket.IO protocol (INIT snapshot, {key:value} writes and
 * broadcasts, VU meter frames), so the app connects to it exactly as it would to the
 * real mixer: DLZ_HOST=127.0.0.1 DLZ_PORT=8089.
 *
 *   node fake-dlz.mjs [--port 8089] [--talkers 2] [--zoom] [--dead 3] [--hot 2] [--quiet]
 *
 * Talkers take turns on mics 1..N with gaps, the odd overlap and different voice levels.
 * --zoom adds a far-end voice on Player 2 (as if Zoom/Teams audio came in over USB). Each far-end
 *   turn comes in at a different level (-34 to -16 dB), so Zoom leveling has work to do.
 * --dead N makes mic N (1-4) send nothing but hiss; --hot N makes mic N run about 19 dB too hot.
 *   Both are there for the app's mic check.
 * Soloing a mic makes that person talk (sim only), so you can walk the mic check from the console.
 * Also answers pads (PADPRSD, STOP_ACTIVE_PADS, bank), the media player (MEDIA_*), the recorder
 * (REC_*), snapshots (SNAP_LIST, SNAP_LOAD) and keeps console keys (solo, pan, 48V, EQ/comp/gate/
 * de-ess bypass, aux and FX sends, FX toggles) so the app's console page has something to show.
 * Bank 1 is the stock samples; bank 2 holds FX hits that last while the pad is held.
 * Keys while running: 1-4 force that mic to talk, 0 silence, a back to automatic,
 * c clip burst on the current talker, q quit.
 */
import { createServer } from 'node:http'
import { Server } from 'socket.io'

const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`)
  if (i < 0) return def
  const v = process.argv[i + 1]
  return v === undefined || v.startsWith('--') ? true : v
}
const PORT = Number(arg('port', 8089))
const TALKERS = Math.max(1, Math.min(4, Number(arg('talkers', 2))))
const ZOOM = !!arg('zoom', false)
const QUIET = !!arg('quiet', false)
const DEAD = Number(arg('dead', 0)) - 1 // -1 = none
const HOT = Number(arg('hot', 0)) - 1

const state = { version: '1.2.0 (home sim)', amix: 0, 'settings.ndi.devicename': 'DLZ Creator (sim)' }
const strip = (id, extra = {}) => Object.assign(state, { [`${id}.mix`]: 0, [`${id}.mute`]: 0, ...extra })
const sends = (id, fx = true) => {
  for (let n = 0; n < 4; n++) Object.assign(state, { [`${id}.aux.${n}.value`]: -10, [`${id}.aux.${n}.mute`]: 0 })
  if (fx) for (let n = 0; n < 2; n++) state[`${id}.fx.${n}.value`] = -96
}
for (let i = 0; i < 4; i++) {
  strip(`i.${i}`, { [`i.${i}.gain`]: 40, [`i.${i}.amix`]: 0, [`i.${i}.amixweight`]: 1, [`i.${i}.solo`]: 0, [`i.${i}.pan`]: 0.5,
    [`i.${i}.phantom`]: 0, [`i.${i}.eq.bypass`]: 0, [`i.${i}.comp.bypass`]: 0, [`i.${i}.gate.bypass`]: 1, [`i.${i}.ds.bypass`]: 1,
    [`i.${i}.comp.thresh`]: -18, [`i.${i}.comp.ratio`]: 3, [`i.${i}.comp.gain`]: 2, [`i.${i}.gate.thresh`]: -50 })
  sends(`i.${i}`)
}
for (let i = 0; i < 3; i++) { strip(`p.${i}`, { [`p.${i}.mix`]: -10, [`p.${i}.solo`]: 0, [`p.${i}.pan`]: 0.5 }); sends(`p.${i}`) }
strip('s', { 's.solo': 0 }); sends('s', false)
for (let n = 0; n < 4; n++) strip(`a.${n}`)
// FX returns: f.0 delay, f.1 reverb (fxtype 0 reverb, 1 delay, 2 telephone, 3 voice)
strip('f.0', { 'f.0.mix': -6, 'f.0.fxtype': 1, 'f.0.bypass': 0 })
strip('f.1', { 'f.1.mix': -6, 'f.1.fxtype': 0, 'f.1.bypass': 0 })
strip('m')
Object.assign(state, {
  'fx.rev.enabled': 0, 'fx.del.enabled': 0, 'fx.phone.enabled': 0, 'fx.voice.enabled': 0, 'fx.voice.mode': 'pitch',
  censorBleep: 0, autoDucking: 0, 'ctrl.fade.enable': 0, bank: 0, snapshot: 'Default',
  'player.state': 2, 'player.name': '', 'player.pos': 0, 'player.length': 0,
  recState: 0, recTime: 0, recFile: '',
})
// Sample pads: 8 banks x 6. Bank 1 is the stock set, bank 2 is FX hits (held), the rest are empty.
const STOCK = ['Airhorn', 'Applause&Laughter', 'Scream', 'Buzzer', 'Censor Bleep', 'Mackie After Dark']
const FXHITS = ['Reverb hit', 'Delay throw', 'Phone voice', 'Robot', 'Pitch up', 'Big room']
const COLORS = ['e5322d', 'e0a000', '2ea85f', '3b82f6', 'a855f7', 'ec4899']
for (let b = 0; b < 8; b++) for (let p = 0; p < 6; p++) {
  const k = `B.${b}.${p}.`
  Object.assign(state, {
    [k + 'name']: b === 0 ? STOCK[p] : b === 1 ? FXHITS[p] : `Pad ${p + 1}`,
    [k + 'mode']: b === 1 ? 2 : 0,
    [k + 'colorhex']: COLORS[p],
    [k + 'active']: 0,
  })
}
const SAMPLE_SEC = [1.5, 4, 2, 1, 0.8, 6]
const TRACKS = [['Walk-in music.mp3', 184], ['Lunch loop.mp3', 242], ['Outro sting.wav', 12]]
let track = 0
const snapshots = ['Default', 'Lunch talk', 'Panel of four', 'Zoom guest']

const http = createServer()
const io = new Server(http, { cors: { origin: '*' }, allowEIO3: true })
let clients = 0

io.on('connection', (sock) => {
  clients++
  if (!QUIET) console.log(`client connected (${clients})`)
  sock.on('disconnect', () => { clients--; if (!QUIET) console.log(`client left (${clients})`) })
  sock.on('message', (msg) => {
    if (!msg || typeof msg !== 'object') return
    if (msg.cmd === 'INIT') return sock.emit('message', { cmd: 'INIT', id: msg.id, data: { ...state } })
    if (msg.cmd) {
      if (!QUIET) console.log(`command ${msg.cmd}${msg.args ? ' ' + JSON.stringify(msg.args) : ''}`)
      const reply = command(msg.cmd, msg.args ?? {})
      return sock.emit('message', { cmd: msg.cmd, id: msg.id, data: reply ?? true })
    }
    const changed = {}
    for (const [k, v] of Object.entries(msg)) if (typeof v === 'number' || typeof v === 'string') { state[k] = v; changed[k] = v }
    if (!QUIET) console.log('write', JSON.stringify(changed))
    io.emit('message', changed)
  })
})

// ---- commands: pads, player, recorder, snapshots ---------------------------
const padTimers = new Map()
function put(changes) { Object.assign(state, changes); io.emit('message', changes) }
function command(cmd, args) {
  const bank = Number(state.bank) || 0
  switch (cmd) {
    case 'PADPRSD': {
      const idx = Number(args.idx), k = `B.${bank}.${idx}.`
      if (!(idx >= 0 && idx < 6)) return false
      const fxPad = Number(state[k + 'mode']) === 2
      if (args.val === 1) {
        put({ [k + 'active']: 1 })
        clearTimeout(padTimers.get(k))
        if (!fxPad) padTimers.set(k, setTimeout(() => put({ [k + 'active']: 0 }), (bank === 0 ? SAMPLE_SEC[idx] : 1.5) * 1000))
      } else if (fxPad) put({ [k + 'active']: 0 }) // FX hits last while held; samples play out
      return true
    }
    case 'STOP_ACTIVE_PADS': {
      const off = {}
      for (const k of Object.keys(state)) if (k.endsWith('.active') && state[k]) off[k] = 0
      for (const t of padTimers.values()) clearTimeout(t)
      if (Object.keys(off).length) put(off)
      return true
    }
    case 'MEDIA_PLAY': return put({ 'player.state': 3, 'player.name': TRACKS[track][0], 'player.length': TRACKS[track][1] }), true
    case 'MEDIA_PAUSE': return Number(state['player.state']) === 3 && put({ 'player.state': 5 }), true
    case 'MEDIA_STOP': return put({ 'player.state': 2, 'player.pos': 0 }), true
    case 'MEDIA_NEXT': case 'MEDIA_PREV':
      track = (track + (cmd === 'MEDIA_NEXT' ? 1 : TRACKS.length - 1)) % TRACKS.length
      return put({ 'player.name': TRACKS[track][0], 'player.length': TRACKS[track][1], 'player.pos': 0 }), true
    case 'REC_START': return put({ recState: 1, recTime: 0, recFile: `REC_${String(Math.floor(Math.random() * 9000) + 1000)}.wav` }), true
    case 'REC_PAUSE': return Number(state.recState) === 1 && put({ recState: 2 }), true
    case 'REC_CONT': return Number(state.recState) === 2 && put({ recState: 1 }), true
    case 'REC_STOP':
      if (![1, 2].includes(Number(state.recState))) return true
      put({ recState: 3 }); setTimeout(() => put({ recState: 4 }), 1200)
      return true
    case 'SNAP_LIST': return snapshots // reply shape is a guess: the real mixer may differ
    case 'SNAP_LOAD':
      if (!snapshots.includes(args.name)) return false
      return put({ snapshot: args.name }), true
    default: return true
  }
}
// player position and recording time tick once a second
setInterval(() => {
  if (Number(state['player.state']) === 3) {
    const pos = Number(state['player.pos']) + 1
    if (pos >= Number(state['player.length'])) put({ 'player.state': 2, 'player.pos': 0 })
    else put({ 'player.pos': pos })
  }
  if (Number(state.recState) === 1) put({ recTime: Number(state.recTime) + 1 })
}, 1000)

// ---- talkers -------------------------------------------------------------
// Each presenter has a natural level (some loud, some quiet) to give the auto-mix work.
const voiceDb = [-18, -27, -22, -32]
let zoomDb = -24
let forced = null // null = automatic, -1 = silence, 0..3 = that mic
let current = 0, nextChange = 0, overlap = -1, overlapUntil = 0, clipUntil = 0
const rnd = (a, b) => a + Math.random() * (b - a)
const pool = () => [...Array(TALKERS).keys(), ...(ZOOM ? ['zoom'] : [])]

function schedule(now) {
  const p = pool()
  if (Math.random() < 0.15) { current = -1; nextChange = now + rnd(800, 2500); return } // pause
  let pick = p[Math.floor(Math.random() * p.length)]
  if (pick === current && p.length > 1) pick = p[(p.indexOf(pick) + 1) % p.length]
  current = pick
  if (pick === 'zoom') zoomDb = rnd(-34, -16) // every far-end turn at a different level
  nextChange = now + rnd(2000, 9000)
  if (p.length > 1 && Math.random() < 0.2) { overlap = p.find((x) => x !== current); overlapUntil = now + rnd(600, 1500) }
}

const t0 = Date.now()
const enc = (dbs) => Buffer.from(dbs.map((db) => Math.round(254 * Math.max(0, Math.min(1, 1 + db / 80))))).toString('base64')
setInterval(() => {
  const now = Date.now()
  if (forced === null && now >= nextChange) schedule(now)
  const talker = forced === null ? current : forced
  const t = (now - t0) / 1000
  const syll = (k) => 4 * Math.sin(t * (6 + k)) * Math.sin(t * 1.3 + k) + rnd(-2, 2) // speech-like wobble
  const soloed = [0, 1, 2, 3].filter((i) => Number(state[`i.${i}.solo`]))
  const isTalking = (who) => soloed.length ? soloed.includes(who)
    : who === talker || (forced === null && who === overlap && now < overlapUntil)
  const gainOffset = (i) => Number(state[`i.${i}.gain`]) - 40
  const mic = [0, 1, 2, 3].map((i) => {
    const room = -68 + rnd(-2, 2)
    if (i === DEAD) return -95 + rnd(-1, 1)
    if (!isTalking(i)) return room
    let d = voiceDb[i] + syll(i) + gainOffset(i) + (i === HOT ? 19 : 0)
    if (now < clipUntil && i === talker) d = rnd(-2, 0)
    return Math.min(0, d)
  })
  const zoom = ZOOM && isTalking('zoom') ? zoomDb + syll(9) : -80
  const fader = (k) => (Number(state[`${k}.mute`]) ? -200 : Number(state[`${k}.mix`] ?? 0))
  const playing = [3, 4].includes(Number(state['player.state']))
  const players = [playing ? -15 + rnd(-3, 1) : -80, zoom, -80]
  const padOn = Object.keys(state).some((k) => k.startsWith('B.') && k.endsWith('.active') && state[k])
  const samples = padOn ? -12 + rnd(-4, 2) : -80
  const iPost = mic.map((d, i) => d + fader(`i.${i}`))
  const pPost = players.map((d, i) => d + fader(`p.${i}`))
  const sPost = samples + fader('s')
  const sum = 10 * Math.log10([...iPost, ...pPost, sPost].reduce((a, d) => a + 10 ** (d / 10), 1e-9)) + fader('m')
  io.emit('message', {
    cmd: 'VU',
    args: {
      'i.pre': enc(mic.map((d) => d - 3)),
      'i.gain': enc(mic),
      'i.post': enc(iPost),
      'p.gain': enc(players.flatMap((d) => [d, d])),
      'p.post': enc(pPost.flatMap((d) => [d, d])),
      's.gain': enc([samples, samples]),
      's.post': enc([sPost, sPost]),
      'm.post': enc([sum, sum]),
    },
  })
}, 50)

// ---- a busy port: say what holds it and stop cleanly (no stack trace) ----------------------
async function portBusy(port, e) {
  if (e.code !== 'EADDRINUSE' && e.code !== 'EACCES') throw e
  let holder = 'another program'
  try { holder = (await import(new URL('../app/tools/ports.mjs', import.meta.url).href)).describeHolder(port) } catch {}
  console.error('')
  console.error(e.code === 'EACCES' ? `Can't open port ${port}: not allowed for this account.` : `Can't start: port ${port} is already in use by ${holder}.`)
  console.error('  Free it: run sim\\stop-home.cmd, or in the app folder: npm run ports:clean')
  console.error(`  Or another port: node ${process.argv[1].split(/[\\/]/).pop()} --port <n>`)
  console.error('')
  process.exit(1)
}

http.on('error', (e) => portBusy(PORT, e))
http.listen(PORT, () => {
  console.log(`Fake DLZ Creator listening on port ${PORT} (${TALKERS} talker${TALKERS > 1 ? 's' : ''}${ZOOM ? ' + Zoom far end on Player 2' : ''}${DEAD >= 0 ? `, mic ${DEAD + 1} dead` : ''}${HOT >= 0 ? `, mic ${HOT + 1} hot` : ''})`)
  console.log('Point the app at it: DLZ_HOST=127.0.0.1 DLZ_PORT=' + PORT)
  if (process.stdin.isTTY) console.log('Keys: 1-4 force a talker, 0 silence, a automatic, c clip burst, q quit')
})

if (process.stdin.isTTY) {
  process.stdin.setRawMode(true)
  process.stdin.on('data', (b) => {
    const k = b.toString()
    if (k === 'q' || k === '\u0003') process.exit(0)
    if (k >= '1' && k <= '4') forced = Number(k) - 1
    if (k === '0') forced = -1
    if (k === 'a') forced = null
    if (k === 'c') clipUntil = Date.now() + 1500
    console.log(forced === null ? 'talkers: automatic' : forced < 0 ? 'talkers: silence' : `talker: mic ${forced + 1}`)
  })
}
