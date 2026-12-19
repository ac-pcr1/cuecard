/**
 * Wireless-microphone role. One WirelessDriver per receiver; the rest of the app (control,
 * API, page) only knows this interface, so another make is a new driver, not a rewrite.
 */
import type { EventEmitter } from 'node:events'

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
