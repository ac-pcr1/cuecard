/**
 * Fake Shure receiver (command strings over TCP) for home testing. NOT part of the app.
 *
 *   node fake-shure.mjs [--port 2202] [--channels 2]
 *
 * Speaks the strings the app uses (see ../app/WIRELESS.md): answers GET CHAN_NAME / AUDIO_MUTE /
 * BATT_BARS, accepts SET AUDIO_MUTE, and streams SAMPLE meter frames twice a second. Channel 1
 * "talks" in bursts, channel 2 has a low battery, the rest are quiet. Run two on different ports
 * for two receivers (the KGO config expects 2202 and 2203).
 */
import { createServer } from 'node:net'

const arg = (n, d) => { const i = process.argv.indexOf(n); return i >= 0 ? Number(process.argv[i + 1]) : d }
const PORT = arg('--port', 2202)
const CH = arg('--channels', 2)
const st = Array.from({ length: CH }, (_, i) => ({ name: `Mic ${i + 1}`, mute: 'OFF', batt: i === 1 ? 1 : 4 }))
const socks = new Set()
const pad = (n) => String(Math.max(0, Math.round(n))).padStart(3, '0')

setInterval(() => {
  const t = Date.now() / 1000
  st.forEach((c, i) => {
    const talking = i === 0 && Math.sin(t / 2) > -0.2 && c.mute === 'OFF'
    const audio = talking ? 70 + 30 * Math.abs(Math.sin(t * 3)) : c.mute === 'ON' ? 0 : 20
    const f = `< SAMPLE ${i + 1} ALL ${i % 2 ? 'XB' : 'AX'} ${pad(95 + 8 * Math.sin(t / 5 + i))} ${pad(audio)} >`
    for (const s of socks) s.write(f)
  })
}, 500)

createServer((s) => {
  socks.add(s)
  console.log('app connected')
  s.on('close', () => { socks.delete(s); console.log('app disconnected') })
  s.on('error', () => {})
  let buf = ''
  s.on('data', (d) => {
    buf += d.toString()
    let m
    while ((m = /<\s*(.*?)\s*>/.exec(buf))) {
      buf = buf.slice(m.index + m[0].length)
      const [op, c, key, ...rest] = m[1].split(' ')
      const ch = Number(c), x = st[ch - 1]
      if (op === 'SET' && key === 'METER_RATE') continue
      if (!x) { console.log(`ignored: ${m[1]}`); continue }
      if (op === 'SET' && key === 'AUDIO_MUTE' && (rest[0] === 'ON' || rest[0] === 'OFF')) { x.mute = rest[0]; console.log(`channel ${ch} mute ${x.mute}`); s.write(`< REP ${ch} AUDIO_MUTE ${x.mute} >`) }
      else if (op === 'GET' && key === 'CHAN_NAME') s.write(`< REP ${ch} CHAN_NAME {${x.name}} >`)
      else if (op === 'GET' && key === 'AUDIO_MUTE') s.write(`< REP ${ch} AUDIO_MUTE ${x.mute} >`)
      else if (op === 'GET' && key === 'BATT_BARS') s.write(`< REP ${ch} BATT_BARS ${pad(x.batt)} >`)
      else console.log(`ignored: ${m[1]}`)
    }
  })
}).on('error', (e) => { if (e.code === 'EADDRINUSE') { console.error(`Port ${PORT} is already in use. Is another copy of this sim running? Close it (or press q in its window), or pick another port with --port.`); process.exit(1) } throw e }).listen(PORT, process.env.SIM_HOST, () => console.log(`fake Shure receiver (${CH} channels) on :${PORT}`))
