/**
 * Room config (room.json, or the file named by ROOM_CONFIG). Everything here is
 * site-specific: OBS address, Companion address, outputs, panic state, who may control.
 */
import { readFileSync } from 'node:fs'
import { DEFAULT_LOUDNESS, type LoudnessConfig } from '../engine/loudness.js'

export type OutputKind = 'virtualcam' | 'stream' | 'record' | 'manual'
export type OutputDef = { id: string; label: string; kind: OutputKind; note?: string }
export type CompanionPress = { page: number; row: number; col: number }

export type RoomConfig = {
  room: string
  obs: { url: string; password?: string }
  companion: { url: string }
  camera: { obsSource: string; label: string }
  outputs: OutputDef[]
  panic: { obsScene?: string; muteMics: string[]; autoMixOff: boolean; companion: CompanionPress[] }
  /** Approximate stream loudness from the mixer's master meter (see engine/loudness.ts). */
  loudness: LoudnessConfig
  control: {
    /** Allow control from other devices at all. Off: other devices watch only. */
    remote: boolean
    /** PIN another device enters to get control (needs remote: true). Empty: no PIN unlock. */
    pin: string
    /** Addresses that always get control without a PIN, e.g. the Companion box. */
    allowFrom: string[]
  }
}

export const DEFAULT_ROOM: RoomConfig = {
  room: 'Room',
  obs: { url: 'ws://127.0.0.1:4455', password: '' },
  companion: { url: '' },
  camera: { obsSource: 'Camera', label: 'Camera' },
  outputs: [],
  panic: { obsScene: 'Safe', muteMics: [], autoMixOff: true, companion: [] },
  loudness: DEFAULT_LOUDNESS,
  control: { remote: false, pin: '', allowFrom: [] },
}

export function loadRoom(path: string): RoomConfig {
  let raw: Partial<RoomConfig> = {}
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'))
  } catch (e) {
    console.error(`room config ${path}: ${(e as Error).message}; using defaults`)
  }
  const c: RoomConfig = {
    ...DEFAULT_ROOM,
    ...raw,
    obs: { ...DEFAULT_ROOM.obs, ...raw.obs },
    companion: { ...DEFAULT_ROOM.companion, ...raw.companion },
    camera: { ...DEFAULT_ROOM.camera, ...raw.camera },
    panic: { ...DEFAULT_ROOM.panic, ...raw.panic },
    loudness: { ...DEFAULT_ROOM.loudness, ...raw.loudness },
    control: { ...DEFAULT_ROOM.control, ...raw.control },
  }
  if (process.env.OBS_URL) c.obs.url = process.env.OBS_URL
  if (process.env.OBS_PASSWORD) c.obs.password = process.env.OBS_PASSWORD
  if (process.env.COMPANION_URL) c.companion.url = process.env.COMPANION_URL
  if (process.env.CONTROL_PIN) c.control = { ...c.control, remote: true, pin: process.env.CONTROL_PIN }
  return c
}
