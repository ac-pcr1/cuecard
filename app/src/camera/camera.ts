/**
 * Camera role. Anything that can pan, tilt, zoom and recall presets implements CameraDriver;
 * the rest of the app (cues, preflight, API, page) only knows this interface.
 */
import type { EventEmitter } from 'node:events'
import type { RoomConfig } from '../room/config.js'
import { ViscaIpCamera } from './visca.js'
import { BolinHttpCamera } from './bolin.js'
import { limitMotion, type CameraLimits } from './limits.js'

export type Result = { ok: boolean; reason?: string }
export type CameraStatus = 'connected' | 'connecting' | 'down'

export interface CameraDriver extends EventEmitter<{ status: [CameraStatus] }> {
  readonly status: CameraStatus
  connect(): void
  close(): void
  /** Direction -1 / 0 / 1 on each axis, speed in the driver's own units (clamped by the driver). */
  move(pan: -1 | 0 | 1, tilt: -1 | 0 | 1, speed: number): Result
  /** Optional: proportional pan/tilt, x and y in -1..1 (right and up positive), speed = top speed in the driver's units. */
  moveAnalog?(x: number, y: number, speed: number): Result
  /** Optional: move by a small exact angle in degrees (pan right+, tilt up+). */
  nudge?(pan: number, tilt: number): Result
  zoom(dir: -1 | 0 | 1, speed: number): Result
  focus(dir: -1 | 0 | 1): Result
  autoFocus(on: boolean): Result
  home(): Result
  /** Preset numbers are 1-based. `speed` (0-5) is how fast the camera travels to it, for drivers that support it; others ignore it. */
  recallPreset(n: number, speed?: number): Result
  /** Optional: the same, but resolves with the camera's real answer (cues use it so a refusal shows in the rundown). */
  recallPresetAsync?(n: number, speed?: number): Promise<Result>
  savePreset(n: number, name?: string): Result
  /** Optional: only drivers that can do more than the basics implement this. */
  readonly advanced?: CameraAdvanced
}

/** One editable value, described so the page can draw it without knowing the make of camera. */
export type SettingField = {
  key: string
  label: string
  type: 'enum' | 'range' | 'bool' | 'string'
  readonly?: boolean
  options?: { value: number | string; label: string }[]
  min?: number
  max?: number
}
export type SettingGroup = { id: string; label: string; section: string; list?: boolean }
export type SettingRead = { fields: SettingField[]; values: Record<string, unknown> | Record<string, unknown>[]; /** the camera's own description of the fields (limits, options), for troubleshooting */ caps?: unknown; capsRaw?: unknown }
export type Position = { pan: number; tilt: number; zoom: number }

export interface CameraAdvanced {
  groups(): SettingGroup[]
  read(id: string): Promise<SettingRead>
  /** values: the changed fields; for a list group, include "Channel" to say which row. */
  write(id: string, values: Record<string, unknown>): Promise<Result>
  position(): Promise<Position>
  goto(p: Position): Promise<Result>
  presets(): Promise<{ number: number; name: string }[]>
}

export type CameraOptions = { presets: number; dryRun: boolean; log: (m: string) => void; deadmanMs?: number; rampMs?: number; limits?: CameraLimits; posMs?: number }

/** One easing step of a stick axis towards its target: a little quicker slowing down than speeding up, and never overshooting. */
export function slew(cur: number, target: number, tickMs = 50): number {
  const up = 0.2 * (tickMs / 50), down = 0.3 * (tickMs / 50)
  const d = target - cur
  const grows = Math.abs(target) > Math.abs(cur) && Math.sign(target) === Math.sign(cur || target)
  const step = grows ? up : down
  const next = Math.abs(d) <= step ? target : cur + Math.sign(d) * step
  return Math.round(next * 1000) / 1000
}
export type CamResult = Result & { dryRun?: boolean }

/** The camera makes this build can talk to. Add a make here (and a driver file) to support another. */
export type CameraMake = { id: string; label: string; port: number; create(cfg: RoomConfig['camera'], log: (m: string) => void): CameraDriver }
export const CAMERA_MAKES: CameraMake[] = [
  { id: 'visca-ip', label: 'VISCA over IP (most PTZ cameras)', port: 5678, create: (c, log) => new ViscaIpCamera(c.host, c.port, log) },
  { id: 'bolin-http', label: 'Bolin (HTTP, with presets and image settings)', port: 80, create: (c, log) => new BolinHttpCamera(c.host, c.port, c.username, c.password, log) },
]

/** Picks the driver named for this camera in room.json. */
export function createDriver(cfg: RoomConfig['camera'], log: (m: string) => void): CameraDriver | null {
  if (!cfg.host) return null
  const make = CAMERA_MAKES.find((m) => m.id === cfg.driver)
  if (!make) { log(`camera "${cfg.id}": make "${cfg.driver}" is not supported by this build; it is ignored`); return null }
  return make.create(cfg, log)
}

/** Guard, dry-run and a dead-man stop in front of any CameraDriver. */
export class CameraControl {
  lastPreset: number | null = null
  private timer: NodeJS.Timeout | null = null

  constructor(readonly driver: CameraDriver | null, private opts: CameraOptions) {}

  get status(): CameraStatus | 'not-configured' {
    return this.driver ? this.driver.status : 'not-configured'
  }

  get dryRun() {
    return this.opts.dryRun
  }

  private run(what: string, send: (d: CameraDriver) => Result): CamResult {
    if (!this.driver) return { ok: false, reason: 'camera not configured' }
    if (this.opts.dryRun) {
      this.opts.log(`[dry-run] camera would ${what}`)
      return { ok: true, dryRun: true }
    }
    if (this.driver.status !== 'connected') return { ok: false, reason: 'camera not connected' }
    return send(this.driver)
  }

  private speedOk(s: number): CamResult | null {
    return Number.isFinite(s) && s > 0 ? null : { ok: false, reason: 'speed must be a number above 0' }
  }

  private presetOk(n: number): CamResult | null {
    return Number.isInteger(n) && n >= 1 && n <= this.opts.presets ? null : { ok: false, reason: `preset must be a whole number from 1 to ${this.opts.presets}` }
  }

  /** Any non-zero movement must keep being asked for, or the camera is told to stop. */
  private arm(active: boolean) {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (!active || this.opts.dryRun || !this.driver) return
    this.timer = setTimeout(() => {
      this.timer = null
      this.haltRamp()
      this.driver?.move(0, 0, 1)
      this.driver?.zoom(0, 1)
      this.opts.log('camera: no movement command for a while, stopped')
    }, this.opts.deadmanMs ?? 1500)
  }

  // ---- proportional movement: the joystick sends where the knob is; we ease towards it so starts and stops are not jerks ----
  private target = { x: 0, y: 0, speed: 1 }
  private cur = { x: 0, y: 0 }
  private ramp: NodeJS.Timeout | null = null

  private haltRamp() {
    if (this.ramp) clearInterval(this.ramp)
    if (this.posTimer) clearInterval(this.posTimer)
    this.ramp = null
    this.posTimer = null
    this.target = { x: 0, y: 0, speed: this.target.speed }
    this.cur = { x: 0, y: 0 }
  }

  /** Where the camera is, refreshed while it moves, so the limits can stop it. */
  private lastPos: { pan: number; tilt: number; at: number } | null = null
  private posTimer: NodeJS.Timeout | null = null
  private posBusy = false
  private pollPos() {
    const a = this.advanced
    if (this.posBusy || !a) return
    this.posBusy = true
    a.position().then((p) => { if (Number.isFinite(p.pan) && Number.isFinite(p.tilt)) this.lastPos = { pan: p.pan, tilt: p.tilt, at: Date.now() } }).catch(() => {}).finally(() => { this.posBusy = false })
  }

  /** The target after the limits. With limits set and no fresh position the camera is not driven at all. */
  private limited(): { x: number; y: number } {
    const lim = this.opts.limits
    if (!lim?.any) return { x: this.target.x, y: this.target.y }
    const p = this.lastPos
    if (!p || Date.now() - p.at > 600) return { x: 0, y: 0 }
    return limitMotion(lim.get(), p, this.target.x, this.target.y)
  }

  private rampTick() {
    const rampMs = this.opts.rampMs ?? 50
    const goal = this.limited()
    const x = slew(this.cur.x, goal.x, rampMs), y = slew(this.cur.y, goal.y, rampMs)
    const changed = x !== this.cur.x || y !== this.cur.y
    this.cur = { x, y }
    if (changed && this.driver) {
      if (this.driver.moveAnalog) this.driver.moveAnalog(x, y, this.target.speed)
      else this.driver.move(Math.sign(x) as -1 | 0 | 1, Math.sign(y) as -1 | 0 | 1, Math.max(Math.abs(x), Math.abs(y)) * this.target.speed)
    }
    if (x === 0 && y === 0 && this.target.x === 0 && this.target.y === 0) {
      if (this.ramp) clearInterval(this.ramp)
      if (this.posTimer) clearInterval(this.posTimer)
      this.ramp = null
      this.posTimer = null
    }
  }

  /** x right+, y up+, both -1..1. Zero on both means ease to a stop. */
  moveAnalog(x: number, y: number, speed: number): CamResult {
    const bad = this.speedOk(speed)
    if (bad) return bad
    if (!Number.isFinite(x) || !Number.isFinite(y)) return { ok: false, reason: 'x and y must be numbers from -1 to 1' }
    const cx = Math.max(-1, Math.min(1, x)), cy = Math.max(-1, Math.min(1, y))
    const r = this.run(`move analog ${cx.toFixed(2)},${cy.toFixed(2)} at ${speed}`, () => ({ ok: true }))
    if (!r.ok || r.dryRun) return r
    this.target = { x: cx, y: cy, speed }
    if (this.opts.limits?.any && !this.posTimer && this.advanced) { this.pollPos(); this.posTimer = setInterval(() => this.pollPos(), this.opts.posMs ?? 100) }
    if (!this.ramp) { this.ramp = setInterval(() => this.rampTick(), this.opts.rampMs ?? 50); this.rampTick() }
    this.arm(cx !== 0 || cy !== 0 || this.cur.x !== 0 || this.cur.y !== 0)
    return r
  }
  move(pan: -1 | 0 | 1, tilt: -1 | 0 | 1, speed: number): CamResult {
    const bad = this.speedOk(speed)
    if (bad) return bad
    this.haltRamp()
    const r = this.run(`move ${pan},${tilt} at ${speed}`, (d) => d.move(pan, tilt, speed))
    if (r.ok) this.arm(pan !== 0 || tilt !== 0)
    return r
  }

  /** A small exact move in degrees, at most 10 on either axis, and not past a limit. */
  async nudge(pan: number, tilt: number): Promise<CamResult> {
    if (!Number.isFinite(pan) || !Number.isFinite(tilt)) return { ok: false, reason: 'pan and tilt must be numbers (degrees)' }
    if (Math.abs(pan) > 10 || Math.abs(tilt) > 10) return { ok: false, reason: 'a nudge is at most 10 degrees: use a preset or the joystick for bigger moves' }
    if (pan === 0 && tilt === 0) return { ok: false, reason: 'nudge needs a pan or tilt amount' }
    if (!this.driver?.nudge && this.driver) return { ok: false, reason: 'this camera cannot nudge by an exact angle' }
    if (this.opts.limits?.any && !this.opts.dryRun && this.driver) {
      const p = await this.position()
      if (!('pan' in p)) return { ok: false, reason: 'limits are set and the camera position is unknown, so it was not moved' }
      const why = this.opts.limits.contains({ pan: p.pan + pan, tilt: p.tilt + tilt })
      if (why) return { ok: false, reason: `that nudge would pass a limit: ${why}` }
    }
    return this.run(`nudge pan ${pan} tilt ${tilt}`, (d) => d.nudge!(pan, tilt))
  }
  zoom(dir: -1 | 0 | 1, speed: number): CamResult {
    const bad = this.speedOk(speed)
    if (bad) return bad
    const r = this.run(`zoom ${dir} at ${speed}`, (d) => d.zoom(dir, speed))
    if (r.ok) this.arm(dir !== 0)
    return r
  }

  focus(dir: -1 | 0 | 1): CamResult { return this.run(`focus ${dir}`, (d) => d.focus(dir)) }
  autoFocus(on: boolean): CamResult { return this.run(`auto focus ${on ? 'on' : 'off'}`, (d) => d.autoFocus(on)) }
  home(): CamResult { return this.run('go home', (d) => d.home()) }

  recall(n: number, speed?: number): CamResult {
    const bad = this.presetOk(n)
    if (bad) return bad
    const r = this.run(`recall preset ${n}${speed !== undefined ? ` at speed ${speed}` : ''}`, (d) => d.recallPreset(n, speed))
    if (r.ok && !r.dryRun) this.lastPreset = n
    return r
  }

  /** For cues: waits for the camera's answer where the driver can give one. */
  async recallAsync(n: number, speed?: number): Promise<CamResult> {
    const bad = this.presetOk(n)
    if (bad) return bad
    if (!this.driver?.recallPresetAsync || this.opts.dryRun) return this.recall(n, speed)
    if (this.driver.status !== 'connected') return { ok: false, reason: 'camera not connected' }
    const r = await this.driver.recallPresetAsync(n, speed)
    if (r.ok) this.lastPreset = n
    return r
  }

  save(n: number, confirm: boolean, name?: string): CamResult {
    const bad = this.presetOk(n)
    if (bad) return bad
    if (!confirm) return { ok: false, reason: 'saving a preset overwrites it: needs confirm' }
    const nm = typeof name === 'string' ? name.trim().slice(0, 32) || undefined : undefined
    return this.run(`save preset ${n}${nm ? ` as "${nm}"` : ''}`, (d) => d.savePreset(n, nm))
  }

  // ---- advanced (optional, and only on drivers that offer it) ----
  get advanced(): CameraAdvanced | null {
    return this.driver?.advanced ?? null
  }

  private async adv<T>(f: (a: CameraAdvanced) => Promise<T>): Promise<T | { ok: false; reason: string }> {
    const a = this.advanced
    if (!a) return { ok: false, reason: 'this camera driver has no advanced controls' }
    if (this.driver!.status !== 'connected') return { ok: false, reason: 'camera not connected' }
    try { return await f(a) } catch (e) { return { ok: false, reason: (e as Error).message } }
  }

  /** Reads change nothing, so they work in dry run. */
  groups() { return this.advanced?.groups() ?? [] }
  readGroup(id: string) { return this.adv((a) => a.read(id)) }
  position() { return this.adv((a) => a.position()) }
  presetNames() { return this.adv((a) => a.presets()) }

  async writeGroup(id: string, values: Record<string, unknown>): Promise<CamResult> {
    if (!this.advanced) return { ok: false, reason: 'this camera driver has no advanced controls' }
    if (!this.advanced.groups().some((g) => g.id === id)) return { ok: false, reason: 'unknown setting group' }
    if (this.opts.dryRun) { this.opts.log(`[dry-run] camera would change ${id}: ${JSON.stringify(values)}`); return { ok: true, dryRun: true } }
    const r = await this.adv((a) => a.write(id, values))
    return r as CamResult
  }

  async goto(p: Position): Promise<CamResult> {
    if (![p.pan, p.tilt, p.zoom].every((v) => Number.isFinite(v))) return { ok: false, reason: 'pan, tilt and zoom must be numbers' }
    const outside = this.opts.limits?.contains(p)
    if (outside) return { ok: false, reason: `that position is outside your limits: ${outside}` }
    if (this.opts.dryRun) { this.opts.log(`[dry-run] camera would go to ${JSON.stringify(p)}`); return { ok: true, dryRun: true } }
    return (await this.adv((a) => a.goto(p))) as CamResult
  }

  stop() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (this.ramp) clearInterval(this.ramp)
    if (this.posTimer) clearInterval(this.posTimer)
    this.ramp = null
    this.posTimer = null
  }
}
