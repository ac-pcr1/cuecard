/**
 * The product name lives in ONE place so it can be swapped later:
 *   1. env APP_NAME (e.g. in .env / docker-compose), else
 *   2. public/brand.json  {"name": "Cue Card"}, else
 *   3. the default below.
 * Pages pick it up from /brand.js (window.BRAND). Nothing else in the code hard-codes the name.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export const DEFAULT_BRAND = 'Cue Card'

export function brandName(publicDir: string): string {
  const env = process.env.APP_NAME?.trim()
  if (env) return env.slice(0, 40)
  try {
    const n = JSON.parse(readFileSync(join(publicDir, 'brand.json'), 'utf8')).name
    if (typeof n === 'string' && n.trim()) return n.trim().slice(0, 40)
  } catch { /* fall through to the default */ }
  return DEFAULT_BRAND
}

/** Script served at /brand.js: sets window.BRAND, completes the page title, fills [data-brand] elements. */
export function brandScript(name: string): string {
  return `(() => {
  const name = ${JSON.stringify(name)}
  window.BRAND = name
  const t = document.title.trim()
  document.title = t && t !== name ? t + ' \\u00b7 ' + name : name
  if (!document.querySelector('link[rel~=icon]')) { const l = document.createElement('link'); l.rel = 'icon'; l.type = 'image/svg+xml'; l.href = '/logo.svg'; document.head.appendChild(l) }
  const fill = () => document.querySelectorAll('[data-logo]').forEach((e) => { e.src = '/logo.svg'; e.alt = name })
  const fillName = () => document.querySelectorAll('[data-brand]').forEach((e) => { e.textContent = name })
  const all = () => { fill(); fillName() }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', all); else all()
})()
`
}
