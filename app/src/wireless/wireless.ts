/**
 * Wireless-microphone role. One WirelessDriver per receiver; the rest of the app (control,
 * API, page) only knows this interface, so another make is a new driver, not a rewrite.
 */
import type { EventEmitter } from 'node:events'
import type { RoomConfig } from '../room/config.js'
import { ShureReceiver } from './shure.js'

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
}

/** Picks the driver named in room.json. Add new makes and models here. */
export function createWirelessDrivers(cfg: RoomConfig['wireless'], log: (m: string) => void): WirelessDriver[] {
  switch (cfg.driver) {
    case 'shure-cmd': return cfg.receivers.filter((r) => r.host).map((r) => new ShureReceiver(r, log))
    default: return []
  }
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
