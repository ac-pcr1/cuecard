/** Wires the mixer connection, the auto-mix engine and profiles together. */
import { EventEmitter } from 'node:events'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { appendLog } from './logfile.js'
import { createMixer, type Mixer } from './mixer/mixer.js'
import type { Value } from './dlz/guard.js'
import { AutoMixEngine, type Action } from './engine/automix.js'
import { DEFAULT_PROFILE, mergeProfile, type Profile } from './engine/profile.js'
import { deviceStatus } from './dlz/console.js'
import { currentSource, sourcesFor, withSource } from './writesource.js'

/**
 * The mix profile to write when the app starts, or null for none. A profile write turns AutoMix on and moves
 * faders on the real console, so it only happens when an operator asked for it by setting DLZ_PROFILE (the
 * profile can still be loaded on demand from the page). It never runs on a reconnect, such as after the
 * console reboots for a firmware update.
 */
export function startupProfile(env: Record<string, string | undefined>): string | null {
  const n = env.DLZ_PROFILE?.trim()
  return n ? n : null
}

export type AppOptions = {
  host: string
  port: number
  /** which mixer make (see MIXER_MAKES); default the Mackie DLZ */
  driver?: string
  /** which console channel each of our keys is (see Yamaha driver) */
  map?: Record<string, string>
  dryRun: boolean
  profilesDir: string
  tickMs?: number
  /** Seconds without meter frames before the loop pauses itself. */
  meterTimeoutSec?: number
}

export class App extends EventEmitter<{ actions: [Action[]]; desk: [key: string, value: number, prev: number | undefined] }> {
  readonly mixer: Mixer
  readonly engine: AutoMixEngine
  private timer: NodeJS.Timeout | null = null
  /** What this app wrote lately, so a change that matches is ours and any other is somebody at the desk. */
  private own = new Map<string, { value: number; at: number }>()
  /** who last asked to write each key (writesource.ts), for the log line when its batch goes out */
  private writeSrc = new Map<string, string>()
  /** Who last changed each fader or mute we have seen: this app ("software") or somebody at the desk ("physical"). */
  private sources = new Map<string, { source: 'software' | 'physical'; at: number }>()
  private log = (msg: string) => {
    const line = `${new Date().toISOString()} ${msg}`
    console.log(line)
    appendLog(line) // so mixer writes can be read back afterwards (/api/log), not only in the window
  }

  /** Who last moved this key, or null if nobody since the app started. The desk faders are not motorised, so a "software" value may not match the lever. */
  lastSource(key: string): 'software' | 'physical' | null { return this.sources.get(key)?.source ?? null }

  constructor(private opts: AppOptions) {
    super()
    this.mixer = createMixer(opts.driver, { host: opts.host, port: opts.port, dryRun: opts.dryRun, map: opts.map, log: this.log }, this.log)
    this.engine = new AutoMixEngine(DEFAULT_PROFILE)
    this.mixer.on('meters', (f) => this.engine.onMeters(f))
    this.mixer.on('change', (k, v, prev) => {
      if (typeof v !== 'number') return
      this.engine.onStateChange(k, v, Date.now())
      const o = this.own.get(k)
      const ours = !!o && Date.now() - o.at < 2500 && Math.abs(o.value - v) < 0.6
      if (/\.(mix|mute)$/.test(k)) this.sources.set(k, { source: ours ? 'software' : 'physical', at: Date.now() })
      if (ours) return // our own write coming back
      if (/\.(mix|mute)$/.test(k)) this.emit('desk', k, v, typeof prev === 'number' ? prev : undefined)
    })
    this.mixer.on('status', (s) => { this.log(`mixer: ${s}`); if (s !== 'ready') this.engine.forgetMixer() })
    this.mixer.on('ready', () => this.log(`synced: ${this.mixer.state.size} keys, model ${this.mixer.model}`))
    // the source tag is what the caller declared (writesource.ts); a command is logged inside the caller's call, a key write when its batch goes out
    this.mixer.on('write', (b, dry) => this.log(`${dry ? '[dry-run] would write' : 'write'} [source=${sourcesFor(Object.keys(b), this.writeSrc)}] ${JSON.stringify(b)}`))
    this.mixer.on('command', (c, a, dry) => this.log(`${dry ? '[dry-run] would send' : 'send'} [source=${currentSource() ?? 'internal'}] ${c}${a ? ' ' + JSON.stringify(a) : ''}`))
  }

  start(): void {
    if (!this.opts.host) return // mixer not configured: nothing to connect to
    this.mixer.connect()
    this.timer = setInterval(() => this.tick(), this.opts.tickMs ?? 250)
  }

  tick(now = Date.now()): void {
    withSource('engine', () => this.tickInner(now))
  }

  private tickInner(now: number): void {
    if (this.mixer.status !== 'ready') return
    const e = this.engine
    if ((e.enabled || e.duckOn || e.farEndOn) && now - this.mixer.lastMeterAt > (this.opts.meterTimeoutSec ?? 3) * 1000) return // no meters: hold still
    const actions = this.engine.tick(now, (k) => this.mixer.num(k))
    for (const a of actions) {
      const r = this.write(a.key, a.value)
      if (!r.ok) this.log(`refused ${a.key}: ${r.reason}`)
    }
    if (actions.length) this.emit('actions', actions)
  }

  setAuto(on: boolean) {
    if (on && this.mixer.status !== 'ready') return { ok: false, reason: 'mixer not synchronized' }
    this.engine.enabled = on
    this.log(`auto-mix ${on ? 'ON' : 'OFF'}`)
    return { ok: true, enabled: on }
  }

  /** Music ducking or far-end (Zoom/Teams) leveling on their own, without the auto-mix loop. */
  setAssist(which: 'duck' | 'zoom', on: boolean) {
    if (on && this.mixer.status !== 'ready') return { ok: false, reason: 'mixer not synchronized' }
    if (which === 'duck') this.engine.duckOn = on
    else this.engine.farEndOn = on
    this.log(`${which === 'duck' ? 'music ducking' : 'far-end leveling'} ${on ? 'ON' : 'OFF'}`)
    return { ok: true }
  }

  loadProfile(name: string) {
    return withSource(`profile:${name}`, () => this.loadProfileInner(name))
  }

  private async loadProfileInner(name: string) {
    const raw = JSON.parse((await readFile(join(this.opts.profilesDir, `${name}.json`), 'utf8')).replace(/^\uFEFF/, '')) as Partial<Profile>
    const p = mergeProfile(DEFAULT_PROFILE, raw)
    this.engine.setProfile(p)
    const setup = this.engine.setupActions()
    const refused = setup.map((a) => ({ a, r: this.write(a.key, a.value) })).filter((x) => !x.r.ok)
    this.log(`profile ${p.name} loaded`)
    return { ok: true, profile: p.name, refused: refused.map((x) => `${x.a.key}: ${x.r.reason}`) }
  }

  /** A manual change from the web page or Companion. Counts as an operator move. */
  manualSet(key: string, value: Value) {
    const r = this.write(key, value)
    if (r.ok && typeof value === 'number') this.engine.onStateChange(key, value, Date.now())
    return r
  }

  /** Names of the presets stored on the console for one kind (eq, comp, gate, ds): a read. */
  async presetList(type: string): Promise<{ ok: boolean; names?: string[]; reason?: string }> {
    if (!this.mixer.request) return { ok: false, reason: 'this mixer has no presets' }
    const r = await this.mixer.request('PRESET_LIST', { type })
    if (!r.ok) return { ok: false, reason: r.reason }
    return { ok: true, names: Array.isArray(r.data) ? r.data.filter((x): x is string => typeof x === 'string').slice(0, 200) : [] }
  }

  /** Load a console preset onto a mic strip: read its values from the console, then write each through the key guard (same as the web UI does). */
  async presetLoad(strip: string, type: string, name: string) {
    if (!/^i\.[0-3]$/.test(strip)) return { ok: false, reason: 'presets load onto a mic strip (i.0 to i.3)' }
    if (!this.mixer.request) return { ok: false, reason: 'this mixer has no presets' }
    const r = await this.mixer.request('PRESET_READ', { type, name })
    if (!r.ok) return { ok: false, reason: r.reason }
    const data = r.data && typeof r.data === 'object' && !Array.isArray(r.data) ? (r.data as Record<string, unknown>) : null
    if (!data) return { ok: false, reason: 'the console sent no values for that preset' }
    return withSource(`preset:${type}:${name}`, () => {
      const applied: string[] = [], skipped: string[] = []
      for (const [rel, v] of Object.entries(data)) {
        if (typeof v !== 'number' || /^(bypass|prmod|prname)$/.test(rel)) continue // the web UI leaves the section's own switch and name alone
        const key = `${strip}.${type}.${rel}`
        const w = this.manualSet(key, v)
        ;(w.ok ? applied : skipped).push(rel)
      }
      this.manualSet(`${strip}.${type}.prname`, name)
      return { ok: true, applied, skipped }
    })
  }

  private write(key: string, value: Value) {
    const r = this.mixer.set(key, value)
    if (r.ok) this.writeSrc.set(key, currentSource() ?? 'internal')
    if (r.ok && typeof value === 'number') this.own.set(key, { value, at: Date.now() })
    return r
  }

  status() {
    const now = Date.now()
    const faders: Record<string, number> = {}
    for (const ch of ['i.0', 'i.1', 'i.2', 'i.3', 'p.0', 'p.1', 'p.2', 's', 'm'])
      if (this.mixer.state.has(`${ch}.mix`)) faders[ch] = this.mixer.num(`${ch}.mix`)
    return {
      mixer: { status: this.mixer.status, model: this.mixer.model, dryRun: this.mixer.dryRun, keys: this.mixer.state.size, device: deviceStatus(this.mixer) },
      metersArriving: now - this.mixer.lastMeterAt < 3000,
      engine: this.engine.status(now),
      faders,
      recentActions: this.engine.log.slice(-20),
    }
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.mixer.close()
  }
}
