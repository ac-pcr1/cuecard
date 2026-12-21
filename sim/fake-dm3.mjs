/**
 * Fake Yamaha DM3 for home testing. NOT part of the app.
 * Speaks the RCP text lines the Yamaha driver uses (devinfo, get, set, NOTIFY, ssinfo_ex, ssrecall_ex), so:
 *   node fake-dm3.mjs [--port 49280] [--wiggle]
 *   then in Setup > Mixer choose "Yamaha DM3", address 127.0.0.1, port 49280 (or DLZ_HOST=127.0.0.1 with
 *   dlz.driver "yamaha-dm3" in room.json), restart the app.
 * CH1-4 mics, CH5 music, CH6 Zoom, ST1 main; scenes A1 Intro, A2 Panel, A3 Close, B1 Break.
 * --wiggle (two dashes) moves mic 1's FADER every 4 s, like somebody at the desk, and prints each move. It does not send meter levels.
 * Keys: m = mute/unmute CH1 on the "desk", q = quit. Everything received is printed.
 */
import { createServer } from 'node:net'

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); if (i < 0) return d; const v = process.argv[i + 1]; return v === undefined || v.startsWith('--') ? true : v }
const PORT = Number(arg('port', 49280)), WIGGLE = !!arg('wiggle', false)
const params = new Map()
for (let i = 0; i < 6; i++) { params.set(`InCh/Fader/Level ${i} 0`, i < 4 ? -2000 : -1000); params.set(`InCh/Fader/On ${i} 0`, 1) }
params.set('St/Fader/Level 0 0', 0); params.set('St/Fader/On 0 0', 1)
const scenes = { scene_a: ['Intro', 'Panel', 'Close'], scene_b: ['Break'] }
const clients = new Set()
const tokens = (l) => [...l.matchAll(/"((?:\\.|[^"\\])*)"|(\S+)/g)].map((m) => (m[1] !== undefined ? m[1] : m[2]))
const say = (s) => console.log(new Date().toISOString().slice(11, 19), s)
const all = (line) => { for (const c of clients) c.write(line + '\n') }
const desk = (k, v) => { params.set(k, v); const [p, x, y] = k.split(' '); all(`NOTIFY set MIXER:Current/${p} ${x} ${y} ${v} "x"`) }

createServer((s) => {
  clients.add(s); s.setEncoding('utf8'); say('client connected')
  let buf = ''
  s.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).replace(/\r$/, ''); buf = buf.slice(i + 1); if (l) line(s, l) } })
  s.on('close', () => { clients.delete(s); say('client left') }); s.on('error', () => {})
}).on('error', (e) => { if (e.code === 'EADDRINUSE') { console.error(`Port ${PORT} is already in use. Is another copy of this sim running? Close it (or press q in its window), or pick another port with --port.`); process.exit(1) } throw e }).listen(PORT, () => say(`fake DM3 listening on ${PORT}${WIGGLE ? ' (wiggling CH1)' : ''}`))

function line(s, l) {
  const t = tokens(l)
  if (t[0] !== 'devinfo') say('<< ' + l)
  if (t[0] === 'devinfo') return s.write('OK devinfo productname "DM3"\n')
  const key = () => t[1].replace('MIXER:Current/', '') + ' ' + t[2] + ' ' + t[3]
  if (t[0] === 'get') { const v = params.get(key()); return s.write(v === undefined ? `ERROR get ${t[1]} ${t[2]} ${t[3]} InvalidArgument\n` : `OK get ${t[1]} ${t[2]} ${t[3]} ${v} "x"\n`) }
  if (t[0] === 'set') { const k = key(); params.set(k, +t[4]); all(`NOTIFY set ${t[1]} ${t[2]} ${t[3]} ${t[4]} "x"`); return say(`   now ${k} = ${t[4]}`) }
  if (t[0] === 'ssinfo_ex') { const n = scenes[t[1]]?.[+t[2]]; return s.write(n === undefined ? `ERROR ssinfo_ex ${t[1]} ${t[2]} InvalidArgument\n` : `OK ssinfo_ex ${t[1]} ${t[2]} "${n}" ""\n`) }
  if (t[0] === 'ssrecall_ex') { say(`   scene ${t[1]} ${t[2]} recalled`); return all(`NOTIFY sscurrent_ex ${t[1]} ${t[2]}`) }
}
if (WIGGLE) setInterval(() => { const v = -2400 + Math.round(Math.random() * 1200); desk('InCh/Fader/Level 0 0', v); say(`desk moved CH1 fader to ${v / 100} dB (${clients.size} app connected)`) }, 4000)
if (process.stdin.isTTY) { process.stdin.setRawMode(true); process.stdin.on('data', (d) => { const c = String(d); if (c === 'q' || c === '\x03') process.exit(0); if (c === 'm') desk('InCh/Fader/On 0 0', params.get('InCh/Fader/On 0 0') ? 0 : 1) }) }
