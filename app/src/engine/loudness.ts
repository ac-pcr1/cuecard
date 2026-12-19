/**
 * Approximate program loudness for the stream, from the mixer's own master meter.
 *
 * Not a true LUFS meter: the DLZ meter frames are ~20 Hz level readings, not audio, so there is
 * no K-weighting and we don't yet know whether they are peak or RMS. The figure is the power
 * average of (master meter + master fader) over 3 s (short-term) and over the whole show with a
 * -70 / -10 relative gate (integrated, as in BS.1770), plus `offsetDb`, which you set once by
 * comparing against a real LUFS meter (OBS plugin, Youlean, the platform's stats).
 */
export type LoudnessConfig = { targetLufs: number; toleranceLu: number; offsetDb: number; warnAfterSec: number }
export const DEFAULT_LOUDNESS: LoudnessConfig = { targetLufs: -16, toleranceLu: 2, offsetDb: 0, warnAfterSec: 10 }

const toPow = (db: number) => 10 ** (db / 10)
const toDb = (p: number) => (p > 0 ? 10 * Math.log10(p) : -Infinity)

export class LoudnessMeter {
  private short: Array<{ t: number; p: number }> = []
  /** 400 ms blocks for the integrated figure (power, count). */
  private blocks: number[] = []
  private blockSum = 0
  private blockN = 0
  private blockStart = 0
  private driftSince: number | null = null

  constructor(public cfg: LoudnessConfig = DEFAULT_LOUDNESS) {}

  /** levelDb: program level in dBFS (master meter + master fader); at: ms. */
  add(levelDb: number, at: number): void {
    const p = toPow(Math.max(-120, levelDb + this.cfg.offsetDb))
    this.short.push({ t: at, p })
    while (this.short.length && at - this.short[0].t > 3000) this.short.shift()
    if (!this.blockN) this.blockStart = at
    this.blockSum += p
    this.blockN++
    if (at - this.blockStart >= 400) {
      this.blocks.push(this.blockSum / this.blockN)
      if (this.blocks.length > 9000) this.blocks.shift() // one hour of blocks
      this.blockSum = 0
      this.blockN = 0
    }
  }

  reset(): void {
    this.short = []
    this.blocks = []
    this.blockSum = this.blockN = 0
    this.driftSince = null
  }

  shortTerm(): number | null {
    if (this.short.length < 10) return null
    const v = toDb(this.short.reduce((a, x) => a + x.p, 0) / this.short.length)
    return Number.isFinite(v) ? v : null
  }

  integrated(): number | null {
    const abs = this.blocks.filter((p) => p > toPow(-70))
    if (!abs.length) return null
    const rel = toDb(abs.reduce((a, b) => a + b, 0) / abs.length) - 10
    const gated = abs.filter((p) => p > toPow(rel))
    return gated.length ? toDb(gated.reduce((a, b) => a + b, 0) / gated.length) : null
  }

  /** Call ~1 Hz. Warns once the short-term level has been off target for warnAfterSec. */
  status(now: number) {
    const st = this.shortTerm()
    const c = this.cfg
    const silent = st === null || st < -50
    const off = !silent && Math.abs(st! - c.targetLufs) > c.toleranceLu
    if (off) this.driftSince ??= now
    else this.driftSince = null
    const warn = this.driftSince !== null && now - this.driftSince >= c.warnAfterSec * 1000
    const r = (v: number | null) => (v === null ? null : Math.round(v * 10) / 10)
    return {
      approx: true,
      shortTerm: r(st),
      integrated: r(this.integrated()),
      target: c.targetLufs,
      tolerance: c.toleranceLu,
      state: silent ? 'silent' : warn ? (st! > c.targetLufs ? 'loud' : 'quiet') : 'ok',
    }
  }
}
