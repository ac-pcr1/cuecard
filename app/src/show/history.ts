/**
 * Show history: a plain record of the shows that were saved, imported, edited or run, newest first, each with a
 * snapshot of the whole show so the operator can look back and restore what was used. Lives in state/show-history/.
 * Snapshots are stored once per distinct content (by hash), so repeats cost nothing.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { validateShow, type Show } from './show.js'

export type HistoryEvent = 'started' | 'saved' | 'edited' | 'imported' | 'restored'
export type HistoryEntry = { id: string; at: string; event: HistoryEvent; name: string; steps: number; hash: string }

const MAX = 300
const COLLAPSE_MS = 10 * 60_000

export class ShowHistory {
  entries: HistoryEntry[] = []
  constructor(private dir: string) {
    try {
      const raw = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8'))
      if (Array.isArray(raw)) this.entries = raw.filter((e) => e && typeof e.id === 'string' && /^[a-f0-9]{16}$/.test(e.hash) && typeof e.name === 'string' && typeof e.at === 'string').slice(0, MAX)
    } catch { /* nothing yet */ }
  }

  private persist() {
    mkdirSync(this.dir, { recursive: true })
    const f = join(this.dir, 'index.json')
    writeFileSync(f + '.tmp', JSON.stringify(this.entries))
    renameSync(f + '.tmp', f)
    const keep = new Set(this.entries.map((e) => e.hash + '.json'))
    for (const f of readdirSync(this.dir)) if (/^[a-f0-9]{16}\.json$/.test(f) && !keep.has(f)) rmSync(join(this.dir, f), { force: true })
  }

  /** Remember that this show was saved, edited, run and so on. Quick edits of the same show in a row become one entry. */
  record(event: HistoryEvent, show: Show, now = Date.now()) {
    try {
      const text = JSON.stringify(show)
      const hash = createHash('sha1').update(text).digest('hex').slice(0, 16)
      mkdirSync(this.dir, { recursive: true })
      if (!existsSync(join(this.dir, hash + '.json'))) writeFileSync(join(this.dir, hash + '.json'), JSON.stringify(show, null, 2))
      const at = new Date(now).toISOString()
      const top = this.entries[0]
      const entry: HistoryEntry = { id: `${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`, at, event, name: show.name, steps: show.steps.length, hash }
      if (top && top.event === event && top.name === show.name && (event === 'edited' ? now - Date.parse(top.at) < COLLAPSE_MS : top.hash === hash && now - Date.parse(top.at) < COLLAPSE_MS)) this.entries[0] = { ...entry, id: top.id }
      else this.entries.unshift(entry)
      this.entries = this.entries.slice(0, MAX)
      this.persist()
    } catch { /* history is a convenience: never break the show over it */ }
  }

  list(): HistoryEntry[] { return this.entries }

  /** The show as it was at that entry, or null. */
  get(id: string): Show | null {
    const e = this.entries.find((x) => x.id === id)
    if (!e) return null
    try { return validateShow(JSON.parse(readFileSync(join(this.dir, e.hash + '.json'), 'utf8'))) } catch { return null }
  }
}
