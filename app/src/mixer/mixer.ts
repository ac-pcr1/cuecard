/**
 * The mixer role. The rest of the app (auto-mix, profiles, show steps, console page, API) talks to a `Mixer`
 * and never to one make's protocol. A make is one driver: it speaks its own protocol and presents the room
 * in the common key vocabulary below, so the same profile and show work whatever the console is.
 *
 * Key vocabulary (the DLZ Creator's names, kept as the common form):
 *   i.0 .. i.3   mic inputs        p.0 .. p.2  player/USB/Bluetooth        s  samples        m  main
 *   <ch>.mix     fader (dB)        <ch>.mute   0 or 1                     <ch>.gain  input gain (dB)
 *   plus whatever else the make has (a driver may expose extra keys, e.g. the DLZ's f.0.bypass / f.1.bypass FX returns)
 * A driver for another console maps its own channels and parameters to these keys, both ways: it fills
 * `state` and emits `change` when the console moves, and turns `set(key, value)` into its own writes.
 */
import type { EventEmitter } from 'node:events'
import { DlzConnection } from '../dlz/connection.js'
import { YamahaDm3, DM3_DEFAULT_MAP, DM3_SECTIONS, parseChannel } from './yamaha-dm3.js'
import type { MeterFrame } from '../dlz/meters.js'

export type Value = number | string
export type Scalar = number | string
export type ConnectionStatus = 'disconnected' | 'connecting' | 'syncing' | 'ready'
export type { MeterFrame }

export interface MixerEvents {
  ready: [state: ReadonlyMap<string, Scalar>]
  change: [key: string, value: Scalar, previous: Scalar | undefined]
  meters: [frame: MeterFrame]
  status: [status: ConnectionStatus]
  write: [batch: Record<string, Value>, dryRun: boolean]
  command: [cmd: string, args: Record<string, unknown> | undefined, dryRun: boolean]
  reply: [cmd: string, data: unknown]
}

export type MixerFeature = 'pads' | 'fx' | 'player' | 'recorder' | 'aux'
export const ALL_FEATURES: ReadonlyArray<MixerFeature> = ['pads', 'fx', 'player', 'recorder', 'aux']

export interface Mixer extends EventEmitter<MixerEvents> {
  /** Common-vocabulary state, filled once the console has synced. */
  readonly state: Map<string, Scalar>
  status: ConnectionStatus
  /** Writes are logged, never sent, while true. */
  dryRun: boolean
  /** When the last meter frame arrived (ms since the epoch; 0 = never). */
  lastMeterAt: number
  /** What the console reported itself as ('unknown' until synced). */
  model: string
  /** What this make has beyond faders, mutes and scenes: the Console page hides the rest. Absent = everything (the DLZ). */
  readonly features?: ReadonlyArray<MixerFeature>
  /** Scene / snapshot names the console reports (may be empty). */
  snapshots: string[]
  connect(): void
  close(): void
  /** A guarded write of one key. Refusals say why. */
  set(key: string, value: Value): { ok: boolean; reason?: string }
  /** A guarded console command (snapshot recall, pads...). A make that lacks it refuses. */
  command(cmd: string, args?: Record<string, unknown>): { ok: boolean; reason?: string; dryRun?: boolean }
  /** Optional: send a read command and wait for its reply (the DLZ driver has it). */
  request?(cmd: string, args?: Record<string, unknown>, timeoutMs?: number): Promise<{ ok: boolean; data?: unknown; reason?: string }>
  num(key: string, fallback?: number): number
}

/** `map` = which console channel each of our keys is (makes that need it, e.g. the Yamaha); `log` = where a driver says what it would send in dry run. */
export type MixerOptions = { host: string; port?: number; dryRun?: boolean; map?: Record<string, string>; log?: (m: string) => void }

/** The mixer makes this build can talk to. Add a make here (and a driver file) to support another. */
export type MixerMake = {
  id: string; label: string; port: number; create(o: MixerOptions): Mixer
  /** Makes whose channels are not fixed: which console channel each of our keys is. Sections = name -> how many. */
  map?: { sections: Record<string, number>; defaults: Record<string, string>; valid(ch: string): boolean }
}
export const MIXER_MAKES: MixerMake[] = [
  { id: 'mackie-dlz', label: 'Mackie DLZ Creator / Creator XS', port: 80, create: (o) => new DlzConnection(o) },
  { id: 'yamaha-dm3', label: 'Yamaha DM3 (RCP, untested on hardware)', port: 49280, create: (o) => new YamahaDm3(o), map: { sections: DM3_SECTIONS, defaults: DM3_DEFAULT_MAP, valid: (c) => !!parseChannel(c) } },
]

export function createMixer(driver: string | undefined, o: MixerOptions, log: (m: string) => void = console.error): Mixer {
  const make = MIXER_MAKES.find((m) => m.id === (driver || 'mackie-dlz'))
  if (!make) { log(`mixer: make "${driver}" is not supported by this build; using the Mackie DLZ driver`); return MIXER_MAKES[0].create(o) }
  return make.create(o)
}
