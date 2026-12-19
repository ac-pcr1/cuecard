/** Wires the mixer connection, the auto-mix engine and profiles together. */
import { EventEmitter } from 'node:events'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DlzConnection } from './dlz/connection.js'
import type { Value } from './dlz/guard.js'
import { AutoMixEngine, type Action } from './engine/automix.js'
import { DEFAULT_PROFILE, mergeProfile, type Profile } from './engine/profile.js'

export type AppOptions = {
  host: string
  port: number
  dryRun: boolean
  profilesDir: string
  tickMs?: number
  /** Seconds without meter frames before the loop pauses itself. */
  meterTimeoutSec?: number
}

export class App extends EventEmitter<{ actions: [Action[]] }> {
  readonly dlz: DlzConnection
  readonly engine: AutoMixEngine
  private timer: NodeJS.Timeout | null = null
  private log = (msg: string) => console.log(new Date().toISOString(), msg)

  constructor(private opts: AppOptions) {
    super()
    this.dlz = new DlzConnection({ host: opts.host, port: opts.port, dryRun: opts.dryRun })
    this.engine = new AutoMixEngine(DEFAULT_PROFILE)
    this.dlz.on('meters', (f) => this.engine.onMeters(f))
    this.dlz.on('change', (k, v) => typeof v === 'number' && this.engine.onStateChange(k, v, Date.now()))
    this.dlz.on('status', (s) => this.log(`mixer: ${s}`))
    this.dlz.on('ready', () => this.log(`synced: ${this.dlz.state.size} keys, model ${this.dlz.model}`))
    this.dlz.on('write', (b, dry) => this.log(`${dry ? '[dry-run] would write' : 'write'} ${JSON.stringify(b)}`))
    this.dlz.on('command', (c, a, dry) => this.log(`${dry ? '[dry-run] would send' : 'send'} ${c}${a ? ' ' + JSON.stringify(a) : ''}`))
  }

  start(): void {
    if (!this.opts.host) return // mixer not configured: nothing to connect to
    this.dlz.connect()
    this.timer = setInterval(() => this.tick(), this.opts.tickMs ?? 250)
  }

  tick(now = Date.now()): void {
    if (this.dlz.status !== 'ready') return
    const e = this.engine
    if ((e.enabled || e.duckOn || e.farEndOn) && now - this.dlz.lastMeterAt > (this.opts.meterTimeoutSec ?? 3) * 1000) return // no meters: hold still
    const actions = this.engine.tick(now, (k) => this.dlz.num(k))
    for (const a of actions) {
      const r = this.dlz.set(a.key, a.value)
      if (!r.ok) this.log(`refused ${a.key}: ${r.reason}`)
    }
    if (actions.length) this.emit('actions', actions)
  }

  setAuto(on: boolean) {
    if (on && this.dlz.status !== 'ready') return { ok: false, reason: 'mixer not synchronized' }
    this.engine.enabled = on
    this.log(`auto-mix ${on ? 'ON' : 'OFF'}`)
    return { ok: true, enabled: on }
  }

  /** Music ducking or far-end (Zoom/Teams) leveling on their own, without the auto-mix loop. */
  setAssist(which: 'duck' | 'zoom', on: boolean) {
    if (on && this.dlz.status !== 'ready') return { ok: false, reason: 'mixer not synchronized' }
    if (which === 'duck') this.engine.duckOn = on
    else this.engine.farEndOn = on
    this.log(`${which === 'duck' ? 'music ducking' : 'far-end leveling'} ${on ? 'ON' : 'OFF'}`)
    return { ok: true }
  }

  async loadProfile(name: string) {
    const raw = JSON.parse(await readFile(join(this.opts.profilesDir, `${name}.json`), 'utf8')) as Partial<Profile>
    const p = mergeProfile(DEFAULT_PROFILE, raw)
    this.engine.setProfile(p)
    const setup = this.engine.setupActions()
    const refused = setup.map((a) => ({ a, r: this.dlz.set(a.key, a.value) })).filter((x) => !x.r.ok)
    this.log(`profile ${p.name} loaded`)
    return { ok: true, profile: p.name, refused: refused.map((x) => `${x.a.key}: ${x.r.reason}`) }
  }

  /** A manual change from the web page or Companion. Counts as an operator move. */
  manualSet(key: string, value: Value) {
    const r = this.dlz.set(key, value)
    if (r.ok && typeof value === 'number') this.engine.onStateChange(key, value, Date.now())
    return r
  }

  status() {
    const now = Date.now()
    const faders: Record<string, number> = {}
    for (const ch of ['i.0', 'i.1', 'i.2', 'i.3', 'p.0', 'p.1', 'p.2', 's', 'm'])
      if (this.dlz.state.has(`${ch}.mix`)) faders[ch] = this.dlz.num(`${ch}.mix`)
    return {
      mixer: { status: this.dlz.status, model: this.dlz.model, dryRun: this.dlz.dryRun, keys: this.dlz.state.size },
      metersArriving: now - this.dlz.lastMeterAt < 3000,
      engine: this.engine.status(now),
      faders,
      recentActions: this.engine.log.slice(-20),
    }
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.dlz.close()
  }
}
