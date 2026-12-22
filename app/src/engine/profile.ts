/** A show profile: everything the auto-mix loop needs to know, set ahead of time. No AI required. */
export type Profile = {
  name: string
  /** Mic channels (`i.0`..`i.3`) the loop balances, with role and DSP AutoMix weight. */
  mics: Array<{ ch: string; label: string; role: 'host' | 'guest'; automixWeight?: number }>
  /** Turn the mixer's own (DSP) AutoMix on and assign the listed mics. */
  dspAutomix: boolean
  /** The wire scale of i.N.amixweight is unconfirmed. Leave false until the probe snapshot shows it. */
  writeAutomixWeights?: boolean
  /** Strips treated as a music bed and ducked under voices (e.g. `p.0`). */
  beds: Array<{ ch: string; baseDb: number }>
  duck: { depthDb: number; attackDbPerSec: number; releaseDbPerSec: number; holdSec: number }
  /** Far-end (Zoom/Teams) leveling: ride one return channel's fader toward a steady speech level. */
  farEnd: {
    /** Channel the far end arrives on, e.g. `p.1` (USB return). Site-specific: check on the real mixer. */
    ch: string
    /** Speech level to aim for, pre-fader (gain tap), dBFS. */
    targetDb: number
    /** Fader position the ride is measured from, and how far it may move either way. */
    baseDb: number
    maxTrimDb: number
    stepDb: number
    intervalSec: number
  }
  /** Voice activity: post-gain level above this counts as speech. */
  vadThresholdDb: number
  voiceBalance: {
    enabled: boolean
    /** Long-term speech level to aim for, post-gain, dBFS. */
    targetDb: number
    maxTrimDb: number
    stepDb: number
    /** Minimum seconds between balance steps on one mic (keeps moves gentle). */
    intervalSec: number
    /** Seconds of speech before the loop trusts a mic's average. */
    minSpeechSec: number
    /** Fader position the trim is measured from, per mic (dB). */
    baseFaderDb: number
  }
  loudness: { enabled: boolean; targetDb: number; maxTrimDb: number; stepDb: number }
  clipGuard: { enabled: boolean; ceilingDb: number; framesToTrip: number; reduceDb: number; cooldownSec: number }
  /** After an operator moves a fader, leave that channel alone this long. */
  overrideBackoffSec: number
}

export const DEFAULT_PROFILE: Profile = {
  name: 'default',
  mics: [
    { ch: 'i.0', label: 'Host', role: 'host', automixWeight: 2 },
    { ch: 'i.1', label: 'Guest 1', role: 'guest', automixWeight: 1 },
    { ch: 'i.2', label: 'Guest 2', role: 'guest', automixWeight: 1 },
    { ch: 'i.3', label: 'Guest 3', role: 'guest', automixWeight: 1 },
  ],
  dspAutomix: true,
  beds: [{ ch: 'p.0', baseDb: -10 }],
  duck: { depthDb: 12, attackDbPerSec: 30, releaseDbPerSec: 4, holdSec: 1.5 },
  farEnd: { ch: 'p.1', targetDb: -22, baseDb: 0, maxTrimDb: 10, stepDb: 0.5, intervalSec: 0.5 },
  vadThresholdDb: -45,
  voiceBalance: { enabled: false, targetDb: -20, maxTrimDb: 6, stepDb: 0.5, intervalSec: 2, minSpeechSec: 5, baseFaderDb: 0 },
  loudness: { enabled: false, targetDb: -18, maxTrimDb: 6, stepDb: 0.5 },
  clipGuard: { enabled: true, ceilingDb: -1, framesToTrip: 3, reduceDb: 3, cooldownSec: 10 },
  overrideBackoffSec: 60,
}

export function mergeProfile(base: Profile, patch: Partial<Profile>): Profile {
  return {
    ...base,
    ...patch,
    duck: { ...base.duck, ...(patch.duck ?? {}) },
    farEnd: { ...base.farEnd, ...(patch.farEnd ?? {}) },
    voiceBalance: { ...base.voiceBalance, ...(patch.voiceBalance ?? {}) },
    loudness: { ...base.loudness, ...(patch.loudness ?? {}) },
    clipGuard: { ...base.clipGuard, ...(patch.clipGuard ?? {}) },
  }
}
