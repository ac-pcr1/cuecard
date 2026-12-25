/**
 * DLZ Creator connection: Socket.IO client to the mixer's own hub on port 80.
 * Protocol (from bitfocus/companion-module-mackie-dlzcreator v1.2, build 1731):
 *   event 'message'; send {cmd:'INIT', id} -> {cmd:'INIT', id, data:{...all keys}}
 *   then the hub pushes {key: value} deltas to every client; writes are {key: value}.
 */
import { EventEmitter } from 'node:events'
import { io, type Socket } from 'socket.io-client'
import { WriteQueue, checkCommand, type Value } from './guard.js'
import { decodeVu, isVuMessage, type MeterFrame } from './meters.js'
import type { Mixer } from '../mixer/mixer.js'

export type Scalar = number | string

export interface DlzEvents {
  ready: [state: ReadonlyMap<string, Scalar>]
  change: [key: string, value: Scalar, previous: Scalar | undefined]
  meters: [frame: MeterFrame]
  status: [status: ConnectionStatus]
  write: [batch: Record<string, Value>, dryRun: boolean]
  command: [cmd: string, args: Record<string, unknown> | undefined, dryRun: boolean]
  reply: [cmd: string, data: unknown]
}

export type ConnectionStatus = 'disconnected' | 'connecting' | 'syncing' | 'ready'

export type DlzOptions = {
  host: string
  port?: number
  /** When true (default), writes are logged and emitted but never sent to the mixer. */
  dryRun?: boolean
  writeIntervalMs?: number
}

export class DlzConnection extends EventEmitter<DlzEvents> implements Mixer {
  readonly state = new Map<string, Scalar>()
  status: ConnectionStatus = 'disconnected'
  dryRun: boolean
  lastMeterAt = 0
  model: string = 'unknown'
  /** Last SNAP_LIST reply, as names. The reply's shape is a guess until the probe sees it. */
  snapshots: string[] = []
  private socket: Socket | null = null
  private nextId = 1
  private queue: WriteQueue

  constructor(private opts: DlzOptions) {
    super()
    this.dryRun = opts.dryRun ?? true
    this.queue = new WriteQueue((batch) => this.sendBatch(batch), opts.writeIntervalMs ?? 100)
  }

  connect(): void {
    const url = `http://${this.opts.host}:${this.opts.port ?? 80}`
    this.setStatus('connecting')
    this.socket = io(url, { transports: ['websocket'], reconnection: true, reconnectionDelay: 3000, timeout: 8000 })
    this.socket.on('connect', () => {
      this.setStatus('syncing')
      this.socket!.emit('message', { cmd: 'INIT', id: this.nextId++ })
    })
    this.socket.on('disconnect', () => {
      // a write still waiting would be held by the socket and land after the reconnect, long after it was meant
      this.queue.stop()
      this.state.clear()
      this.setStatus('disconnected')
    })
    this.socket.on('connect_error', () => this.setStatus('disconnected'))
    this.socket.on('message', (msg: unknown) => this.receive(msg))
    // Meter frames may arrive on their own event name; accept any event carrying cmd:'VU'.
    this.socket.onAny((event: string, msg: unknown) => {
      if (event !== 'message' && isVuMessage(msg)) this.receive(msg)
    })
  }

  receive(msg: unknown): void {
    if (Array.isArray(msg)) return msg.forEach((m) => this.receive(m))
    if (!msg || typeof msg !== 'object') return
    const m = msg as Record<string, any>
    if (m.cmd === 'INIT' && m.data && typeof m.data === 'object') {
      this.state.clear()
      for (const [k, v] of Object.entries(m.data)) if (typeof v === 'number' || typeof v === 'string') this.state.set(k, v)
      this.model = this.state.has('i.3.gain') ? 'DLZ Creator' : this.state.has('v.0.mix') ? 'DLZ Creator XS' : 'unknown'
      this.setStatus('ready')
      this.emit('ready', this.state)
      this.command('SNAP_LIST') // read-only; fills the console's snapshot list
      return
    }
    if (m.cmd === 'VU') {
      const frame = decodeVu(m)
      if (frame) {
        this.lastMeterAt = frame.at
        this.emit('meters', frame)
      }
      return
    }
    if ('cmd' in m) {
      // replies to our commands (e.g. SNAP_LIST); the core only records the snapshot list
      if (m.cmd === 'SNAP_LIST') this.snapshots = parseSnapList(m.data ?? m.args)
      this.emit('reply', String(m.cmd), m.data ?? m.args)
      return
    }
    for (const [k, raw] of Object.entries(m)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue
      const v = typeof raw === 'boolean' ? Number(raw) : raw
      if (typeof v !== 'number' && typeof v !== 'string') continue
      const prev = this.state.get(k)
      if (prev !== v) {
        this.state.set(k, v)
        this.emit('change', k, v, prev)
      }
    }
  }

  /** Queue a guarded write. Returns false with a reason if the guard refuses it. */
  set(key: string, value: Value): { ok: boolean; reason?: string } {
    if (this.status !== 'ready') return { ok: false, reason: 'mixer not synchronized' }
    return this.queue.enqueue(key, value)
  }

  /** Send a guarded command. In dry run it is logged (event 'command') and not sent. */
  command(cmd: string, args?: Record<string, unknown>): { ok: boolean; reason?: string; dryRun?: boolean } {
    if (this.status !== 'ready') return { ok: false, reason: 'mixer not synchronized' }
    const c = checkCommand(cmd, args)
    if (!c.ok) return { ok: false, reason: c.reason }
    this.queue.flush() // send pending key writes first (e.g. a bank change before a pad press)
    const dry = this.dryRun && !c.read // reads (SNAP_LIST) go out even in dry run
    this.emit('command', cmd, c.args, dry)
    if (dry) return { ok: true, dryRun: true }
    this.socket?.emit('message', { cmd, id: this.nextId++, ...(c.args ? { args: c.args } : {}) })
    return { ok: true }
  }

  private reqChain: Promise<unknown> = Promise.resolve()
  /** Send a read command and wait for the console's reply to it (one at a time, so replies are not mixed up). */
  request(cmd: string, args?: Record<string, unknown>, timeoutMs = 4000): Promise<{ ok: boolean; data?: unknown; reason?: string }> {
    const run = () => new Promise<{ ok: boolean; data?: unknown; reason?: string }>((resolve) => {
      const on = (c: string, d: unknown) => { if (c === cmd) { clearTimeout(timer); this.off('reply', on); resolve({ ok: true, data: d }) } }
      const timer = setTimeout(() => { this.off('reply', on); resolve({ ok: false, reason: 'no answer from the mixer' }) }, timeoutMs)
      this.on('reply', on)
      const r = this.command(cmd, args)
      if (!r.ok || r.dryRun) { clearTimeout(timer); this.off('reply', on); resolve({ ok: false, reason: r.reason ?? 'not sent (dry run)' }) }
    })
    const p = this.reqChain.then(run, run)
    this.reqChain = p.catch(() => undefined)
    return p
  }

  num(key: string, fallback = 0): number {
    const v = this.state.get(key)
    return typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && !isNaN(+v) ? +v : fallback
  }

  private sendBatch(batch: Record<string, Value>): void {
    this.emit('write', batch, this.dryRun)
    if (this.dryRun) return
    this.socket?.emit('message', batch)
    // The console does not echo a client's own writes back, so record what we sent (already guarded and
    // clamped) or our state, and every page driven by it, would keep showing the old value.
    this.receive(batch)
  }

  private setStatus(s: ConnectionStatus): void {
    if (this.status === s) return
    this.status = s
    this.emit('status', s)
  }

  close(): void {
    this.queue.stop()
    this.socket?.removeAllListeners()
    this.socket?.close()
    this.socket = null
    this.setStatus('disconnected')
  }
}

/** Accepts ['a','b'], [{name:'a'}], {list:[...]} or {snapshots:[...]}; anything else gives []. */
export function parseSnapList(d: unknown): string[] {
  const arr = Array.isArray(d) ? d : d && typeof d === 'object' ? ((d as any).list ?? (d as any).snapshots ?? (d as any).names) : null
  if (!Array.isArray(arr)) return []
  return arr
    .map((x) => (typeof x === 'string' ? x : x && typeof x === 'object' && typeof (x as any).name === 'string' ? (x as any).name : null))
    .filter((x): x is string => !!x && x.length <= 64)
    .slice(0, 200)
}
