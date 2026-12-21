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
  phantom: boolean | null
  bypass: Partial<Record<'eq' | 'comp' | 'gate' | 'ds', boolean>>
  aux: Array<{ value: number | null; mute: boolean }>
  fx: Array<number | null>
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
export const FX_TYPES = ['Reverb', 'Delay', 'Telephone', 'Voice']
export const PLAYER_STATES = ['closed', 'error', 'stopped', 'playing', 'looping', 'paused']
export const REC_STATES = ['ready', 'recording', 'paused', 'saving', 'saved', 'full']
export const PAD_MODES = ['sample', 'control', 'fx']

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
      phantom: kind === 'mic' ? opt(`${id}.phantom`) : null,
      bypass,
      aux: [0, 1, 2, 3].map((n) => ({ value: num(`${id}.aux.${n}.value`), mute: on(`${id}.aux.${n}.mute`) })),
      fx: [0, 1].map((n) => num(`${id}.fx.${n}.value`)),
    }
  })

  const bank = Math.max(0, Math.min(7, Math.round(num('bank') ?? 0)))
  const pads = [0, 1, 2, 3, 4, 5].map((i) => {
    const b = `B.${bank}.${i}.`
    const mode = num(`${b}mode`)
    return {
      idx: i,
      name: str(`${b}name`) ?? `Pad ${i + 1}`,
      active: on(`${b}active`),
      mode: mode === null ? null : PAD_MODES[mode] ?? String(mode),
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
    fx: {
      reverb: opt('fx.rev.enabled'),
      delay: opt('fx.del.enabled'),
      phone: opt('fx.phone.enabled'),
      voice: opt('fx.voice.enabled'),
      voiceMode: str('fx.voice.mode'),
      returns: [0, 1].filter((n) => has(`f.${n}.mix`)).map((n) => ({
        id: `f.${n}`,
        type: num(`f.${n}.fxtype`) === null ? null : FX_TYPES[num(`f.${n}.fxtype`)!] ?? null,
        bypass: opt(`f.${n}.bypass`),
      })),
    },
    controls: { censor: opt('censorBleep'), ducking: opt('autoDucking'), fade: opt('ctrl.fade.enable') },
    pads: { bank, banks: 8, pads },
    player: {
      state: ps === null ? null : PLAYER_STATES[ps] ?? String(ps),
      name: str('player.name'),
      pos: num('player.pos'),
      length: num('player.length'),
    },
    recorder: { state: rs === null ? null : REC_STATES[rs] ?? String(rs), time: num('recTime'), file: str('recFile') },
    snapshots: { current: str('snapshot'), list: dlz.snapshots },
  }
}
export type ConsoleState = ReturnType<typeof consoleState>
