/**
 * Timed fader moves for cues ("fade player1 -20 over 3s"). A fade starts from the fader's live level, steps
 * every ~100 ms (the mixer write rate), and gives way to the operator: if the fader is moved by hand, the
 * fade stops and leaves it where they put it. Everything is written through `set`, so the write guard
 * and the operator-move detection of auto-mix still apply.
 */
export type Curve = 'linear' | 'ease'

export type FadeIo = {
  /** Live level of a key, or null when the mixer has not reported it. */
  get(key: string): number | null
  set(key: string, value: number): { ok: boolean; reason?: string }
  /** In dry run a fade is one logged write of the end level. */
  dryRun(): boolean
  log(m: string): void
  /** Optional: a fade ended short of its level because a write was refused (the mixer dropped). */
  failed?(key: string, reason: string): void
}

const ease = (t: number) => t * t * (3 - 2 * t) // smoothstep
const shape = (c: Curve, t: number) => (c === 'ease' ? ease(t) : t)

type Run = { timer: NodeJS.Timeout; recent: number[] }

export class FadeRunner {
  private runs = new Map<string, Run>()
  constructor(private io: FadeIo, private opts: { stepMs?: number; now?: () => number } = {}) {}

  active(): string[] { return [...this.runs.keys()] }

  start(key: string, to: number, ms: number, curve: Curve = 'linear'): { ok: boolean; reason?: string; dryRun?: boolean } {
    const from = this.io.get(key)
    if (from === null) return { ok: false, reason: 'the mixer has not reported that fader yet' }
    this.cancel(key)
    if (this.io.dryRun() || ms <= 0 || Math.abs(to - from) < 0.05) {
      const r = this.io.set(key, to)
      if (this.io.dryRun() && r.ok) this.io.log(`[dry-run] fade ${key} ${round(from)} -> ${to} over ${ms} ms (one write)`)
      return r.ok ? { ok: true, dryRun: this.io.dryRun() } : r
    }
    const now = this.opts.now ?? Date.now
    const t0 = now()
    const run: Run = { recent: [from], timer: undefined as unknown as NodeJS.Timeout }
    const step = () => {
      const live = this.io.get(key)
      // not one of the levels we wrote lately: somebody moved the fader, so they win
      if (live !== null && !run.recent.some((v) => Math.abs(v - live) <= 0.6)) {
        this.stop(key); this.io.log(`fade of ${key} stopped: the fader was moved by hand`)
        return
      }
      const t = Math.min(1, (now() - t0) / ms)
      const v = t >= 1 ? to : round(from + (to - from) * shape(curve, t))
      const r = this.io.set(key, v)
      if (!r.ok) { this.stop(key); this.io.log(`fade of ${key} stopped: ${r.reason}`); this.io.failed?.(key, r.reason ?? 'refused'); return }
      run.recent.push(v); if (run.recent.length > 3) run.recent.shift()
      if (t >= 1) this.stop(key)
    }
    run.timer = setInterval(step, this.opts.stepMs ?? 100)
    run.timer.unref?.()
    this.runs.set(key, run)
    step()
    return { ok: true }
  }

  private stop(key: string) { const r = this.runs.get(key); if (r) { clearInterval(r.timer); this.runs.delete(key) } }
  cancel(key?: string) { if (key) this.stop(key); else for (const k of [...this.runs.keys()]) this.stop(k) }
}

const round = (v: number) => Math.round(v * 10) / 10
