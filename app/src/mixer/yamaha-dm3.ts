/**
 * Yamaha DM3 (and the same family: DM7, TF) over the ASCII remote-control protocol (RCP) on TCP.
 *
 * One command per line, `\n` ended. What we use:
 *   get MIXER:Current/InCh/Fader/Level 0 0       -> OK get MIXER:Current/InCh/Fader/Level 0 0 -1000 "-10.00"
 *   set MIXER:Current/InCh/Fader/Level 0 0 -1000    (value in 0.01 dB, -32768 = true -inf)
 *   set MIXER:Current/InCh/Fader/On 0 0 1           (On 1 = channel on = NOT muted)
 *   devinfo productname                          -> OK devinfo productname "DM3"
 *   ssrecall_ex scene_a 3                        (scenes live in banks scene_a / scene_b, counted from 0)
 *   ssinfo_ex scene_a 3                          (scene name; separate query)
 * The console also pushes `NOTIFY set <path> <x> <y> <value> "<text>"` when anything moves, and
 * `NOTIFY sscurrent_ex scene_a 3` on a scene recall. `ERROR ... InvalidArgument` just means "no such thing".
 *
 * Sources: Yamaha's "DM3 Series OSC Specifications" v1.0.0 (parameter paths, section names, channel counts, value
 * scaling, scene commands: the OSC form is /yosc:req/set/MIXER:Current/InCh/Fader/Level/1/1 -32768 over UDP 49900,
 * counted from 1) and the ShowRevue / Cuez notes in docs/reference-notes.md (the RCP text form over TCP, counted
 * from 0, with get and NOTIFY). Nothing here has met a real DM3 yet: the first dry run settles the RCP details.
 * Meters are not read (UNCONFIRMED command), so auto-mix cannot run on this make yet; faders, mutes, fades,
 * scenes and SAFE all work from the console's own state.
 */
import { EventEmitter } from 'node:events'
import { createConnection, type Socket } from 'node:net'
import type { Mixer, MixerEvents, MixerOptions, ConnectionStatus, Scalar, Value } from './mixer.js'

/** Our key (`i.0`, `p.0`, `m`) -> a console channel, written "InCh 1" (section and the number shown on the desk). */
export type ChannelMap = Record<string, string>

/** Placeholder defaults (the section names are from Yamaha's spec; which channel is what is ours to set): mics on CH1-4, music on CH5, Zoom (far end) on CH6, main on ST. */
export const DM3_DEFAULT_MAP: ChannelMap = {
  'i.0': 'InCh 1', 'i.1': 'InCh 2', 'i.2': 'InCh 3', 'i.3': 'InCh 4',
  'p.0': 'InCh 5', 'p.1': 'InCh 6', 'm': 'St 1',
}

/**
 * Sections a channel may live in, with how many the DM3 has (Yamaha "DM3 Series OSC Specifications" v1.0.0, table of
 * max channel numbers). A map pointing anywhere else is refused, so nothing outside faders of these is ever written.
 */
export const DM3_SECTIONS = { InCh: 16, StInCh: 2, FxRtnCh: 4, Mix: 6, St: 2, Mtrx: 2, Fx: 2 } as const

const SILENCE = -32768
const FLOOR_DB = -96

export function parseChannel(s: string): { section: string; index: number } | null {
  const m = /^([A-Za-z]+)\s+(\d{1,3})$/.exec(String(s).trim())
  if (!m || !Object.hasOwn(DM3_SECTIONS, m[1])) return null
  const max = DM3_SECTIONS[m[1] as keyof typeof DM3_SECTIONS]
  if (+m[2] < 1 || +m[2] > max) return null
  return { section: m[1], index: +m[2] - 1 }
}

/** Splits one RCP line into words, keeping "quoted text" together (backslash escapes a quote). */
export function tokens(line: string): string[] {
  const out: string[] = []
  const re = /"((?:\\.|[^"\\])*)"|(\S+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(line))) out.push(m[1] !== undefined ? m[1].replace(/\\(.)/g, '$1') : m[2])
  return out
}

export const toDb = (v: number) => (v <= FLOOR_DB * 100 ? FLOOR_DB : v / 100)
export const fromDb = (db: number) => (db <= FLOOR_DB ? SILENCE : Math.round(Math.min(6, db) * 100))

type Pending = { key: string; line: string }

export class YamahaDm3 extends EventEmitter<MixerEvents> implements Mixer {
  readonly state = new Map<string, Scalar>()
  status: ConnectionStatus = 'disconnected'
  dryRun: boolean
  lastMeterAt = 0
  model = 'unknown'
  snapshots: string[] = []
  /** Faders, mutes and scenes only: no pads, FX, player, recorder or headphone mixes. */
  readonly features = [] as const
  /** What the console says is the current scene, e.g. "A3" (also in state as `snapshot`). */
  private sock: Socket | null = null
  private buf = ''
  private map: Array<{ key: string; section: string; index: number }> = []
  private awaiting = new Set<string>() // `get` replies still owed during sync
  private scenes: Array<{ label: string; bank: 'scene_a' | 'scene_b'; index: number }> = []
  private pending = new Map<string, Pending>()
  private lastSent = new Map<string, number>()
  private flushTimer: NodeJS.Timeout | null = null
  private retry: NodeJS.Timeout | null = null
  private keepAlive: NodeJS.Timeout | null = null
  private syncTimer: NodeJS.Timeout | null = null
  private scanTimer: NodeJS.Timeout | null = null
  private closed = false
  private log: (m: string) => void

  constructor(private opts: MixerOptions) {
    super()
    this.dryRun = opts.dryRun ?? true
    this.log = opts.log ?? (() => {})
    const raw = opts.map && Object.keys(opts.map).length ? opts.map : DM3_DEFAULT_MAP
    for (const [key, ch] of Object.entries(raw)) {
      const c = parseChannel(ch)
      if (!c) { this.log(`dm3: channel "${ch}" for ${key} is not understood (use e.g. "InCh 3"); skipped`); continue }
      if (!/^(i\.[0-9]+|p\.[0-9]+|s|m|[a-z]\.[0-9]+)$/.test(key)) { this.log(`dm3: key "${key}" is not one of ours; skipped`); continue }
      this.map.push({ key, ...c })
    }
  }

  connect(): void {
    this.closed = false
    this.setStatus('connecting')
    const sock = createConnection({ host: this.opts.host, port: this.opts.port ?? 49280 })
    this.sock = sock
    sock.setEncoding('utf8')
    sock.setNoDelay(true)
    sock.setTimeout(35_000, () => sock.destroy()) // a console that stops answering the keep-alive is gone
    sock.on('connect', () => {
      this.setStatus('syncing')
      this.buf = ''
      this.state.clear()
      this.awaiting.clear()
      this.rawSend('devinfo productname')
      for (const c of this.map) {
        for (const p of this.paths(c)) {
          this.awaiting.add(p.req)
          this.rawSend(`get ${p.req}`)
        }
      }
      this.syncTimer = setTimeout(() => this.finishSync(), 4000) // a console that skips some replies still becomes ready
      this.keepAlive = setInterval(() => this.rawSend('devinfo productname'), 10_000)
      if (!this.awaiting.size) this.finishSync()
    })
    sock.on('data', (d: string) => {
      this.buf += d
      let i: number
      while ((i = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, i).replace(/\r$/, '')
        this.buf = this.buf.slice(i + 1)
        if (line) this.receive(line)
      }
      if (this.buf.length > 65536) this.buf = ''
    })
    sock.on('error', () => {})
    sock.on('close', () => {
      this.clearTimers()
      this.pending.clear() // or the next write after reconnecting would send these too
      this.pendingValue.clear()
      this.state.clear()
      this.setStatus('disconnected')
      if (!this.closed) this.retry = setTimeout(() => this.connect(), 3000)
    })
  }

  /** The two console parameters behind one of our channels. */
  private paths(c: { section: string; index: number }) {
    const base = `MIXER:Current/${c.section}/Fader`
    return [
      { req: `${base}/Level ${c.index} 0`, kind: 'level' as const },
      { req: `${base}/On ${c.index} 0`, kind: 'on' as const },
    ]
  }

  receive(line: string): void {
    const t = tokens(line)
    const head = t[0]
    if (head === 'OK' || head === 'NOTIFY') {
      const verb = t[1]
      if ((verb === 'get' || verb === 'set') && t.length >= 6) return this.param(t[2], +t[3], +t[4], +t[5], `${t[2]} ${t[3]} ${t[4]}`, head === 'OK' && verb === 'get')
      if (verb === 'devinfo' && t[2] === 'productname' && t[3]) { this.model = t[3]; return }
      if (verb === 'sscurrent_ex' && t[2] && t[3] !== undefined) { this.noteScene(t[2], +t[3]); return }
      if (verb === 'ssinfo_ex' && t[2] && t[3] !== undefined) { this.sceneName(t[2], +t[3], t[4] ?? ''); return }
    } else if (head === 'ERROR') {
      // "no such parameter": drop what we were waiting for; harmless for probes
      if (t[1] === 'get') { this.awaiting.delete(`${t[2]} ${t[3]} ${t[4]}`); this.checkSync() }
      else this.log(`dm3: console said ${line}`)
    }
  }

  private param(path: string, x: number, y: number, v: number, req: string, isGet: boolean): void {
    const m = /^MIXER:Current\/([A-Za-z]+)\/Fader\/(Level|On)$/.exec(path)
    if (m && Number.isFinite(v)) {
      const c = this.map.find((e) => e.section === m[1] && e.index === x && y === 0)
      if (c) {
        const key = m[2] === 'Level' ? `${c.key}.mix` : `${c.key}.mute`
        const val = m[2] === 'Level' ? toDb(v) : v ? 0 : 1
        const prev = this.state.get(key)
        if (prev !== val) {
          this.state.set(key, val)
          if (this.status === 'ready') this.emit('change', key, val, prev)
        }
      }
    }
    if (isGet) { this.awaiting.delete(req); this.checkSync() }
  }

  private checkSync(): void { if (this.status === 'syncing' && !this.awaiting.size) this.finishSync() }

  private finishSync(): void {
    if (this.syncTimer) clearTimeout(this.syncTimer)
    this.syncTimer = null
    if (this.status !== 'syncing') return
    this.awaiting.clear()
    this.setStatus('ready')
    this.emit('ready', this.state)
    this.command('SNAP_LIST')
  }

  private noteScene(bank: string, i: number): void {
    if (!Number.isFinite(i)) return
    const label = `${bank === 'scene_b' ? 'B' : 'A'}${i + 1}`
    const known = this.scenes.find((s) => s.bank === bank && s.index === i)
    this.state.set('snapshot', known ? known.label : label)
    this.emit('change', 'snapshot', known ? known.label : label, undefined)
  }

  private sceneName(bank: string, i: number, name: string): void {
    if (bank !== 'scene_a' && bank !== 'scene_b') return
    if (!name.trim() || this.scenes.length >= 200) return
    this.scenes.push({ bank, index: i, label: `${bank === 'scene_b' ? 'B' : 'A'}${i + 1} ${name.trim().slice(0, 40)}` })
    this.snapshots = this.scenes.map((s) => s.label)
  }

  /** Guarded write of one of our keys. Only fader level and mute of mapped channels; anything else is refused. */
  set(key: string, value: Value): { ok: boolean; reason?: string } {
    if (this.status !== 'ready') return { ok: false, reason: 'mixer not synchronized' }
    const m = /^(.+)\.(mix|mute)$/.exec(key)
    const c = m && this.map.find((e) => e.key === m[1])
    if (!m || !c) return { ok: false, reason: `key not available on this mixer: ${key}` }
    if (typeof value !== 'number' || !Number.isFinite(value)) return { ok: false, reason: `non-numeric value for ${key}` }
    const [level, on] = this.paths(c)
    const line = m[2] === 'mix'
      ? `set ${level.req} ${fromDb(value)}`
      : `set ${on.req} ${value ? 0 : 1}`
    const sent = m[2] === 'mix' ? Math.min(6, Math.max(FLOOR_DB, value)) : value ? 1 : 0
    this.pending.set(key, { key, line })
    this.pendingValue.set(key, sent)
    this.schedule()
    return { ok: true }
  }
  private pendingValue = new Map<string, number>()

  private schedule(): void {
    if (this.flushTimer) return
    this.flushTimer = setTimeout(() => { this.flushTimer = null; this.flush() }, 50)
  }

  private flush(): void {
    const now = Date.now()
    const batch: Record<string, Value> = {}
    for (const [k, p] of this.pending) {
      if (now - (this.lastSent.get(k) ?? 0) < 100) continue
      this.lastSent.set(k, now)
      this.pending.delete(k)
      batch[k] = this.pendingValue.get(k) ?? 0
      this.pendingValue.delete(k)
      if (this.dryRun) this.log(`[dry-run] dm3 would send: ${p.line}`)
      else this.rawSend(p.line)
    }
    if (Object.keys(batch).length) this.emit('write', batch, this.dryRun)
    if (this.pending.size) this.schedule()
  }

  /** Scene commands. SNAP_LIST re-reads scene names (a read, so it runs in dry run too); SNAP_LOAD recalls one. */
  command(cmd: string, args?: Record<string, unknown>): { ok: boolean; reason?: string; dryRun?: boolean } {
    if (this.status !== 'ready') return { ok: false, reason: 'mixer not synchronized' }
    if (cmd === 'SNAP_LIST') { this.emit('command', cmd, undefined, false); this.scanScenes(); return { ok: true } }
    if (cmd === 'SNAP_LOAD') {
      const name = typeof args?.name === 'string' ? args.name.trim() : ''
      const hit = this.findScene(name)
      if (!hit) return { ok: false, reason: this.scenes.length ? `no scene "${name}"` : 'scene list not read yet' }
      const line = `ssrecall_ex ${hit.bank} ${hit.index}`
      this.emit('command', cmd, { name: hit.label }, this.dryRun)
      if (this.dryRun) { this.log(`[dry-run] dm3 would send: ${line}`); return { ok: true, dryRun: true } }
      this.rawSend(line)
      return { ok: true }
    }
    return { ok: false, reason: `this mixer has no "${cmd}"` }
  }

  private findScene(name: string) {
    const n = name.toLowerCase()
    return this.scenes.find((s) => s.label.toLowerCase() === n) ?? this.scenes.find((s) => s.label.split(' ')[0].toLowerCase() === n)
  }

  private scanScenes(): void {
    if (this.scanTimer) return
    this.scenes = []
    this.snapshots = []
    const todo: string[] = []
    for (const bank of ['scene_a', 'scene_b']) for (let i = 0; i < 100; i++) todo.push(`ssinfo_ex ${bank} ${i}`)
    this.scanTimer = setInterval(() => {
      const l = todo.shift()
      if (!l || this.status !== 'ready') { clearInterval(this.scanTimer!); this.scanTimer = null; return }
      this.rawSend(l)
    }, 25)
  }

  num(key: string, fallback = 0): number {
    const v = this.state.get(key)
    return typeof v === 'number' ? v : fallback
  }

  private rawSend(line: string): void { if (this.sock && !this.sock.destroyed) this.sock.write(line + '\n') }

  private setStatus(s: ConnectionStatus): void {
    if (this.status === s) return
    this.status = s
    this.emit('status', s)
  }

  private clearTimers(): void {
    for (const t of [this.syncTimer, this.flushTimer, this.keepAlive, this.scanTimer, this.retry]) if (t) { clearTimeout(t); clearInterval(t) }
    this.syncTimer = this.flushTimer = this.keepAlive = this.scanTimer = this.retry = null
  }

  close(): void {
    this.closed = true
    this.clearTimers()
    this.pending.clear()
    this.pendingValue.clear()
    this.sock?.removeAllListeners()
    this.sock?.on('error', () => {})
    this.sock?.destroy()
    this.sock = null
    this.state.clear()
    this.setStatus('disconnected')
  }
}
