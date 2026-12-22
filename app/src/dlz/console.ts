/**
 * Advanced console view of the mixer state: strips, sends, FX, sample pads, player, recorder,
 * snapshots. Read-only: it only reads the synced state map. Writes go through the guard.
 */
import type { Scalar } from './connection.js'
import { ALL_FEATURES, type Mixer } from '../mixer/mixer.js'

export type Strip = {
  id: string
  label: string
  kind: 'mic' | 'player' | 'virtual' | 'samples' | 'master' | 'aux' | 'fx'
  mix: number | null
  mute: boolean
  solo: boolean | null
  pan: number | null
  gain: number | null
  /** players only: input trim in dB and the mix-minus switch (null when the console does not report them) */
  trim: number | null
  /** mics only: the console is listening and setting the preamp gain (autogain = 1) */
  autoGain: boolean | null
  /** the name set on the mixer for this strip ('' = none); null when the console does not report one */
  name: string | null
  /** mics only: takes part in the mixer's own AutoMix */
  autoMix: boolean | null
  mixMinus: boolean | null
  phantom: boolean | null
  bypass: Partial<Record<'eq' | 'comp' | 'gate' | 'ds', boolean>>
  aux: Array<{ value: number | null; mute: boolean }>
  fx: Array<number | null>
  /** mic, player, sample and Main strips: every EQ / compressor / gate parameter (and the de-esser, mics only) the console reports, by its key suffix (e.g. 'comp.thresh') */
  dsp: Record<string, number | string> | null
}

const STRIPS: Array<[string, string, Strip['kind']]> = [
  ['i.0', 'Mic 1', 'mic'], ['i.1', 'Mic 2', 'mic'], ['i.2', 'Mic 3', 'mic'], ['i.3', 'Mic 4', 'mic'],
  ['p.0', 'Player 1', 'player'], ['p.1', 'Player 2', 'player'], ['p.2', 'Player 3', 'player'],
  ['v.0', 'Virtual 1', 'virtual'], ['v.1', 'Virtual 2', 'virtual'],
  ['s', 'Samples', 'samples'],
  ['a.0', 'Phones 1', 'aux'], ['a.1', 'Phones 2', 'aux'], ['a.2', 'Phones 3', 'aux'], ['a.3', 'Phones 4', 'aux'],
  ['f.0', 'FX 1', 'fx'], ['f.1', 'FX 2', 'fx'],
  ['m', 'Main', 'master'],
]
const DSP_KEY = /^(eq\.(bypass|prname|b[1-3]\.(bypass|type|freq|gain|q)|hp\.(bypass|freq))|comp\.(bypass|prname|thresh|ratio|gain|attack|release|knee)|gate\.(bypass|prname|thresh|depth|attack|hold|release|knee)|ds\.(bypass|prname|thresh|freq|q|range))$/
export const FX_TYPES = ['Reverb', 'Delay'] // this firmware has no telephone or voice effect
export const PLAYER_STATES = ['closed', 'error', 'stopped', 'playing', 'looping', 'paused']
export const REC_STATES = ['ready', 'recording', 'paused', 'saving', 'saved', 'full']
export const PAD_TYPES = ['stop', 'pause', 'retrigger', 'loop', 'bleep']

/** One storage slot (USB or SD) as the console reports it. Capacity and free space are text such as "14.9 GB"; "-" means nothing is inserted. */
export interface Storage { present: boolean; capacity: string | null; available: string | null; minutesLeft: number | null }

/**
 * Read-only facts about the console itself: firmware, IP, USB and SD storage, recorder hardware. All read from the synced state
 * (version, ip, usb*, sd*, hw_rec, streaming, lock); nothing here is ever written. A key the console does not report is null.
 */
export function deviceStatus(dlz: Mixer) {
  const st = dlz.state
  const text = (k: string): string | null => {
    const v = st.get(k)
    if (v === undefined || v === null) return null
    const s = String(v).trim().slice(0, 80)
    return s === '' ? null : s
  }
  const flag = (k: string): boolean | null => (st.has(k) ? !!Number(st.get(k)) : null)
  const storage = (p: 'usb' | 'sd'): Storage | null => {
    if (!st.has(p)) return null
    const cap = text(`${p}Capacity`), avail = text(`${p}Available`), left = Number(st.get(`${p}TimeLeft`))
    return {
      present: !!Number(st.get(p)),
      capacity: cap === '-' ? null : cap,
      available: avail === '-' ? null : avail,
      minutesLeft: Number.isFinite(left) && st.has(`${p}TimeLeft`) && cap !== '-' ? left : null,
    }
  }
  return {
    version: text('version'),
    ip: text('ip'),
    usb: storage('usb'),
    sd: storage('sd'),
    recording: flag('hw_rec'),
    streaming: flag('streaming'),
    locked: text('lock') ? true : st.has('lock') ? false : null,
  }
}

/** One short line for the Devices page: "Firmware 01.04.2023 (build 1240) · USB none · SD 14.9 GB free". */
export function deviceLine(dlz: Mixer): string {
  const d = deviceStatus(dlz)
  const s = (name: string, x: Storage | null) => (x === null ? '' : ` · ${name} ${x.present ? (x.available ? `${x.available} free` : 'inserted') : 'none'}`)
  return (d.version ? `Firmware ${d.version}` : 'Firmware not reported') + s('USB', d.usb) + s('SD', d.sd)
}

export function consoleState(dlz: Mixer) {
  const st = dlz.state
  const has = (k: string) => st.has(k)
  const num = (k: string): number | null => {
    const v = st.get(k)
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
    return Number.isFinite(n) ? n : null
  }
  const on = (k: string) => !!num(k)
  const opt = (k: string) => (has(k) ? on(k) : null)
  const str = (k: string): string | null => {
    const v: Scalar | undefined = st.get(k)
    return v === undefined ? null : String(v).slice(0, 120)
  }

  const dspOf = (id: string, mic: boolean) => {
    const out: Record<string, number | string> = {}
    for (const k of st.keys()) {
      const m = k.startsWith(id + '.') ? DSP_KEY.exec(k.slice(id.length + 1)) : null
      if (!m || (!mic && m[1].startsWith('ds.'))) continue // the de-esser is a mic-strip tool
      const v = st.get(k)
      if (typeof v === 'number' || typeof v === 'string') out[k.slice(id.length + 1)] = v
    }
    return Object.keys(out).length ? out : null
  }

  const strips: Strip[] = STRIPS.filter(([id]) => has(`${id}.mix`)).map(([id, label, kind]) => {
    const bypass: Strip['bypass'] = {}
    for (const p of ['eq', 'comp', 'gate', 'ds'] as const) if (has(`${id}.${p}.bypass`)) bypass[p] = on(`${id}.${p}.bypass`)
    return {
      id, label, kind,
      mix: num(`${id}.mix`),
      mute: on(`${id}.mute`),
      solo: opt(`${id}.solo`),
      pan: num(`${id}.pan`),
      gain: kind === 'mic' ? num(`${id}.gain`) : null,
      trim: kind === 'player' ? num(`${id}.trim`) : null,
      autoGain: kind === 'mic' ? opt(`${id}.autogain`) : null,
      name: has(`${id}.name`) ? str(`${id}.name`) ?? '' : null,
      autoMix: kind === 'mic' ? opt(`${id}.amix`) : null,
      mixMinus: kind === 'player' ? opt(`${id}.mixminus`) : null,
      phantom: kind === 'mic' ? opt(`${id}.phantom`) : null,
      bypass,
      // no aux mute key exists: a send at -200 (the console's "off") is a muted send
      aux: [0, 1, 2, 3].map((n) => { const v = num(`${id}.aux.${n}.value`); return { value: v, mute: v !== null && v <= -150 } }),
      fx: [0, 1].map((n) => num(`${id}.fx.${n}.value`)),
      dsp: kind === 'mic' || kind === 'player' || kind === 'virtual' || kind === 'samples' || kind === 'master' ? dspOf(id, kind === 'mic') : null,
    }
  })

  const bank = Math.max(0, Math.min(7, Math.round(num('bank') ?? 0)))
  const pads = [0, 1, 2, 3, 4, 5].map((i) => {
    const b = `B.${bank}.${i}.`
    const state = num(`${b}state`) // same numbers as player.state: 2 stopped, 3 playing, 4 looping, 5 paused
    const type = str(`${b}type`) // stop, pause, retrigger, loop or bleep
    return {
      idx: i,
      name: str(`${b}name`) ?? `Pad ${i + 1}`,
      active: state === 3 || state === 4,
      mode: type && PAD_TYPES.includes(type) ? type : null,
      fadeIn: num(`${b}fadeIn`),
      fadeOut: num(`${b}fadeOut`),
      color: /^#?[0-9a-f]{6}$/i.test(str(`${b}colorhex`) ?? '') ? '#' + str(`${b}colorhex`)!.replace('#', '') : null,
    }
  })

  const ps = num('player.state')
  const rs = num('recState')
  return {
    status: dlz.status,
    dryRun: dlz.dryRun,
    model: dlz.model,
    features: dlz.features ?? ALL_FEATURES,
    strips,
    autoMix: opt('amix'),
    fx: {
      returns: [0, 1].filter((n) => has(`f.${n}.mix`)).map((n) => ({
        id: `f.${n}`,
        type: num(`f.${n}.fxtype`) === null ? null : FX_TYPES[num(`f.${n}.fxtype`)!] ?? null,
        bypass: opt(`f.${n}.bypass`),
        // f.0 is the delay (time, feedback, low-pass), f.1 the reverb (pre-delay, decay as `time`, low-pass); null = not reported
        params: Object.fromEntries((n === 0 ? ['time', 'feedback', 'lpf'] : ['predelay', 'time', 'lpf']).map((p) => [p, num(`f.${n}.${p}`)])),
      })),
    },
    // read-only: the console's only ducking option is the recorder's, and it is not writable from here
    controls: { recorderDucking: opt('settings.rec.autoDucking') },
    pads: { bank, banks: 8, pads },
    player: {
      state: ps === null ? null : PLAYER_STATES[ps] ?? String(ps),
      name: str('player.name'),
      pos: num('player.pos'),
      length: num('player.length'),
    },
    // canSave: the console records to an SD card or USB drive only. false = neither is inserted, so a recording has nowhere to go; null = not reported
    recorder: { state: rs === null ? null : REC_STATES[rs] ?? String(rs), time: num('recTime'), file: str('recFile'), canSave: recorderCanSave(dlz) },
    snapshots: { current: str('snapshot'), list: dlz.snapshots },
  }
}
function recorderCanSave(dlz: Mixer): boolean | null {
  const d = deviceStatus(dlz)
  if (!d.sd && !d.usb) return null
  return !!(d.sd?.present || d.usb?.present)
}
export type ConsoleState = ReturnType<typeof consoleState>
