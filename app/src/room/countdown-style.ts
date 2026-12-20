/** How the viewer countdown page (/countdown) looks. Saved in state/countdown-style.json. */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export type CountdownStyle = {
  bg: string; text: string; accent: string; muted: string
  /** Size of each part as a percentage of the default (50 to 200). */
  titleScale: number; timerScale: number; messageScale: number
  align: 'center' | 'left'
  font: 'sans' | 'serif' | 'mono'
  showName: boolean
  /** A small picture shown above the text, as a data URL (png, jpg or svg), or ''. */
  logo: string
  /** Logo height in percent of the screen height (5 to 40). */
  logoSize: number
  /** Favourite colours for quick picking on the look page (up to 16). */
  palette: string[]
}

export const DEFAULT_COUNTDOWN_STYLE: CountdownStyle = {
  bg: '#0b1220', text: '#ffffff', accent: '#ffffff', muted: '#8fa3bf',
  titleScale: 100, timerScale: 100, messageScale: 100, align: 'center', font: 'sans', showName: true, logo: '', logoSize: 15,
  palette: ['#ffffff', '#000000', '#0b1220', '#8fa3bf', '#d40000', '#f5b301', '#2e9e5b', '#1e6fe0'],
}

const hex = (v: unknown, d: string) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : d)
const num = (v: unknown, lo: number, hi: number, d: number) => (Number.isFinite(+v!) && v !== '' && v !== null ? Math.min(hi, Math.max(lo, Math.round(+v!))) : d)

export function cleanStyle(raw: any, base: CountdownStyle = DEFAULT_COUNTDOWN_STYLE): CountdownStyle {
  const r = raw && typeof raw === 'object' ? raw : {}
  const logo = typeof r.logo === 'string' && (r.logo === '' || (r.logo.length <= 150_000 && /^data:image\/(png|jpe?g|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(r.logo))) ? r.logo : base.logo
  return {
    bg: hex(r.bg, base.bg), text: hex(r.text, base.text), accent: hex(r.accent, base.accent), muted: hex(r.muted, base.muted),
    titleScale: num(r.titleScale, 50, 200, base.titleScale), timerScale: num(r.timerScale, 50, 200, base.timerScale), messageScale: num(r.messageScale, 50, 200, base.messageScale),
    align: r.align === 'left' ? 'left' : r.align === 'center' ? 'center' : base.align,
    font: r.font === 'serif' || r.font === 'mono' || r.font === 'sans' ? r.font : base.font,
    showName: typeof r.showName === 'boolean' ? r.showName : base.showName,
    logo, logoSize: num(r.logoSize, 5, 40, base.logoSize),
    palette: Array.isArray(r.palette) ? [...new Set((r.palette as unknown[]).map((c) => hex(c, '')).filter(Boolean))].slice(0, 16) : base.palette,
  }
}

export class CountdownStyleStore {
  style: CountdownStyle = DEFAULT_COUNTDOWN_STYLE
  constructor(private file: string) {
    try { this.style = cleanStyle(JSON.parse(readFileSync(file, 'utf8'))) } catch { /* defaults */ }
  }
  set(raw: unknown): CountdownStyle {
    this.style = cleanStyle(raw, this.style)
    try { mkdirSync(dirname(this.file), { recursive: true }); writeFileSync(this.file + '.tmp', JSON.stringify(this.style)); renameSync(this.file + '.tmp', this.file) } catch { /* kept in memory */ }
    return this.style
  }
  /** Back to the default look; the favourite colours are kept. */
  reset(): CountdownStyle { return this.set({ ...DEFAULT_COUNTDOWN_STYLE, palette: this.style.palette }) }
}
