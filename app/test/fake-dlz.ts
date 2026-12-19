/**
 * Fake DLZ Creator for testing with no hardware. Speaks the same Socket.IO protocol
 * as the mixer's hub (INIT snapshot, {key:value} writes and broadcasts, VU frames).
 * Simulated show: Mic 1 talks at about -18 dBFS, Mic 2 at about -30 dBFS (quiet guest),
 * they take turns; Player 1 is a music bed.
 *
 *   node dist/sim/fake-dlz.js [port]     (default 8089)
 */
import { createServer } from 'node:http'
import { Server } from 'socket.io'

type Scalar = number | string

export function startFakeDlz(port = 8089, opts: { vuIntervalMs?: number; log?: boolean } = {}) {
  const state: Record<string, Scalar> = { version: '1.2.0 (sim)', amix: 0, 'settings.ndi.devicename': 'DLZ Creator' }
  for (let i = 0; i < 4; i++) Object.assign(state, { [`i.${i}.mix`]: 0, [`i.${i}.mute`]: 0, [`i.${i}.gain`]: 40, [`i.${i}.amix`]: 0, [`i.${i}.amixweight`]: 1 })
  for (let i = 0; i < 3; i++) Object.assign(state, { [`p.${i}.mix`]: -10, [`p.${i}.mute`]: 0 })
  Object.assign(state, { 'm.mix': 0, 'm.mute': 0, 's.mix': 0 })

  const http = createServer()
  const io = new Server(http, { cors: { origin: '*' }, allowEIO3: true })
  const writes: Array<Record<string, Scalar>> = []

  io.on('connection', (sock) => {
    sock.on('message', (msg: any) => {
      if (!msg || typeof msg !== 'object') return
      if (msg.cmd === 'INIT') return sock.emit('message', { cmd: 'INIT', id: msg.id, data: { ...state } })
      if (msg.cmd) return sock.emit('message', { cmd: msg.cmd, id: msg.id, data: true })
      const changed: Record<string, Scalar> = {}
      for (const [k, v] of Object.entries(msg)) if (typeof v === 'number' || typeof v === 'string') { state[k] = v; changed[k] = v }
      writes.push(changed)
      if (opts.log) console.log('sim write', JSON.stringify(changed))
      io.emit('message', changed)
    })
  })

  // synthetic levels
  const t0 = Date.now()
  const enc = (dbs: number[]) => Buffer.from(dbs.map((db) => Math.round(254 * Math.max(0, Math.min(1, 1 + db / 80))))).toString('base64')
  const timer = setInterval(() => {
    const t = (Date.now() - t0) / 1000
    const turn = Math.floor(t / 4) % 2 // 4 s turns
    const wobble = () => 3 * Math.sin(t * 7) + (Math.random() - 0.5) * 2
    const gainOffset = (i: number) => (Number(state[`i.${i}.gain`]) - 40) // preamp changes shift the level
    const mic = [turn === 0 ? -18 : -70, turn === 1 ? -30 : -70, -75, -75].map((d, i) => (d > -60 ? d + wobble() + gainOffset(i) : d))
    const fader = (k: string) => (Number(state[`${k}.mute`]) ? -200 : Number(state[`${k}.mix`] ?? 0))
    const bed = [-15, -80, -80]
    const iPost = mic.map((d, i) => d + fader(`i.${i}`))
    const pPost = bed.map((d, i) => d + fader(`p.${i}`))
    const sum = 10 * Math.log10([...iPost, ...pPost].reduce((a, d) => a + 10 ** (d / 10), 1e-9))
    io.emit('message', {
      cmd: 'VU',
      args: {
        'i.pre': enc(mic.map((d) => d - 3)),
        'i.gain': enc(mic),
        'i.post': enc(iPost),
        'p.gain': enc(bed.flatMap((d) => [d, d])),
        'p.post': enc(pPost.flatMap((d) => [d, d])),
        'm.post': enc([sum, sum]),
      },
    })
  }, opts.vuIntervalMs ?? 50)

  // port 0 = any free port, so a leftover process can't make the tests fail
  const ready = new Promise<number>((resolve, reject) => {
    http.once('error', reject)
    http.listen(port, '127.0.0.1', () => resolve((http.address() as { port: number }).port))
  })
  return { state, writes, ready, close: () => { clearInterval(timer); io.close(); http.close() } }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.argv[2] ?? 8089)
  startFakeDlz(port, { log: true })
  console.log(`fake DLZ Creator on :${port}`)
}
