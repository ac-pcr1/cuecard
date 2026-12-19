/**
 * Presenter profiles: one person's mic settings (gain, EQ/comp/gate/de-esser, pan) saved by name
 * from a mic strip, and loaded onto whichever mic they use. Files in presenters/<slug>.json.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const PRESENTER_KEYS = ['gain', 'pan', 'eq.bypass', 'comp.bypass', 'comp.thresh', 'comp.ratio', 'comp.gain', 'gate.bypass', 'gate.thresh', 'ds.bypass'] as const
export type Presenter = { name: string; settings: Record<string, number> }

export const slug = (name: string) => name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)
const MIC = /^i\.[0-3]$/

export class Presenters {
  constructor(private dir: string) {
    mkdirSync(dir, { recursive: true })
  }

  list(): string[] {
    return readdirSync(this.dir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => { try { return (JSON.parse(readFileSync(join(this.dir, f), 'utf8')) as Presenter).name } catch { return null } })
      .filter((n): n is string => !!n)
      .sort((a, b) => a.localeCompare(b))
  }

  exists(name: string): boolean {
    return !!slug(name) && existsSync(join(this.dir, `${slug(name)}.json`))
  }

  get(name: string): Presenter | null {
    if (!this.exists(name)) return null
    const p = JSON.parse(readFileSync(join(this.dir, `${slug(name)}.json`), 'utf8')) as Presenter
    const settings: Record<string, number> = {}
    for (const k of PRESENTER_KEYS) if (typeof p.settings?.[k] === 'number' && Number.isFinite(p.settings[k])) settings[k] = p.settings[k]
    return { name: String(p.name).slice(0, 40), settings }
  }

  /** Save what the mic strip has now. Only keys the mixer reported are kept. */
  save(name: string, ch: string, read: (key: string) => number | undefined): { ok: boolean; reason?: string; saved?: string[] } {
    const clean = name.trim().slice(0, 40)
    if (!slug(clean)) return { ok: false, reason: 'name needs letters or numbers' }
    if (!MIC.test(ch)) return { ok: false, reason: 'pick a mic (i.0 to i.3)' }
    const settings: Record<string, number> = {}
    for (const k of PRESENTER_KEYS) { const v = read(`${ch}.${k}`); if (typeof v === 'number' && Number.isFinite(v)) settings[k] = v }
    if (!Object.keys(settings).length) return { ok: false, reason: 'the mixer reported none of these settings yet' }
    writeFileSync(join(this.dir, `${slug(clean)}.json`), JSON.stringify({ name: clean, settings }, null, 2))
    return { ok: true, saved: Object.keys(settings) }
  }

  /** Write a presenter's settings onto a mic through the guard. */
  load(name: string, ch: string, set: (key: string, v: number) => { ok: boolean; reason?: string }) {
    if (!MIC.test(ch)) return { ok: false, reason: 'pick a mic (i.0 to i.3)' }
    const p = this.get(name)
    if (!p) return { ok: false, reason: `no presenter "${name}"` }
    const refused = Object.entries(p.settings).map(([k, v]) => ({ k, r: set(`${ch}.${k}`, v) })).filter((x) => !x.r.ok)
    return refused.length ? { ok: false, reason: refused.map((x) => `${x.k}: ${x.r.reason}`).join('; ') } : { ok: true }
  }
}
