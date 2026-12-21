/**
 * A receiver driven by a small "protocol" table, for makes whose protocol is plain text over TCP or UDP.
 * The connection, retry, polling and state handling live here; a make only says what to send and how to read replies.
 * Used first for the TEMPLATES in templates.ts (Sennheiser, Audio-Technica): their command slots are empty until we
 * have the spec, so they connect but send nothing and refuse to mute. Fill a slot in and it works.
 */
import { EventEmitter } from 'node:events'
import { createSocket, type Socket as UdpSocket } from 'node:dgram'
import { createConnection, type Socket } from 'node:net'
import type { Result, WirelessChannel, WirelessDriver, WirelessStatus } from './wireless.js'

/** What one reply told us about one channel (1-based). Leave out what it did not say. */
export type ChannelUpdate = { ch: number; name?: string; muted?: boolean; battBars?: number | null; rfDbm?: number | null; audioDb?: number | null; antenna?: string }

export interface Protocol {
  transport: 'tcp' | 'udp'
  /** Lines to send right after connecting (and again every `pollMs` for UDP subscriptions, which expire). */
  hello(channels: number): string[]
  /** Lines to send every `pollMs` to refresh battery and the like. */
  poll?(channels: number): string[]
  pollMs?: number
  /** Turns one reply line (or datagram) into updates; unknown text gives []. */
  parse(line: string): ChannelUpdate[]
  /** The line that mutes or unmutes; null when this make cannot do it yet. */
  mute(ch: number, on: boolean): string | null
  /** Line ending to send (default \n). */
  eol?: string
}

type Chan = { name: string; muted: boolean | null; battBars: number | null; rfDbm: number | null; audioDb: number | null; audioAt: number; antenna: string }
const STALE_MS = 3000

export class ProtocolReceiver extends EventEmitter<{ status: [WirelessStatus]; change: [] }> implements WirelessDriver {
  status: WirelessStatus = 'down'
  private tcp: Socket | null = null
  private udp: UdpSocket | null = null
  private retry: NodeJS.Timeout | null = null
  private poll: NodeJS.Timeout | null = null
  private stopped = false
  private buf = ''
  private chans: Chan[]

  constructor(
    private cfg: { id: string; host: string; port: number; channels: number },
    private proto: Protocol,
    private log: (m: string) => void,
    private now: () => number = Date.now,
  ) {
    super()
    this.chans = Array.from({ length: cfg.channels }, (_, i) => ({ name: `Channel ${i + 1}`, muted: null, battBars: null, rfDbm: null, audioDb: null, audioAt: 0, antenna: '-' }))
  }

  get id() { return this.cfg.id }
  get channelCount() { return this.cfg.channels }

  channels(): WirelessChannel[] {
    const t = this.now()
    return this.chans.map((c, i) => ({ rx: this.cfg.id, ch: i + 1, name: c.name, muted: c.muted, battBars: c.battBars, rfDbm: c.rfDbm, audioDb: t - c.audioAt > STALE_MS ? null : c.audioDb, antenna: c.antenna }))
  }

  connect() {
    if (this.stopped || this.tcp || this.udp) return
    this.set('connecting')
    if (this.proto.transport === 'tcp') this.connectTcp(); else this.connectUdp()
  }

  private connectTcp() {
    const s = createConnection({ host: this.cfg.host, port: this.cfg.port })
    this.tcp = s; this.buf = ''
    s.setNoDelay(true)
    s.on('connect', () => { this.log(`wireless ${this.cfg.id}: connected ${this.cfg.host}:${this.cfg.port}`); this.set('connected'); this.start() })
    s.on('data', (d) => this.onText(d.toString(), true))
    s.on('error', () => {})
    s.on('close', () => {
      this.tcp = null; this.stopPoll(); this.set('down')
      if (!this.stopped) this.retry = setTimeout(() => { this.retry = null; this.connect() }, 3000)
    })
  }

  /** UDP has no connection: we are "connected" once the receiver has answered something we understand. */
  private connectUdp() {
    const u = createSocket('udp4')
    this.udp = u
    u.on('message', (m) => this.onText(m.toString(), false))
    u.on('error', (e) => this.log(`wireless ${this.cfg.id}: udp ${e.message}`))
    u.bind(0, () => this.start())
  }

  private start() {
    this.send(this.proto.hello(this.cfg.channels))
    const every = this.proto.pollMs ?? 30_000
    this.poll = setInterval(() => {
      if (this.proto.transport === 'udp') this.send(this.proto.hello(this.cfg.channels)) // renew the subscription
      this.send(this.proto.poll?.(this.cfg.channels) ?? [])
      if (this.proto.transport === 'udp' && this.status === 'connected' && this.now() - this.lastHeard > every * 3) this.set('connecting')
    }, every)
  }
  private lastHeard = 0

  private send(lines: string[]) {
    const eol = this.proto.eol ?? '\n'
    for (const l of lines) {
      if (this.tcp) this.tcp.write(l + eol)
      else this.udp?.send(l + eol, this.cfg.port, this.cfg.host)
    }
  }

  private onText(text: string, stream: boolean) {
    let parts: string[]
    if (stream) { this.buf += text; const p = this.buf.split(/\r?\n/); this.buf = p.pop() ?? ''; if (this.buf.length > 4096) this.buf = ''; parts = p } else parts = text.split(/\r?\n/)
    let changed = false
    for (const line of parts) {
      if (!line.trim()) continue
      let ups: ChannelUpdate[] = []
      try { ups = this.proto.parse(line) } catch { ups = [] }
      for (const u of ups) {
        const c = this.chans[u.ch - 1]
        if (!c) continue
        if (u.name !== undefined) c.name = u.name.slice(0, 40)
        if (u.muted !== undefined) c.muted = u.muted
        if (u.battBars !== undefined) c.battBars = u.battBars === null ? null : Math.min(5, Math.max(0, u.battBars))
        if (u.rfDbm !== undefined) c.rfDbm = u.rfDbm
        if (u.audioDb !== undefined) { c.audioDb = u.audioDb; c.audioAt = this.now() }
        if (u.antenna !== undefined) c.antenna = u.antenna
        changed = true
      }
      if (ups.length) { this.lastHeard = this.now(); if (this.status !== 'connected') this.set('connected') }
    }
    if (changed) this.emit('change')
  }

  setMute(ch: number, on: boolean): Result {
    if (!Number.isInteger(ch) || ch < 1 || ch > this.cfg.channels) return { ok: false, reason: `channel must be 1-${this.cfg.channels}` }
    const line = this.proto.mute(ch, on)
    if (line === null) return { ok: false, reason: 'this make is still a template: muting is not written yet' }
    if (this.status !== 'connected') return { ok: false, reason: 'receiver not connected' }
    this.send([line])
    return { ok: true }
  }

  private stopPoll() { if (this.poll) clearInterval(this.poll); this.poll = null }
  private set(s: WirelessStatus) { if (this.status === s) return; this.status = s; this.emit('status', s); this.emit('change') }

  close() {
    this.stopped = true
    if (this.retry) clearTimeout(this.retry)
    this.stopPoll()
    this.tcp?.destroy(); this.tcp = null
    try { this.udp?.close() } catch { /* already closed */ }
    this.udp = null
  }
}
