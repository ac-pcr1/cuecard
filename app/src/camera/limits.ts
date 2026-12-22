/**
 * Pan and tilt limits set by the person running the room ("stop here"), kept by the app so they work with any camera make.
 * Degrees as the driver reports them: pan right+, tilt up+. Stored in state/camera-limits.json.
 * The camera's own limit switches (Bolin) can only be turned on or off, not positioned, so these are enforced here.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export type LimitKey = 'panMin' | 'panMax' | 'tiltMin' | 'tiltMax'
export type Limits = Partial<Record<LimitKey, number>>
export const LIMIT_KEYS: LimitKey[] = ['panMin', 'panMax', 'tiltMin', 'tiltMax']

const LOCKED = 'the limits are locked: unlock them on the camera page to change them'

/** How far before a limit the camera starts to slow down, in degrees. */
export const SLOW_ZONE = 4

export class CameraLimits {
  private v: Limits = {}
  private locked = false

  constructor(private file: string | null = null) {
    if (file) try { const raw = JSON.parse(readFileSync(file, 'utf8')); this.v = clean(raw); this.locked = raw?.locked === true } catch { /* none yet */ }
  }

  get(): Limits { return { ...this.v } }
  get any(): boolean { return Object.keys(this.v).length > 0 }
  get isLocked(): boolean { return this.locked }
  /** The limits plus whether they are locked: what the camera page shows. */
  state(): Limits & { locked: boolean } { return { ...this.v, locked: this.locked } }

  /**
   * Lock the limits so the buttons cannot change or clear them by accident (kept with the limits, so it survives a restart).
   * They cover every show in this room. Unlocking is a deliberate step on the camera page.
   */
  setLocked(on: boolean): { ok: true } | { ok: false; reason: string } {
    if (on && !this.any) return { ok: false, reason: 'set at least one limit before locking' }
    this.locked = on
    this.save()
    return { ok: true }
  }

  /** value null clears that limit. Refuses a pan or tilt range that would be empty. */
  set(key: LimitKey, value: number | null): { ok: true } | { ok: false; reason: string } {
    if (this.locked) return { ok: false, reason: LOCKED }
    if (!LIMIT_KEYS.includes(key)) return { ok: false, reason: 'unknown limit' }
    const next = { ...this.v }
    if (value === null) delete next[key]
    else if (!Number.isFinite(value)) return { ok: false, reason: 'a limit must be a number of degrees' }
    else next[key] = Math.round(value * 100) / 100
    if (next.panMin !== undefined && next.panMax !== undefined && next.panMin >= next.panMax) return { ok: false, reason: 'the left limit must be to the left of the right limit' }
    if (next.tiltMin !== undefined && next.tiltMax !== undefined && next.tiltMin >= next.tiltMax) return { ok: false, reason: 'the down limit must be below the up limit' }
    this.v = next
    this.save()
    return { ok: true }
  }

  clearAll(): { ok: true } | { ok: false; reason: string } {
    if (this.locked) return { ok: false, reason: LOCKED }
    this.v = {}
    this.save()
    return { ok: true }
  }

  /** Is a target position inside the limits? */
  contains(p: { pan?: number; tilt?: number }): string | null {
    const l = this.v
    if (p.pan !== undefined && l.panMin !== undefined && p.pan < l.panMin) return `pan ${p.pan} is left of the left limit (${l.panMin})`
    if (p.pan !== undefined && l.panMax !== undefined && p.pan > l.panMax) return `pan ${p.pan} is right of the right limit (${l.panMax})`
    if (p.tilt !== undefined && l.tiltMin !== undefined && p.tilt < l.tiltMin) return `tilt ${p.tilt} is below the down limit (${l.tiltMin})`
    if (p.tilt !== undefined && l.tiltMax !== undefined && p.tilt > l.tiltMax) return `tilt ${p.tilt} is above the up limit (${l.tiltMax})`
    return null
  }

  private save() {
    if (!this.file) return
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      writeFileSync(this.file + '.tmp', JSON.stringify(this.locked ? { ...this.v, locked: true } : this.v))
      renameSync(this.file + '.tmp', this.file)
    } catch { /* still in memory until restart */ }
  }
}

function clean(raw: any): Limits {
  const out: Limits = {}
  for (const k of LIMIT_KEYS) if (typeof raw?.[k] === 'number' && Number.isFinite(raw[k])) out[k] = raw[k]
  return out
}

/**
 * Stick x (right+) and y (up+) after the limits: no push into a limit already reached, and a gentler push in the last few degrees.
 * Moving back away from a limit (or from outside it) is always allowed.
 */
export function limitMotion(l: Limits, pos: { pan: number; tilt: number }, x: number, y: number): { x: number; y: number } {
  const axis = (v: number, p: number, min: number | undefined, max: number | undefined) => {
    if (v > 0 && max !== undefined) { const room = max - p; if (room <= 0) return 0; if (room < SLOW_ZONE) return v * Math.max(0.15, room / SLOW_ZONE) }
    if (v < 0 && min !== undefined) { const room = p - min; if (room <= 0) return 0; if (room < SLOW_ZONE) return v * Math.max(0.15, room / SLOW_ZONE) }
    return v
  }
  return { x: axis(x, pos.pan, l.panMin, l.panMax), y: axis(y, pos.tilt, l.tiltMin, l.tiltMax) }
}
