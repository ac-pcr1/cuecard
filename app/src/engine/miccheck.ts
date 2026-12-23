/**
 * Guided mic check before the show: one mic at a time, the presenter talks for a few seconds,
 * the check reads that mic's pre-fader (gain tap) meter and gives a verdict and, for a low or hot
 * mic, a suggested preamp gain. It never changes anything itself; Apply is a separate operator tap.
 */
export type Verdict = 'dead' | 'low' | 'ok' | 'hot' | 'clipping' | 'muted'
export type MicResult = { live?: number | null; heardOn?: string | null; ch: string; label: string; peakDb: number | null; avgDb: number | null; verdict: Verdict | null; note: string; suggestGain: number | null }
export type MicCheckConfig = { listenSec: number; targetDb: number; deadDb: number; lowDb: number; hotPeakDb: number; clipDb: number }
export const DEFAULT_MICCHECK: MicCheckConfig = { listenSec: 6, targetDb: -20, deadDb: -55, lowDb: -32, hotPeakDb: -6, clipDb: -1 }

export class MicCheck {
  active = false
  index = 0
  listeningUntil = 0
  results: MicResult[] = []
  private peak = -Infinity
  private sum = 0
  private n = 0
  private speechSum = 0
  private speechN = 0
  /** newest level per mic, and the loudest while listening (any mic, so a talker on the wrong strip is noticed) */
  private liveDb = new Map<string, number>()
  private heard = new Map<string, number>()

  constructor(public cfg: MicCheckConfig = DEFAULT_MICCHECK) {}

  start(mics: Array<{ ch: string; label: string }>): void {
    this.active = true
    this.index = 0
    this.listeningUntil = 0
    this.liveDb.clear(); this.heard.clear()
    this.results = mics.map((m) => ({ ch: m.ch, label: m.label, peakDb: null, avgDb: null, verdict: null, note: '', suggestGain: null }))
  }

  stop(): void {
    this.active = false
    this.listeningUntil = 0
  }

  /** Start (or redo) listening to the current mic. */
  listen(now: number): void {
    if (!this.active || !this.results[this.index]) return
    this.peak = -Infinity
    this.sum = this.n = this.speechSum = this.speechN = 0
    this.heard.clear()
    this.listeningUntil = now + this.cfg.listenSec * 1000
  }

  goTo(i: number): void {
    if (i < 0 || i >= this.results.length) return
    this.index = i
    this.listeningUntil = 0
  }

  /** Meter level (gain tap, dBFS) for the current mic; call per frame. */
  feed(ch: string, db: number, now: number, read: (key: string) => number): void {
    if (!this.active) return
    if (this.results.some((x) => x.ch === ch)) {
      this.liveDb.set(ch, db)
      if (this.listeningUntil) this.heard.set(ch, Math.max(this.heard.get(ch) ?? -Infinity, db))
    }
    if (!this.listeningUntil) return
    const r = this.results[this.index]
    if (!r || r.ch !== ch) return
    if (now >= this.listeningUntil) return this.finish(read)
    this.peak = Math.max(this.peak, db)
    this.sum += db
    this.n++
    if (db > this.cfg.deadDb + 10) { this.speechSum += db; this.speechN++ }
  }

  /** Call regularly so a mic with no meter frames still finishes. */
  tick(now: number, read: (key: string) => number): void {
    if (this.listeningUntil && now >= this.listeningUntil) this.finish(read)
  }

  private finish(read: (key: string) => number): void {
    this.listeningUntil = 0
    const r = this.results[this.index]
    if (!r) return
    const c = this.cfg
    const avg = this.speechN >= 5 ? this.speechSum / this.speechN : this.n ? this.sum / this.n : null
    r.peakDb = Number.isFinite(this.peak) ? Math.round(this.peak * 10) / 10 : null
    r.avgDb = avg === null ? null : Math.round(avg * 10) / 10
    r.suggestGain = null
    const gain = read(`${r.ch}.gain`)
    const suggest = () => (avg === null ? null : Math.round(Math.max(0, Math.min(80, gain + (c.targetDb - avg)))))
    if (read(`${r.ch}.mute`) === 1) { r.verdict = 'muted'; r.note = 'Muted on the mixer: unmute it, then listen again.' }
    else if (r.peakDb === null || r.peakDb < c.deadDb) {
      r.verdict = 'dead'; r.note = 'Nothing heard: check the cable, the mic switch, batteries or 48 V.'
      let best: string | null = null, bestDb = c.deadDb + 10
      for (const [k, v] of this.heard) if (k !== r.ch && v > bestDb) { best = k; bestDb = v }
      if (best) { const o = this.results.find((x) => x.ch === best); r.heardOn = best; r.note = `Nothing on this mic, but a voice came in on ${o?.label ?? best}: is the talker on the right mic, or is the strip patched differently?` }
    }
    else if (r.peakDb >= c.clipDb) { r.verdict = 'clipping'; r.suggestGain = suggest(); r.note = 'Hitting the top: lower the gain.' }
    else if (r.peakDb >= c.hotPeakDb) { r.verdict = 'hot'; r.suggestGain = suggest(); r.note = 'Loud peaks: a little less gain gives headroom.' }
    else if (avg !== null && avg < c.lowDb) { r.verdict = 'low'; r.suggestGain = suggest(); r.note = 'Quiet: more gain, or move the mic closer.' }
    else { r.verdict = 'ok'; r.note = 'Good level.' }
    if (r.suggestGain === gain) r.suggestGain = null
    if (this.index < this.results.length - 1 && r.verdict === 'ok') this.index++
  }

  state(now: number) {
    return {
      active: this.active,
      index: this.index,
      listening: this.listeningUntil > now,
      secondsLeft: this.listeningUntil > now ? Math.ceil((this.listeningUntil - now) / 1000) : 0,
      results: this.results.map((x) => ({ ...x, live: this.liveDb.get(x.ch) ?? null })),
    }
  }
}
