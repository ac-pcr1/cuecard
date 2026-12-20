/**
 * Saved display layouts: which monitors of the OBS PC are the room screens, remembered by a
 * fingerprint of each monitor (name, size, position) so a layout still finds its screens when
 * Windows renumbers them. A layout may carry an image shown on the screens (the idle picture).
 * Saved in state/screen-layouts.json, images in state/screen-images/.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export type Monitor = { index: number; name: string; width: number; height: number; x: number; y: number; label: string }
export type Fingerprint = { name: string; width: number; height: number; x: number; y: number }
export type Layout = { id: string; name: string; screens: Fingerprint[]; image: boolean; rev: number }

export const fingerprintOf = (m: Pick<Monitor, 'name' | 'width' | 'height' | 'x' | 'y'>): Fingerprint => ({ name: m.name, width: m.width, height: m.height, x: m.x, y: m.y })
export const describeFp = (f: Fingerprint) => `${f.name} ${f.width}x${f.height} at ${f.x},${f.y}`

/** Finds each saved screen among the current monitors: exact fingerprint, then name+size, then size+position. */
export function matchScreens(saved: Fingerprint[], current: Monitor[]): { indices: number[]; missing: Fingerprint[] } {
  const used = new Set<number>()
  const indices: number[] = [], missing: Fingerprint[] = []
  const exact = (f: Fingerprint) => (m: Monitor) => m.name === f.name && m.width === f.width && m.height === f.height && m.x === f.x && m.y === f.y
  const pick = (test: (m: Monitor) => boolean, allowMany = false) => {
    const hits = current.filter((m) => !used.has(m.index) && test(m))
    return hits.length === 1 || (allowMany && hits.length > 1) ? hits[0] : undefined
  }
  for (const f of saved) {
    const m = pick(exact(f), true) ?? pick((m) => m.name === f.name && m.width === f.width && m.height === f.height) ?? pick((m) => m.width === f.width && m.height === f.height && m.x === f.x && m.y === f.y)
    if (m) { used.add(m.index); indices.push(m.index) } else missing.push(f)
  }
  return { indices, missing }
}

const IMAGE = /^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/
export const MAX_IMAGE = 1_500_000
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'layout'
const cleanFp = (r: any): Fingerprint | null =>
  r && typeof r.name === 'string' && [r.width, r.height, r.x, r.y].every((n) => Number.isFinite(n)) ? { name: r.name.slice(0, 120), width: r.width, height: r.height, x: r.x, y: r.y } : null

export class ScreenLayouts {
  layouts: Layout[] = []
  private file: string
  private imgDir: string
  constructor(stateDir: string) {
    this.file = join(stateDir, 'screen-layouts.json')
    this.imgDir = join(stateDir, 'screen-images')
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf8'))
      if (Array.isArray(raw)) this.layouts = raw.flatMap((l: any) => {
        const screens = Array.isArray(l?.screens) ? l.screens.map(cleanFp).filter(Boolean) as Fingerprint[] : []
        return typeof l?.id === 'string' && /^[a-z0-9-]{1,50}$/.test(l.id) && typeof l.name === 'string' ? [{ id: l.id, name: l.name.slice(0, 60), screens, image: l.image === true && existsSync(join(this.imgDir, l.id + '.img')), rev: Number.isInteger(l.rev) ? l.rev : 1 }] : []
      })
    } catch { /* none saved yet */ }
  }

  private persist() {
    mkdirSync(this.imgDir, { recursive: true })
    writeFileSync(this.file + '.tmp', JSON.stringify(this.layouts, null, 2) + '\n')
    renameSync(this.file + '.tmp', this.file)
  }

  /** Saves a layout by name (same name replaces it). image: a data URL to set it, null to remove it, undefined to keep it. */
  save(nameRaw: unknown, screens: Fingerprint[], image?: string | null): { ok: true; layout: Layout } | { ok: false; reason: string } {
    const name = String(nameRaw ?? '').trim().slice(0, 60)
    if (!name) return { ok: false, reason: 'give the configuration a name' }
    if (!screens.length) return { ok: false, reason: 'tick at least one screen' }
    if (typeof image === 'string' && (image.length > MAX_IMAGE || !IMAGE.test(image))) return { ok: false, reason: 'the image must be a png, jpg or webp under about 1 MB' }
    const old = this.layouts.find((l) => l.name.toLowerCase() === name.toLowerCase())
    let id = old?.id
    if (!id) { const base = slug(name); id = base; for (let n = 2; this.layouts.some((l) => l.id === id); n++) id = `${base}-${n}` }
    try {
      mkdirSync(this.imgDir, { recursive: true })
      if (typeof image === 'string') writeFileSync(join(this.imgDir, id + '.img'), image)
      else if (image === null) rmSync(join(this.imgDir, id + '.img'), { force: true })
      const layout: Layout = { id, name, screens, image: image === undefined ? !!old?.image : typeof image === 'string', rev: (old?.rev ?? 0) + 1 }
      this.layouts = old ? this.layouts.map((l) => (l.id === id ? layout : l)) : [...this.layouts, layout]
      this.persist()
      return { ok: true, layout }
    } catch (e) { return { ok: false, reason: (e as Error).message } }
  }

  remove(id: string): boolean {
    if (!this.layouts.some((l) => l.id === id)) return false
    this.layouts = this.layouts.filter((l) => l.id !== id)
    try { rmSync(join(this.imgDir, id + '.img'), { force: true }); this.persist() } catch { /* kept in memory */ }
    return true
  }

  get(id: string) { return this.layouts.find((l) => l.id === id) }

  /** The saved picture as a data URL, or null. */
  image(id: string): string | null {
    if (!/^[a-z0-9-]{1,50}$/.test(id) || !this.get(id)?.image) return null
    try { return readFileSync(join(this.imgDir, id + '.img'), 'utf8') } catch { return null }
  }
}
