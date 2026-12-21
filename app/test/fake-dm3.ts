/** A stand-in Yamaha DM3 speaking the RCP lines the driver uses. Test only. */
import { createServer, type Server, type Socket } from 'node:net'
import { tokens } from '../src/mixer/yamaha-dm3.js'

export class FakeDm3 {
  server: Server
  params = new Map<string, number>() // "Section/Fader/Level 0 0" -> value
  scenes: Record<string, string[]> = { scene_a: ['Intro', 'Panel', '', 'Close'], scene_b: [] }
  received: string[] = []
  recalled: string[] = []
  clients = new Set<Socket>()
  silent = false // stop answering `get`
  constructor() {
    this.server = createServer((s) => {
      this.clients.add(s); s.setEncoding('utf8')
      let buf = ''
      s.on('data', (d: string) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (l) this.line(s, l) } })
      s.on('close', () => this.clients.delete(s)); s.on('error', () => {})
    })
  }
  listen(): Promise<number> { return new Promise((r) => this.server.listen(0, '127.0.0.1', () => r((this.server.address() as any).port))) }
  stop() { for (const c of this.clients) c.destroy(); this.server.close() }
  /** A person moves something on the desk. */
  desk(path: string, x: number, y: number, v: number) {
    this.params.set(`${path} ${x} ${y}`, v)
    for (const c of this.clients) c.write(`NOTIFY set MIXER:Current/${path} ${x} ${y} ${v} "${v / 100}"\n`)
  }
  private line(s: Socket, l: string) {
    this.received.push(l)
    const t = tokens(l)
    if (t[0] === 'devinfo') return void s.write(`OK devinfo productname "DM3"\n`)
    if (t[0] === 'get') {
      if (this.silent) return
      const k = t.slice(1, 4).join(' ').replace('MIXER:Current/', '')
      const v = this.params.get(k)
      return void s.write(v === undefined ? `ERROR get ${t[1]} ${t[2]} ${t[3]} InvalidArgument\n` : `OK get ${t[1]} ${t[2]} ${t[3]} ${v} "x"\n`)
    }
    if (t[0] === 'set') {
      const k = t.slice(1, 4).join(' ').replace('MIXER:Current/', '')
      this.params.set(k, +t[4])
      for (const c of this.clients) c.write(`NOTIFY set ${t[1]} ${t[2]} ${t[3]} ${t[4]} "x"\n`)
      return
    }
    if (t[0] === 'ssinfo_ex') { const n = this.scenes[t[1]]?.[+t[2]]; return void s.write(n === undefined ? `ERROR ssinfo_ex ${t[1]} ${t[2]} InvalidArgument\n` : `OK ssinfo_ex ${t[1]} ${t[2]} "${n}" ""\n`) }
    if (t[0] === 'ssrecall_ex') { this.recalled.push(`${t[1]} ${t[2]}`); for (const c of this.clients) c.write(`NOTIFY sscurrent_ex ${t[1]} ${t[2]}\n`); return }
  }
}
