/**
 * The deterministic auto-mix loop ("producer" layer). Pure logic, no I/O:
 * feed it meter frames and mixer state, call tick(), get back the writes to make.
 *
 * Fast gain-sharing between mics stays in the mixer's DSP (its own AutoMix).
 * This loop does the slow work on top: bed ducking, voice balance, master loudness,
 * clip guard, and backing off when an operator touches a fader.
 */
import type { MeterFrame } from '../dlz/meters.js'
import type { Profile } from './profile.js'

export type Action = { key: string; value: number; reason: string }

type MicStats = { speechSec: number; avgDb: number | null; lastActive: number }

const round = (v: number, step: number) => Math.round(v / step) * step
/** A fader pulled all the way down (the console reports -200). The loop must not bring it back up. */
const isOff = (db: number) => db <= -90

export class AutoMixEngine {
  /** The auto-mix loop (balance, master loudness, clip guard, and ducking while it runs). */
  enabled = false
  /** Music ducking on its own, with the auto-mix loop off. */
  duckOn = false
  /** Far-end (Zoom/Teams) leveling. */
  farEndOn = false
  private mics = new Map<string, MicStats>()
  private clipFrames = new Map<string, number>()
  private clipCooldownUntil = new Map<string, number>()
  private handsOffUntil = new Map<string, number>()
  /** Fader values this engine wrote in the last few seconds, to tell our moves (and their
   *  late, coalesced echoes) from an operator's. */
  private ours = new Map<string, Array<{ v: number; t: number }>>()
  private bedLevel = new Map<string, number>()
  private lastBalanceAt = new Map<string, number>()
  private lastVoiceAt = -Infinity
  private farEnd: { avgDb: number | null; lastActive: number; lastStepAt: number } = { avgDb: null, lastActive: -Infinity, lastStepAt: -Infinity }
  private lastTick: number | null = null
  private masterAvg: number | null = null
  readonly log: Array<{ at: number } & Action> = []

  constructor(public profile: Profile) {}

  setProfile(p: Profile): void {
    this.profile = p
    this.mics.clear()
    this.bedLevel.clear()
    this.farEnd = { avgDb: null, lastActive: -Infinity, lastStepAt: -Infinity }
  }

  /** Called on every meter frame (~10-30 Hz). Only updates statistics. */
  onMeters(frame: MeterFrame): void {
    const p = this.profile
    const now = frame.at
    for (const mic of p.mics) {
      const lv = frame.levels[mic.ch]
      if (!lv) continue
      const level = lv.gain ?? lv.pre
      if (level === undefined) continue
      const st = this.mics.get(mic.ch) ?? { speechSec: 0, avgDb: null, lastActive: -Infinity }
      if (level > p.vadThresholdDb) {
        st.lastActive = now
        this.lastVoiceAt = now
        st.speechSec += 0.1
        // slow EMA (~10 s at 10 Hz) of speech level only
        st.avgDb = st.avgDb === null ? level : st.avgDb + (level - st.avgDb) * 0.01
      }
      this.mics.set(mic.ch, st)
      // clip guard counts consecutive hot frames on the pre-fader taps
      const hot = Math.max(lv.pre ?? -99, lv.gain ?? -99) >= p.clipGuard.ceilingDb
      this.clipFrames.set(mic.ch, hot ? (this.clipFrames.get(mic.ch) ?? 0) + 1 : 0)
    }
    // far end: a faster average (~3 s) so a new guest settles quickly
    const fe = frame.levels[p.farEnd.ch]
    const feDb = fe?.gain ?? fe?.pre
    if (feDb !== undefined && feDb > p.vadThresholdDb) {
      this.farEnd.lastActive = now
      this.farEnd.avgDb = this.farEnd.avgDb === null ? feDb : this.farEnd.avgDb + (feDb - this.farEnd.avgDb) * 0.03
    }
    const master = frame.levels['m']?.post
    if (master !== undefined && master > -60) {
      this.masterAvg = this.masterAvg === null ? master : this.masterAvg + (master - this.masterAvg) * 0.005
    }
  }

  /** Called when the mixer reports a change. Detects operator moves on faders. */
  onStateChange(key: string, value: number, now: number): void {
    if (!key.endsWith('.mix')) return
    const mine = (this.ours.get(key) ?? []).filter((w) => now - w.t < 3000)
    this.ours.set(key, mine)
    if (mine.some((w) => Math.abs(w.v - value) < 0.26)) return
    // someone else moved it: hands off this channel for a while
    const ch = key.slice(0, -'.mix'.length)
    this.handsOffUntil.set(ch, now + this.profile.overrideBackoffSec * 1000)
    this.ours.delete(key)
    this.bedLevel.delete(ch)
  }

  isHandsOff(ch: string, now: number): boolean {
    return (this.handsOffUntil.get(ch) ?? 0) > now
  }

  /** The mixer link dropped: what we thought the faders were doing is out of date. */
  forgetMixer(): void {
    this.bedLevel.clear()
    this.ours.clear()
    this.clipFrames.clear()
  }

  /** Releases a manual hold (UI button). */
  release(ch: string): void {
    this.handsOffUntil.delete(ch)
  }

  /** Call ~2-10 times a second. Returns writes; the caller sends them through the guard. */
  tick(now: number, fader: (key: string) => number): Action[] {
    const dt = this.lastTick === null ? 0 : Math.min(1, (now - this.lastTick) / 1000)
    this.lastTick = now
    if (!this.enabled && !this.duckOn && !this.farEndOn) return []
    const p = this.profile
    const out: Action[] = []
    const push = (a: Action) => {
      out.push(a)
      if (a.key.endsWith('.mix')) {
        const list = (this.ours.get(a.key) ?? []).filter((w) => now - w.t < 3000)
        list.push({ v: a.value, t: now })
        this.ours.set(a.key, list)
      }
      this.log.push({ at: now, ...a })
      if (this.log.length > 500) this.log.shift()
    }

    // 1. Bed ducking: an open (unmuted) mic or the far end talking dips the music
    const hold = p.duck.holdSec * 1000
    const voiceActive =
      p.mics.some((m) => fader(`${m.ch}.mute`) !== 1 && now - (this.mics.get(m.ch)?.lastActive ?? -Infinity) < hold) ||
      (fader(`${p.farEnd.ch}.mute`) !== 1 && now - this.farEnd.lastActive < hold)
    for (const bed of this.enabled || this.duckOn ? p.beds : []) {
      if (this.isHandsOff(bed.ch, now)) continue
      const key = `${bed.ch}.mix`
      if (isOff(fader(key))) { this.bedLevel.delete(bed.ch); continue }
      const target = voiceActive ? bed.baseDb - p.duck.depthDb : bed.baseDb
      const cur = this.bedLevel.get(bed.ch) ?? fader(key)
      const rate = target < cur ? p.duck.attackDbPerSec : p.duck.releaseDbPerSec
      const step = rate * dt
      const next = Math.abs(target - cur) <= step ? target : cur + Math.sign(target - cur) * step
      this.bedLevel.set(bed.ch, next)
      const send = round(next, 0.5)
      if (Math.abs(send - fader(key)) >= 0.5)
        push({ key, value: send, reason: voiceActive ? 'duck bed under voice' : 'bed back up' })
    }

    // 2. Far-end leveling: ride the Zoom/Teams return toward a steady level, only while it talks
    const fe = p.farEnd
    if (this.farEndOn && this.farEnd.avgDb !== null && now - this.farEnd.lastActive < 1000 && !this.isHandsOff(fe.ch, now)
      && now - this.farEnd.lastStepAt >= fe.intervalSec * 1000) {
      const key = `${fe.ch}.mix`
      const desired = fe.baseDb + Math.max(-fe.maxTrimDb, Math.min(fe.maxTrimDb, fe.targetDb - this.farEnd.avgDb))
      const cur = fader(key)
      if (!isOff(cur) && Math.abs(desired - cur) >= fe.stepDb) {
        this.farEnd.lastStepAt = now
        push({ key, value: round(cur + Math.sign(desired - cur) * fe.stepDb, 0.5), reason: `level far end (avg ${this.farEnd.avgDb.toFixed(1)} dBFS)` })
      }
    }
    if (!this.enabled) return out

    // 3. Voice balance: trim each mic's fader so its long-term speech level meets the target
    if (p.voiceBalance.enabled) {
      const vb = p.voiceBalance
      for (const mic of p.mics) {
        const st = this.mics.get(mic.ch)
        if (!st || st.avgDb === null || st.speechSec < vb.minSpeechSec || this.isHandsOff(mic.ch, now)) continue
        if (now - (this.lastBalanceAt.get(mic.ch) ?? -Infinity) < vb.intervalSec * 1000) continue
        const key = `${mic.ch}.mix`
        const want = Math.max(-vb.maxTrimDb, Math.min(vb.maxTrimDb, vb.targetDb - st.avgDb))
        const desired = vb.baseFaderDb + want
        const cur = fader(key)
        if (!isOff(cur) && Math.abs(desired - cur) >= vb.stepDb) {
          const next = round(cur + Math.sign(desired - cur) * vb.stepDb, 0.5)
          this.lastBalanceAt.set(mic.ch, now)
          push({ key, value: next, reason: `balance ${mic.label} (speech avg ${st.avgDb.toFixed(1)} dBFS)` })
        }
      }
    }

    // 4. Master loudness (approximate: average pre-master-fader level)
    if (p.loudness.enabled && this.masterAvg !== null && !this.isHandsOff('m', now)) {
      const l = p.loudness
      const want = Math.max(-l.maxTrimDb, Math.min(l.maxTrimDb, l.targetDb - this.masterAvg))
      const cur = fader('m.mix')
      if (!isOff(cur) && Math.abs(want - cur) >= l.stepDb)
        push({ key: 'm.mix', value: round(cur + Math.sign(want - cur) * l.stepDb, 0.5), reason: 'master loudness' })
    }

    // 5. Clip guard: pull preamp gain down on a mic that keeps hitting the ceiling
    if (p.clipGuard.enabled) {
      const c = p.clipGuard
      for (const mic of p.mics) {
        if ((this.clipFrames.get(mic.ch) ?? 0) < c.framesToTrip) continue
        if ((this.clipCooldownUntil.get(mic.ch) ?? 0) > now) continue
        const key = `${mic.ch}.gain`
        push({ key, value: Math.max(0, fader(key) - c.reduceDb), reason: `clip guard ${mic.label}` })
        this.clipCooldownUntil.set(mic.ch, now + c.cooldownSec * 1000)
        this.clipFrames.set(mic.ch, 0)
      }
    }
    return out
  }

  /** Writes that apply a profile's DSP AutoMix setup (assign + weights). */
  setupActions(): Action[] {
    const p = this.profile
    const a: Action[] = [{ key: 'amix', value: p.dspAutomix ? 1 : 0, reason: 'profile: DSP AutoMix' }]
    for (const mic of p.mics) {
      a.push({ key: `${mic.ch}.amix`, value: p.dspAutomix ? 1 : 0, reason: `profile: assign ${mic.label}` })
      if (p.writeAutomixWeights && mic.automixWeight !== undefined)
        a.push({ key: `${mic.ch}.amixweight`, value: mic.automixWeight, reason: `profile: weight ${mic.label}` })
    }
    for (const bed of p.beds) a.push({ key: `${bed.ch}.mix`, value: bed.baseDb, reason: 'profile: bed level' })
    return a
  }

  status(now: number) {
    return {
      enabled: this.enabled,
      duckOn: this.duckOn,
      farEndOn: this.farEndOn,
      farEnd: { ch: this.profile.farEnd.ch, avgDb: this.farEnd.avgDb, talking: now - this.farEnd.lastActive < 1000 },
      profile: this.profile.name,
      voiceActive: now - this.lastVoiceAt < this.profile.duck.holdSec * 1000,
      masterAvgDb: this.masterAvg,
      mics: this.profile.mics.map((m) => ({
        ch: m.ch,
        label: m.label,
        speechSec: Math.round(this.mics.get(m.ch)?.speechSec ?? 0),
        avgDb: this.mics.get(m.ch)?.avgDb ?? null,
        handsOff: this.isHandsOff(m.ch, now),
      })),
      handsOff: [...this.handsOffUntil].filter(([, t]) => t > now).map(([ch]) => ch),
    }
  }
}
