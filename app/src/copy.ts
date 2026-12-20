/**
 * App wording, one table (public/copy.json) read by the server and by every page, so a message
 * reads the same everywhere. Each key has a simple (plain, short) and an advanced (technical) text;
 * the Simple / Advanced toggle picks which one is shown. Rules: docs/wording.md.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export type CopyMode = 'simple' | 'advanced'
type Table = Record<string, { simple: string; advanced: string }>

export function loadCopy(publicDir: string): Table {
  try {
    const raw = JSON.parse(readFileSync(join(publicDir, 'copy.json'), 'utf8')) as Record<string, unknown>
    const t: Table = {}
    for (const [k, v] of Object.entries(raw)) {
      const e = v as { simple?: unknown; advanced?: unknown }
      if (typeof e?.simple === 'string' && typeof e?.advanced === 'string') t[k] = { simple: e.simple, advanced: e.advanced }
    }
    return t
  } catch { return {} }
}

/** The text for a key in a mode, with {name} values filled in. A missing key returns the key itself so it is easy to spot. */
export function say(table: Table, key: string, mode: CopyMode, vars: Record<string, string> = {}): string {
  const e = table[key]
  if (!e) return key
  return e[mode].replace(/\{(\w+)\}/g, (_, n: string) => vars[n] ?? '')
}
