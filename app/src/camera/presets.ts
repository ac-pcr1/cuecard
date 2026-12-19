/**
 * Preset labels and preview pictures, kept by the app so they work with any camera make.
 * Names live in state/camera-presets/names.json, pictures in 1.img, 2.img ... (small JPEGs
 * taken from the camera's OBS source at the moment a preset is saved or refreshed).
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export class PresetBook {
  private names: Record<string, string> = {}

  constructor(private dir: string) {
    try { this.names = JSON.parse(readFileSync(join(dir, 'names.json'), 'utf8')) } catch { /* none yet */ }
  }

  private ok(n: number) { return Number.isInteger(n) && n >= 1 && n <= 255 }

  name(n: number): string { return this.names[String(n)] ?? '' }

  setName(n: number, name: string): boolean {
    if (!this.ok(n)) return false
    const clean = name.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 32)
    if (clean) this.names[String(n)] = clean
    else delete this.names[String(n)]
    try {
      mkdirSync(this.dir, { recursive: true })
      const f = join(this.dir, 'names.json')
      writeFileSync(f + '.tmp', JSON.stringify(this.names))
      renameSync(f + '.tmp', f)
    } catch { /* still in memory until restart */ }
    return true
  }

  /** Stores a "data:image/...;base64,..." picture (OBS sends jpg; the fake OBS sends svg). */
  saveSnapshot(n: number, dataUrl: string | null): boolean {
    if (!dataUrl || !this.ok(n) || !/^data:image\/(jpe?g|png|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(dataUrl)) return false
    try {
      mkdirSync(this.dir, { recursive: true })
      writeFileSync(join(this.dir, `${n}.img`), dataUrl)
      return true
    } catch { return false }
  }

  snapshot(n: number): { type: string; data: Buffer } | null {
    if (!this.ok(n)) return null
    try {
      const m = /^data:(image\/[a-z+]+);base64,(.+)$/.exec(readFileSync(join(this.dir, `${n}.img`), 'utf8'))
      return m ? { type: m[1].replace('jpg', 'jpeg'), data: Buffer.from(m[2], 'base64') } : null
    } catch { return null }
  }

  /** Forgets a preset's name and picture (the position itself stays on the camera). */
  clear(n: number): boolean {
    if (!this.ok(n)) return false
    this.setName(n, '')
    try { rmSync(join(this.dir, `${n}.img`), { force: true }) } catch { return false }
    return true
  }

  /** When the picture was last taken (for cache-busting), or 0. */
  snapshotTime(n: number): number {
    const f = join(this.dir, `${n}.img`)
    try { return existsSync(f) ? Math.round(statSync(f).mtimeMs) : 0 } catch { return 0 }
  }

  /** Everything the pages need: our names win over the camera's own. */
  list(count: number, cameraNames: { number: number; name: string }[] = []) {
    return Array.from({ length: count }, (_, i) => {
      const number = i + 1
      const cam = cameraNames.find((c) => c.number === number)?.name ?? ''
      const camName = /^preset\s*0*\d+$/i.test(cam) ? '' : cam
      return { number, name: this.name(number) || camName, snapshot: this.snapshotTime(number) }
    })
  }
}
