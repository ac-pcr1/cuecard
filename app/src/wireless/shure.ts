/**
 * Shure receivers' ASCII command strings over TCP (port 2202): `< GET 1 BATT_BARS >`,
 * replies `< REP 1 BATT_BARS 004 >`, meters `< SAMPLE 1 ALL AX 100 090 >`. The only file that
 * knows Shure strings. GET strings confirmed on a real ULXD4D (2026-12-22); meter SAMPLE and all SET strings are still
 * UNCONFIRMED: see ../../WIRELESS.md.
 */
import { EventEmitter } from 'node:events'
import { createConnection, type Socket } from 'node:net'
import type { Result, WirelessChannel, WirelessDriver, WirelessStatus } from './wireless.js'

export type ShureFrame = { type: 'REP' | 'REPORT' | 'SAMPLE'; ch: number; key: string; args: string[] }

const TYPES = new Set(['REP', 'REPORT', 'SAMPLE'])

/** Pulls complete `< ... >` frames out of a stream; returns what is left over for the next chunk. */
export function parseFrames(buf: string): { frames: ShureFrame[]; rest: string } {
  const frames: ShureFrame[] = []
  let rest = buf
  for (;;) {
    const open = rest.indexOf('<')
    if (open < 0) return { frames, rest: '' }
    const close = rest.indexOf('>', open)
    if (close < 0) return { frames, rest: rest.slice(open) }
    const body = rest.slice(open + 1, close)
    rest = rest.slice(close + 1)
    const toks = (body.match(/\{[^}]*\}|\S+/g) ?? []).map((t) => t.replace(/^\{|\}$/g, ''))
    const [type, c, key, ...args] = toks
    const ch = Number(c)
    if (TYPES.has(type) && Number.isInteger(ch) && key) frames.push({ type: type as ShureFrame['type'], ch, key, args })
  }
}

export const buildGet = (ch: number, key: string) => `< GET ${ch} ${key} >`
export const buildSet = (ch: number, key: string, value: string | number) => `< SET ${ch} ${key} ${value} >`

const ANTENNA: Record<string, string> = { AX: 'A', XB: 'B', AB: 'A+B', XX: '-' }
const STALE_MS = 3000
/** ULX-D meter audio is 0-50 (dB = value - 50), seen on a real ULXD4D; the older -120 guess was for another family. */
const AUDIO_OFFSET = 50

type Chan = { name: string; muted: boolean | null; battBars: number | null; rfDbm: number | null; audioDb: number | null; audioAt: number; antenna: string; freqMhz: string | null; gainDb: number | null; txType: string | null; runMins: number | null; interference: string | null; group: string | null }

export class ShureReceiver extends EventEmitter<{ status: [WirelessStatus]; change: [] }> implements WirelessDriver {
  status: WirelessStatus = 'down'
  private sock: Socket | null = null
  private retry: NodeJS.Timeout | null = null
  private poll: NodeJS.Timeout | null = null
  private stopped = false
  private buf = ''
  private chans: Chan[]

  constructor(private cfg: { id: string; host: string; port: number; channels: number }, private log: (m: string) => void, private now: () => number = Date.now) {
    super()
    this.chans = Array.from({ length: cfg.channels }, (_, i) => ({ name: `Channel ${i + 1}`, muted: null, battBars: null, rfDbm: null, audioDb: null, audioAt: 0, antenna: '-', freqMhz: null, gainDb: null, txType: null, runMins: null, interference: null, group: null }))
  }

  get id() { return this.cfg.id }
  get channelCount() { return this.cfg.channels }

  channels(): WirelessChannel[] {
    const t = this.now()
    return this.chans.map((c, i) => ({
      rx: this.cfg.id, ch: i + 1, name: c.name, muted: c.muted, battBars: c.battBars, rfDbm: c.rfDbm,
      // no transmitter (TX_TYPE UNKN) means the audio level is just receiver noise: show no signal
      audioDb: t - c.audioAt > STALE_MS || c.txType === null ? null : c.audioDb, antenna: c.antenna,
      freqMhz: c.freqMhz, gainDb: c.gainDb, txType: c.txType, runMins: c.runMins, interference: c.interference, group: c.group,
    }))
  }

  connect() {
    if (this.stopped || this.sock) return
    this.set('connecting')
    const s = createConnection({ host: this.cfg.host, port: this.cfg.port })
    this.sock = s
    this.buf = ''
    s.setNoDelay(true)
    s.on('connect', () => { this.log(`wireless ${this.cfg.id}: connected ${this.cfg.host}:${this.cfg.port}`); this.set('connected'); this.hello() })
    s.on('data', (d) => this.onData(d.toString()))
    s.on('error', () => {})
    s.on('close', () => {
      this.sock = null
      if (this.poll) clearInterval(this.poll)
      this.poll = null
      this.set('down')
      if (!this.stopped) this.retry = setTimeout(() => { this.retry = null; this.connect() }, 3000)
    })
  }

  close() {
    this.stopped = true
    if (this.retry) clearTimeout(this.retry)
    if (this.poll) clearInterval(this.poll)
    this.sock?.destroy()
  }

  private set(s: WirelessStatus) {
    if (this.status === s) return
    this.status = s
    this.emit('status', s)
    this.emit('change')
  }

  private write(t: string) { this.sock?.write(t) }

  private hello() {
    this.write('< SET 0 METER_RATE 00500 >')
    for (let ch = 1; ch <= this.cfg.channels; ch++) for (const k of ['CHAN_NAME', 'AUDIO_MUTE', 'BATT_BARS', 'FREQUENCY', 'AUDIO_GAIN', 'TX_TYPE', 'BATT_RUN_TIME', 'RF_INT_DET', 'GROUP_CHAN']) this.write(buildGet(ch, k))
    this.poll = setInterval(() => { for (let ch = 1; ch <= this.cfg.channels; ch++) for (const k of ['BATT_BARS', 'TX_TYPE', 'BATT_RUN_TIME', 'RF_INT_DET']) this.write(buildGet(ch, k)) }, 5_000)
  }

  private onData(chunk: string) {
    const r = parseFrames(this.buf + chunk)
    this.buf = r.rest.length > 4096 ? '' : r.rest
    let changed = false
    for (const f of r.frames) {
      const c = this.chans[f.ch - 1]
      if (!c) continue
      const n = Number(f.args[0])
      if (f.type === 'SAMPLE') {
        const [ant, rf, audio] = f.args
        const rfN = Number(rf), auN = Number(audio)
        if (f.key === 'ALL' && ant && Number.isFinite(rfN) && Number.isFinite(auN)) {
          c.antenna = ANTENNA[ant] ?? '-'; c.rfDbm = rfN - 128; c.audioDb = auN - AUDIO_OFFSET; c.audioAt = this.now(); changed = true
        }
      } else if (f.key === 'BATT_BARS' && Number.isFinite(n)) { c.battBars = n === 255 ? null : Math.min(5, Math.max(0, n)); changed = true }
      else if (f.key === 'AUDIO_MUTE' && (f.args[0] === 'ON' || f.args[0] === 'OFF')) { c.muted = f.args[0] === 'ON'; changed = true }
      else if (f.key === 'CHAN_NAME' && f.args[0] !== undefined) { c.name = f.args[0].trim().slice(0, 40) || c.name; changed = true }
      else if (f.key === 'FREQUENCY' && /^\d{6}$/.test(f.args[0] ?? '')) { c.freqMhz = (Number(f.args[0]) / 1000).toFixed(3); changed = true }
      // ULX-D gain is sent as 0-60 for -18..+42 dB (confirmed on a ULXD4D: raw 006 = the panel's Gain -12 dB)
      else if (f.key === 'AUDIO_GAIN' && Number.isFinite(n)) { c.gainDb = n - 18; changed = true }
      else if (f.key === 'GROUP_CHAN' && /^\d{1,3},\d{1,3}$/.test(f.args[0] ?? '')) { c.group = f.args[0]; changed = true }
      else if (f.key === 'BATT_RUN_TIME' && Number.isFinite(n)) { c.runMins = n >= 65535 ? null : n; changed = true }
      else if (f.key === 'RF_INT_DET' && f.args[0] !== undefined) { c.interference = f.args[0] === 'NONE' ? null : f.args[0]; changed = true }
      else if (f.key === 'TX_TYPE' && f.args[0] !== undefined) { c.txType = f.args[0] === 'UNKN' ? null : f.args[0]; changed = true }
    }
    if (changed) this.emit('change')
  }

  /** ULX-D gain is 0-60 for -18..+42 dB. The reply (or the next report) updates the read-out. */
  setGain(ch: number, db: number): Result {
    if (!Number.isInteger(ch) || ch < 1 || ch > this.cfg.channels) return { ok: false, reason: `channel must be 1-${this.cfg.channels}` }
    if (!Number.isInteger(db) || db < -18 || db > 42) return { ok: false, reason: 'gain must be -18 to 42 dB' }
    if (this.status !== 'connected') return { ok: false, reason: 'receiver not connected' }
    this.write(buildSet(ch, 'AUDIO_GAIN', String(db + 18).padStart(3, '0')))
    return { ok: true }
  }

  setMute(ch: number, on: boolean): Result {
    if (!Number.isInteger(ch) || ch < 1 || ch > this.cfg.channels) return { ok: false, reason: `channel must be 1-${this.cfg.channels}` }
    if (this.status !== 'connected') return { ok: false, reason: 'receiver not connected' }
    this.write(buildSet(ch, 'AUDIO_MUTE', on ? 'ON' : 'OFF'))
    return { ok: true }
  }
}
