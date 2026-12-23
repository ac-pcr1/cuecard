/**
 * Mixer cues for run-of-show steps, one per line, e.g.
 *   pad 1 3            sample pad 3 in bank 1 (press and release)
 *   stop pads
 *   snapshot Lunch talk
 *   mute mic2 | unmute mic2        mic1-4, player1-3, samples, main, or a key like i.1
 *   fx reverb on | fx delay off    the two FX returns (this console has no phone or voice effect)
 *   send mic1 phones2 -10          a channel's headphone (phones 1-4) or reverb / delay send level, dB or "off"
 *   player play | pause | stop | next | prev
 *   rec start | pause | resume | stop
 *   cam preset 3 | cam home        camera preset / home position; "cam preset 3 speed 2" sets how fast it travels (0-5, camera's own preset speed)
 *   fade player1 -20 over 3s       move a fader to a level (dB, or "off") over a time; add "ease" for a smooth start and end
 *   set i.0.comp.thresh -18        any key the guard allows
 *   after 5s <any cue above>      hold the cue back until 5 seconds into the step (0.1 s to 1 hour)
 * Everything still goes through the write guard.
 */
import { checkWrite } from '../dlz/guard.js'

type CueBase =
  | { kind: 'pad'; bank: number; idx: number }
  | { kind: 'stoppads' }
  | { kind: 'snapshot'; name: string }
  | { kind: 'set'; key: string; value: number | string }
  | { kind: 'cmd'; cmd: string }
  | { kind: 'fade'; key: string; to: number; ms: number; curve: 'linear' | 'ease' }
  | { kind: 'cam'; action: 'preset'; n: number; cam?: string; speed?: number }
  | { kind: 'cam'; action: 'home'; cam?: string }
/** A cue, optionally held back by a delay: "after 5s mute mic2" (afterMs = 5000). */
export type Cue = CueBase & { afterMs?: number }

const CH: Record<string, string> = {
  mic1: 'i.0', mic2: 'i.1', mic3: 'i.2', mic4: 'i.3', player1: 'p.0', player2: 'p.1', player3: 'p.2', samples: 's', main: 'm',
}
// the DLZ Creator's two FX returns: f.0 is the delay and f.1 the reverb (f.N.bypass: 1 = effect off). It has no telephone or voice effect.
const FX: Record<string, string> = { reverb: 'f.1', delay: 'f.0' }
const PLAYER: Record<string, string> = { play: 'MEDIA_PLAY', pause: 'MEDIA_PAUSE', stop: 'MEDIA_STOP', next: 'MEDIA_NEXT', prev: 'MEDIA_PREV' }
const REC: Record<string, string> = { start: 'REC_START', pause: 'REC_PAUSE', resume: 'REC_CONT', continue: 'REC_CONT', stop: 'REC_STOP' }

export function parseCue(line: string): Cue | string {
  const m = /^\s*after\s+(\d+(?:\.\d+)?)\s*(s|ms)?\s+(.+)$/i.exec(line)
  if (!m) return parseCueNow(line)
  const afterMs = Math.round(Number(m[1]) * (m[2]?.toLowerCase() === 'ms' ? 1 : 1000))
  if (!(afterMs >= 100 && afterMs <= 3_600_000)) return 'after needs a delay from 0.1 s to 1 hour, e.g. "after 5s mute mic2"'
  if (/^\s*after\s/i.test(m[3] ?? '')) return 'only one "after" per cue'
  const c = parseCueNow(m[3] ?? '')
  return typeof c === 'string' ? c : { ...c, afterMs }
}

function parseCueNow(line: string): Cue | string {
  const t = line.trim().replace(/\s+/g, ' ')
  const [w0 = '', w1 = '', w2 = ''] = t.toLowerCase().split(' ')
  const ch = (w: string) => CH[w] ?? (/^(i\.[0-3]|p\.[0-2]|v\.[0-1]|a\.[0-3]|f\.[0-1]|s|m)$/.test(w) ? w : null)
  switch (w0) {
    case 'pad': {
      const bank = Number(w1), idx = Number(w2)
      if (!(Number.isInteger(bank) && bank >= 1 && bank <= 8 && Number.isInteger(idx) && idx >= 1 && idx <= 6)) return 'pad needs a bank 1-8 and a pad 1-6, e.g. "pad 1 3"'
      return { kind: 'pad', bank: bank - 1, idx: idx - 1 }
    }
    case 'stop': return w1 === 'pads' ? { kind: 'stoppads' } : 'did you mean "stop pads"?'
    case 'snapshot': {
      const name = t.slice('snapshot '.length).trim()
      return name && name.length <= 64 ? { kind: 'snapshot', name } : 'snapshot needs a name'
    }
    case 'mute': case 'unmute': {
      const c = ch(w1)
      return c ? { kind: 'set', key: `${c}.mute`, value: w0 === 'mute' ? 1 : 0 } : `unknown channel "${w1}" (mic1-4, player1-3, samples, main)`
    }
    case 'fade': {
      const c = ch(w1)
      if (!c) return `unknown channel "${w1}" (mic1-4, player1-3, samples, main)`
      const m = /^fade \S+ (-?\d+(?:\.\d+)?|off) over (\d+(?:\.\d+)?)(s|ms)?( linear| ease)?$/.exec(t.toLowerCase())
      if (!m) return 'fade needs a level and a time, e.g. "fade player1 -20 over 3s" or "fade mic1 off over 2s ease"'
      const to = m[1] === 'off' ? -96 : Number(m[1])
      const ms = Math.round(Number(m[2]) * (m[3] === 'ms' ? 1 : 1000))
      if (!(to >= -96 && to <= 6)) return 'fade level must be from -96 to 6 dB, or "off"'
      if (!(ms >= 100 && ms <= 600_000)) return 'fade time must be from 0.1 s to 10 minutes'
      return { kind: 'fade', key: `${c}.mix`, to, ms, curve: m[4]?.trim() === 'ease' ? 'ease' : 'linear' }
    }
    case 'fx': {
      if (['phone', 'telephone', 'voice'].includes(w1)) return `fx ${w1}: this mixer has no ${w1} effect (only reverb and delay)`
      if (!FX[w1] || !['on', 'off'].includes(w2)) return 'fx needs reverb or delay, then on or off'
      return { kind: 'set', key: `${FX[w1]}.bypass`, value: w2 === 'on' ? 0 : 1 }
    }
    case 'send': {
      // send mic1 phones2 -10 | send player1 reverb off : a channel's headphone (aux) send or FX send level
      const m = /^send (\S+) (phones? ?[1-4]|aux ?[1-4]|reverb|delay) (-?\d+(?:\.\d+)?|off)$/.exec(t.toLowerCase())
      if (!m) return 'send needs a channel, a destination and a level, e.g. "send mic1 phones2 -10" or "send player1 reverb off"'
      const c = ch(m[1])
      if (!c || c === 'm' || !/^(i|p|v|s)(\.|$)/.test(c)) return `unknown channel "${m[1]}" for a send (mic1-4, player1-3, samples)`
      const dest = m[2]
      if (/^(reverb|delay)$/.test(dest) && c === 's') return 'the samples channel has no FX send'
      const key = dest === 'reverb' ? `${c}.fx.1.value` : dest === 'delay' ? `${c}.fx.0.value` : `${c}.aux.${Number(dest.slice(-1)) - 1}.value`
      const to = m[3] === 'off' ? -200 : Number(m[3])
      if (!(to === -200 || (to >= -96 && to <= 6))) return 'send level must be from -96 to 6 dB, or "off"'
      return { kind: 'set', key, value: to }
    }
    case 'player': return PLAYER[w1] ? { kind: 'cmd', cmd: PLAYER[w1] } : 'player needs play, pause, stop, next or prev'
    case 'cam': {
      // "cam preset 3", "cam home", or with a camera name first: "cam stage preset 3", "cam stage home"
      const words = t.split(' ').slice(1)
      let cam: string | undefined
      if (words[0] && words[0] !== 'home' && words[0] !== 'preset') cam = words.shift()
      const [a, b] = words
      const tag = cam ? { cam } : {}
      if (a === 'home') return { kind: 'cam', action: 'home', ...tag }
      if (a === 'preset') {
        const n = Number(b)
        if (!(Number.isInteger(n) && n >= 1 && n <= 255 && /^\d+$/.test(b ?? ''))) return 'cam preset needs a preset number (1-255)'
        const rest = words.slice(2)
        if (rest.length === 0) return { kind: 'cam', action: 'preset', n, ...tag }
        if (rest[0] === 'speed' && rest.length === 2 && /^[0-5]$/.test(rest[1] ?? '')) return { kind: 'cam', action: 'preset', n, speed: Number(rest[1]), ...tag }
        return 'after "cam preset N" only "speed 0-5" can follow (e.g. cam preset 3 speed 2)'
      }
      return 'cam needs "preset N" or "home" (name the camera first if you have several: cam stage preset 2)'
    }
    case 'rec': return REC[w1] ? { kind: 'cmd', cmd: REC[w1] } : 'rec needs start, pause, resume or stop'
    case 'set': {
      const key = t.split(' ')[1] ?? ''
      const raw = t.split(' ').slice(2).join(' ')
      if (!key || raw === '') return 'set needs a key and a value'
      const value = /^-?\d+(\.\d+)?$/.test(raw) ? Number(raw) : raw
      const g = checkWrite(key, value) // refuse at edit time what the guard would refuse at show time
      return g.ok ? { kind: 'set', key, value } : `set ${key}: ${g.reason}`
    }
    default: return `unknown cue "${w0}"`
  }
}

export function describeCue(c: Cue): string {
  return (c.afterMs ? `After ${c.afterMs / 1000}s: ` : '') + describeCueNow(c)
}
function describeCueNow(c: Cue): string {
  switch (c.kind) {
    case 'pad': return `Pad ${c.idx + 1} (bank ${c.bank + 1})`
    case 'stoppads': return 'Stop pads'
    case 'snapshot': return `Snapshot ${c.name}`
    case 'set': return `${c.key} = ${c.value}`
    case 'cmd': return c.cmd
    case 'fade': return `Fade ${c.key.replace('.mix', '')} to ${c.to <= -96 ? 'off' : c.to + ' dB'} over ${c.ms / 1000}s`
    case 'cam': return (c.cam ? `Camera ${c.cam} ` : 'Camera ') + (c.action === 'home' ? 'home' : `preset ${c.n}${c.speed !== undefined ? ` at speed ${c.speed}` : ''}`)
  }
}

export interface CueTarget {
  set(key: string, value: number | string): { ok: boolean; reason?: string }
  command(cmd: string, args?: Record<string, unknown>): { ok: boolean; reason?: string }
  /** Optional: timed fades. Without it a fade cue sets the end level at once. */
  fade?(key: string, to: number, ms: number, curve: 'linear' | 'ease'): { ok: boolean; reason?: string }
}

/**
 * Fire one sample pad: select its bank, press, release. Used by the pad cue and POST /api/pad/:bank/:idx.
 * `bank` is 0-7 and `idx` 0-5 (the pad cue's 1-based numbers are converted before this). The press goes out as the
 * guarded PADPRSD command; the press/release pair is the one the Companion module uses (the console's web UI has no pad press).
 */
export async function triggerPad(bank: number, idx: number, t: CueTarget, wait = (ms: number) => new Promise((r) => setTimeout(r, ms))) {
  if (!Number.isInteger(bank) || bank < 0 || bank > 7) return { ok: false, reason: 'bank must be 0 to 7' }
  if (!Number.isInteger(idx) || idx < 0 || idx > 5) return { ok: false, reason: 'pad must be 0 to 5' }
  const b = t.set('bank', bank)
  if (!b.ok) return b
  await wait(150) // let the bank change land before the press
  const r = t.command('PADPRSD', { idx, val: 1 })
  if (!r.ok) return r
  await wait(150)
  return t.command('PADPRSD', { idx, val: 0 })
}

export async function runCue(c: Cue, t: CueTarget, wait = (ms: number) => new Promise((r) => setTimeout(r, ms))) {
  switch (c.kind) {
    case 'pad': return triggerPad(c.bank, c.idx, t, wait)
    case 'stoppads': return t.command('STOP_ACTIVE_PADS')
    case 'snapshot': return t.command('SNAP_LOAD', { name: c.name })
    case 'set': return t.set(c.key, c.value)
    case 'cmd': return t.command(c.cmd)
    case 'fade': return t.fade ? t.fade(c.key, c.to, c.ms, c.curve) : t.set(c.key, c.to)
    case 'cam': return { ok: false, reason: 'camera cues run through the room, not the mixer' }
  }
}
