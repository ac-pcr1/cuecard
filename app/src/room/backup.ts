/**
 * Settings backup: everything that is configuration rather than a show, in one plain JSON file.
 *   room settings (device addresses etc.), presenter files, mix profiles, countdown look, camera preset names and pictures.
 * Passwords and PINs are left OUT of the file. Restoring keeps the ones already on this computer.
 * Shows have their own export (see ShowRunner.exportAll).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync, copyFileSync } from 'node:fs'
import { join } from 'node:path'

export interface BackupDirs { roomPath: string; profilesDir: string; presentersDir: string; stateDir: string }
type Named = { file: string; content: unknown }
export interface Backup {
  format: 'cue-card-settings'; version: 1; exportedAt: string; app: string
  room: Record<string, unknown>; redacted: string[]
  presenters: Named[]; profiles: Named[]
  countdownStyle: unknown
  cameraPresets: { names: Record<string, string>; pictures: Record<string, string> }
  /** Saved room-screen layouts and their pictures (data URLs by layout id). */
  screenLayouts?: { layouts: unknown[]; images: Record<string, string> }
}

const SECRET = /^(password|pin|token|secret)$/i
const FILE = /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,59}\.json$/
const PICTURE = /^data:image\/(jpe?g|png|svg\+xml);base64,[A-Za-z0-9+/=]+$/
const LAYOUT_PICTURE = /^data:image\/(jpe?g|png|webp);base64,[A-Za-z0-9+/=]+$/

function strip(v: unknown, path: string, out: string[]): unknown {
  if (Array.isArray(v)) return v.map((x, i) => strip(x, `${path}[${i}]`, out))
  if (v && typeof v === 'object') {
    const r: Record<string, unknown> = {}
    for (const [k, x] of Object.entries(v)) {
      if (SECRET.test(k) && typeof x === 'string' && x) { out.push(`${path}.${k}`.replace(/^\./, '')); r[k] = '' } else r[k] = strip(x, `${path}.${k}`, out)
    }
    return r
  }
  return v
}
/** put back secrets that exist on this computer where the backup has none */
function keepSecrets(next: unknown, cur: unknown): unknown {
  if (Array.isArray(next)) return next.map((x, i) => keepSecrets(x, Array.isArray(cur) ? cur[i] : undefined))
  if (next && typeof next === 'object') {
    const r: Record<string, unknown> = {}
    const c = cur && typeof cur === 'object' ? (cur as Record<string, unknown>) : {}
    for (const [k, x] of Object.entries(next)) r[k] = SECRET.test(k) && !x && typeof c[k] === 'string' ? c[k] : keepSecrets(x, c[k])
    return r
  }
  return next
}
function readJson(f: string): unknown { try { return JSON.parse(readFileSync(f, 'utf8')) } catch { return null } }
function readDir(dir: string): Named[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir).filter((f) => FILE.test(f)).map((file) => ({ file, content: readJson(join(dir, file)) })).filter((x) => x.content !== null)
}
function atomic(f: string, text: string) { writeFileSync(f + '.tmp', text); renameSync(f + '.tmp', f) }

export class SettingsBackup {
  constructor(private d: BackupDirs) {}

  export(version: string): Backup {
    const redacted: string[] = []
    const room = (strip(readJson(this.d.roomPath) ?? {}, '', redacted) ?? {}) as Record<string, unknown>
    const pdir = join(this.d.stateDir, 'camera-presets')
    const names = (readJson(join(pdir, 'names.json')) ?? {}) as Record<string, string>
    const pictures: Record<string, string> = {}
    if (existsSync(pdir)) for (const f of readdirSync(pdir)) {
      const m = /^(\d{1,3})\.img$/.exec(f); if (!m) continue
      const t = readFileSync(join(pdir, f), 'utf8'); if (PICTURE.test(t)) pictures[m[1]] = t
    }
    return {
      format: 'cue-card-settings', version: 1, exportedAt: new Date().toISOString(), app: version,
      room, redacted, presenters: readDir(this.d.presentersDir), profiles: readDir(this.d.profilesDir),
      countdownStyle: readJson(join(this.d.stateDir, 'countdown-style.json')), cameraPresets: { names, pictures },
      screenLayouts: this.exportLayouts(),
    }
  }

  private exportLayouts() {
    const layouts = readJson(join(this.d.stateDir, 'screen-layouts.json'))
    const images: Record<string, string> = {}
    const dir = join(this.d.stateDir, 'screen-images')
    if (existsSync(dir)) for (const f of readdirSync(dir)) {
      const m = /^([a-z0-9-]{1,50})\.img$/.exec(f); if (!m) continue
      const t = readFileSync(join(dir, f), 'utf8'); if (LAYOUT_PICTURE.test(t)) images[m[1]] = t
    }
    return { layouts: Array.isArray(layouts) ? layouts : [], images }
  }

  /** What a file would restore, without changing anything. */
  describe(data: unknown): { ok: boolean; reason?: string; summary?: string[] } {
    const b = data as Partial<Backup>
    if (!b || b.format !== 'cue-card-settings' || b.version !== 1) return { ok: false, reason: 'that file is not a Cue Card settings backup' }
    const s: string[] = []
    if (b.room && typeof b.room === 'object' && Object.keys(b.room).length) s.push('room settings and device addresses (passwords and PINs on this computer are kept)')
    if (b.presenters?.length) s.push(`${b.presenters.length} presenter file${b.presenters.length > 1 ? 's' : ''}`)
    if (b.profiles?.length) s.push(`${b.profiles.length} mix profile${b.profiles.length > 1 ? 's' : ''}`)
    if (b.countdownStyle) s.push('countdown look')
    const np = Object.keys(b.cameraPresets?.names ?? {}).length, pp = Object.keys(b.cameraPresets?.pictures ?? {}).length
    if (np || pp) s.push(`camera preset names (${np}) and pictures (${pp})`)
    if (b.screenLayouts?.layouts?.length) s.push(`${b.screenLayouts.layouts.length} saved screen layout${b.screenLayouts.layouts.length > 1 ? 's' : ''}`)
    return s.length ? { ok: true, summary: s } : { ok: false, reason: 'the file has nothing to restore' }
  }

  restore(data: unknown): { ok: boolean; reason?: string; restored: string[]; skipped: string[]; restartNeeded: boolean } {
    const out = { ok: true, restored: [] as string[], skipped: [] as string[], restartNeeded: false } as { ok: boolean; reason?: string; restored: string[]; skipped: string[]; restartNeeded: boolean }
    const d = this.describe(data); if (!d.ok) return { ...out, ok: false, reason: d.reason }
    const b = data as Backup
    try {
      if (b.room && typeof b.room === 'object' && Object.keys(b.room).length) {
        const merged = keepSecrets(b.room, readJson(this.d.roomPath) ?? {})
        if (existsSync(this.d.roomPath)) copyFileSync(this.d.roomPath, this.d.roomPath + '.bak')
        mkdirSync(join(this.d.roomPath, '..'), { recursive: true })
        atomic(this.d.roomPath, JSON.stringify(merged, null, 2)); out.restored.push('room settings'); out.restartNeeded = true
      }
      const files = (list: Named[] | undefined, dir: string, label: string) => {
        let n = 0
        for (const x of list ?? []) {
          if (!x || typeof x.file !== 'string' || !FILE.test(x.file) || x.content === null || typeof x.content !== 'object') { out.skipped.push(`${label}: ${String((x as Named)?.file).slice(0, 40)}`); continue }
          mkdirSync(dir, { recursive: true }); atomic(join(dir, x.file), JSON.stringify(x.content, null, 2)); n++
        }
        if (n) out.restored.push(`${n} ${label}${n > 1 ? 's' : ''}`)
      }
      files(b.presenters, this.d.presentersDir, 'presenter file')
      files(b.profiles, this.d.profilesDir, 'mix profile')
      if (b.countdownStyle && typeof b.countdownStyle === 'object') { mkdirSync(this.d.stateDir, { recursive: true }); atomic(join(this.d.stateDir, 'countdown-style.json'), JSON.stringify(b.countdownStyle)); out.restored.push('countdown look'); out.restartNeeded = true }
      const pdir = join(this.d.stateDir, 'camera-presets')
      const names = b.cameraPresets?.names, pics = b.cameraPresets?.pictures
      if (names && typeof names === 'object') {
        const clean: Record<string, string> = {}
        for (const [k, v] of Object.entries(names)) if (/^\d{1,3}$/.test(k) && typeof v === 'string') clean[k] = v.replace(/[\u0000-\u001f<>]/g, '').slice(0, 32)
        if (Object.keys(clean).length) { mkdirSync(pdir, { recursive: true }); atomic(join(pdir, 'names.json'), JSON.stringify(clean)); out.restored.push('camera preset names'); out.restartNeeded = true }
      }
      if (pics && typeof pics === 'object') {
        let n = 0
        for (const [k, v] of Object.entries(pics)) if (/^\d{1,3}$/.test(k) && typeof v === 'string' && PICTURE.test(v)) { mkdirSync(pdir, { recursive: true }); writeFileSync(join(pdir, `${k}.img`), v); n++ }
        if (n) { out.restored.push(`${n} camera preset picture${n > 1 ? 's' : ''}`); out.restartNeeded = true }
      }
      const sl = b.screenLayouts
      if (sl && Array.isArray(sl.layouts) && sl.layouts.length && sl.layouts.length <= 100) {
        mkdirSync(join(this.d.stateDir, 'screen-images'), { recursive: true })
        atomic(join(this.d.stateDir, 'screen-layouts.json'), JSON.stringify(sl.layouts, null, 2))
        let n = 0
        for (const [id, v] of Object.entries(sl.images ?? {})) if (/^[a-z0-9-]{1,50}$/.test(id) && typeof v === 'string' && LAYOUT_PICTURE.test(v) && v.length <= 1_500_000) { writeFileSync(join(this.d.stateDir, 'screen-images', `${id}.img`), v); n++ }
        out.restored.push(`${sl.layouts.length} screen layout${sl.layouts.length > 1 ? 's' : ''}${n ? ` with ${n} picture${n > 1 ? 's' : ''}` : ''}`); out.restartNeeded = true
      }
    } catch (e) { return { ...out, ok: false, reason: (e as Error).message } }
    return out
  }
}
