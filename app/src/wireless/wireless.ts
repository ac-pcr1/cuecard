/**
 * Wireless-microphone role. One WirelessDriver per receiver; the rest of the app (control,
 * API, page) only knows this interface, so another make is a new driver, not a rewrite.
 */
import type { EventEmitter } from 'node:events'
import type { ReceiverDef, RoomConfig } from '../room/config.js'
import { ShureReceiver } from './shure.js'
import { ProtocolReceiver } from './template.js'
import { AUDIO_TECHNICA_IP, SENNHEISER_G4, SENNHEISER_SSC1 } from './templates.js'

export type Result = { ok: boolean; reason?: string }
export type WirelessStatus = 'connected' | 'connecting' | 'down'

export type WirelessChannel = {
  rx: string
  ch: number
  name: string
  muted: boolean | null
  /** 0-5, null when unknown. */
  battBars: number | null
  rfDbm: number | null
  /** null when no recent level (no signal). */
  audioDb: number | null
  antenna: string
  /** Read from the receiver where it reports them (Shure): MHz text, gain in dB (read only), transmitter model. */
  freqMhz?: string | null
  gainDb?: number | null
  txType?: string | null
  /** Transmitter battery run time in minutes, and an interference warning (null = none). */
  runMins?: number | null
  interference?: string | null
  /** Group and channel as the receiver reports them, e.g. "01,65". */
  group?: string | null
}

export interface WirelessDriver extends EventEmitter<{ status: [WirelessStatus]; change: [] }> {
  readonly id: string
  readonly status: WirelessStatus
  readonly channelCount: number
  channels(): WirelessChannel[]
  connect(): void
  close(): void
  /** Channels are 1-based. */
  setMute(ch: number, on: boolean): Result
  /** Receiver input gain in dB. Optional: a driver without it answers "not supported". */
  setGain?(ch: number, db: number): Result
}

/** The gain the app will set: the receiver allows more, but a slip of the finger should not blast the room. */
export const GAIN_MIN_DB = -18
export const GAIN_MAX_DB = 20

/** The wireless makes this build can talk to. Add a make here (and a driver file) to support another. */
export type WirelessMake = { id: string; label: string; port: number; create(r: ReceiverDef, log: (m: string) => void): WirelessDriver }
export const WIRELESS_MAKES: WirelessMake[] = [
  { id: 'shure-cmd', label: 'Shure (SLX-D, ULX-D, QLX-D, Axient: command port 2202)', port: 2202, create: (r, log) => new ShureReceiver(r, log) },
  // TEMPLATES: connect and listen, send nothing, refuse to mute until their commands are filled in (see templates.ts).
  { id: 'sennheiser-ssc1', label: 'Sennheiser SSCv1: SL, EW-DX EM, TCC2 (UDP 45) [template, not working yet]', port: 45, create: (r, log) => new ProtocolReceiver(r, SENNHEISER_SSC1, log) },
  { id: 'sennheiser-g4', label: 'Sennheiser EM G4 / SR IEM G4 (UDP 53212) [template, not working yet]', port: 53212, create: (r, log) => new ProtocolReceiver(r, SENNHEISER_G4, log) },
  { id: 'audio-technica-ip', label: 'Audio-Technica ESW, System 20 PRO, 3000 series (TCP 17200, 3000 series 17300) [template, not working yet]', port: 17200, create: (r, log) => new ProtocolReceiver(r, AUDIO_TECHNICA_IP, log) },
]

/** One driver per receiver, by the make set on that receiver (older config: the top-level driver). */
export function createWirelessDrivers(cfg: RoomConfig['wireless'], log: (m: string) => void): WirelessDriver[] {
  const out: WirelessDriver[] = []
  for (const r of cfg.receivers) {
    if (!r.host) continue
    const make = WIRELESS_MAKES.find((m) => m.id === (r.driver || cfg.driver))
    if (!make) { log(`wireless: receiver "${r.id}" uses make "${r.driver}", which this build does not support; it is ignored`); continue }
    out.push(make.create(r, log))
  }
  return out
}

export type WirelessState = {
  receivers: { id: string; status: WirelessStatus; channels: WirelessChannel[] }[]
  worst: 'ok' | 'warn' | 'bad' | 'none'
}

/** All receivers: guard, dry-run for writes, and the combined state for the page and API. */
export class WirelessControl {
  constructor(readonly drivers: WirelessDriver[], private opts: { dryRun: boolean; log: (m: string) => void }) {}

  get dryRun() { return this.opts.dryRun }

  connect() { for (const d of this.drivers) d.connect() }
  close() { for (const d of this.drivers) d.close() }

  mute(rx: string, ch: number, on: boolean): Result & { dryRun?: boolean } {
    const d = this.drivers.find((x) => x.id === rx)
    if (!d) return { ok: false, reason: 'no such receiver' }
    if (!Number.isInteger(ch) || ch < 1 || ch > d.channelCount) return { ok: false, reason: `channel must be a whole number from 1 to ${d.channelCount}` }
    if (this.opts.dryRun) {
      this.opts.log(`[dry-run] wireless would ${on ? 'mute' : 'unmute'} ${rx} channel ${ch}`)
      return { ok: true, dryRun: true }
    }
    return d.setMute(ch, on)
  }

  gain(rx: string, ch: number, db: number): Result & { dryRun?: boolean } {
    const d = this.drivers.find((x) => x.id === rx)
    if (!d) return { ok: false, reason: 'no such receiver' }
    if (!Number.isInteger(ch) || ch < 1 || ch > d.channelCount) return { ok: false, reason: `channel must be a whole number from 1 to ${d.channelCount}` }
    if (!Number.isInteger(db) || db < GAIN_MIN_DB || db > GAIN_MAX_DB) return { ok: false, reason: `gain must be a whole number from ${GAIN_MIN_DB} to ${GAIN_MAX_DB} dB` }
    if (!d.setGain) return { ok: false, reason: 'this receiver make cannot set gain from here' }
    if (this.opts.dryRun) {
      this.opts.log(`[dry-run] wireless would set ${rx} channel ${ch} gain to ${db} dB`)
      return { ok: true, dryRun: true }
    }
    return d.setGain(ch, db)
  }

  state(): WirelessState {
    const receivers = this.drivers.map((d) => ({ id: d.id, status: d.status, channels: d.channels() }))
    let worst: WirelessState['worst'] = receivers.length ? 'ok' : 'none'
    for (const r of receivers) {
      if (r.status !== 'connected' || r.channels.some((c) => c.battBars !== null && c.battBars <= 1)) worst = 'bad'
      else if (worst === 'ok' && r.channels.some((c) => c.battBars === 2)) worst = 'warn'
    }
    return { receivers, worst }
  }
}
