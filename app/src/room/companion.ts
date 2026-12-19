/**
 * Bitfocus Companion (3.x and later) button presses over its HTTP API:
 *   POST <url>/api/location/<page>/<row>/<column>/press
 * With no URL configured, presses are refused and logged, so nothing is reached.
 */
import type { CompanionPress } from './config.js'

export class Companion {
  constructor(private url: string, private log: (m: string) => void) {}

  get configured() {
    return !!this.url
  }

  async press(p: CompanionPress): Promise<{ ok: boolean; reason?: string }> {
    const where = `${p.page}/${p.row}/${p.col}`
    if (!this.url) {
      this.log(`companion not configured: skipped press ${where}`)
      return { ok: false, reason: 'companion not configured' }
    }
    try {
      const r = await fetch(`${this.url.replace(/\/$/, '')}/api/location/${where}/press`, { method: 'POST', signal: AbortSignal.timeout(2000) })
      this.log(`companion press ${where}: ${r.status}`)
      return r.ok ? { ok: true } : { ok: false, reason: `HTTP ${r.status}` }
    } catch (e) {
      this.log(`companion press ${where} failed: ${(e as Error).message}`)
      return { ok: false, reason: (e as Error).message }
    }
  }
}

/** "1/0/1, 1/0/2" -> presses. */
export function parsePresses(s: string): CompanionPress[] {
  return s
    .split(/[,\s]+/)
    .filter(Boolean)
    .map((t) => t.split('/').map(Number))
    .filter((a) => a.length === 3 && a.every((n) => Number.isInteger(n) && n >= 0))
    .map(([page, row, col]) => ({ page, row, col }))
}
