/**
 * DLZ meter (VU) decoding.
 *
 * What the reverse-engineering notes say (Oulsen/DLZ-Creator-Modded, build 1731):
 *  - The DSP sends a `VU` command through the hub. Per strip type it carries
 *    `<type>.pre` (before preamp gain), `<type>.gain` (after gain, before fader)
 *    and `<type>.post` (after fader; master `m.post` is BEFORE the master fader).
 *  - Each value is base64, one byte per channel (stereo strips: two bytes, L/R).
 *  - level = byte / 254 on an 80 dB scale, 1.0 = 0 dBFS  =>  dBFS = (v - 1) * 80.
 * NOT yet confirmed for a LAN client: the outer envelope. The decoder accepts
 * `{cmd:'VU', args:{...}}`, `{cmd:'VU', data:{...}}` or the bare map.
 */

/** pre/gain/post are signal levels. dynin/dynout are the level into and out of the compressor+gate block; comp, gate and ds are those
 *  processors' gain (254 = no change, lower = gain reduction), same byte scale, so the dB is zero or negative. */
export type Tap = 'pre' | 'gain' | 'post' | 'dynin' | 'dynout' | 'comp' | 'gate' | 'ds'

/** Channel count and stereo-ness per strip type (full-size DLZ Creator). */
export const STRIP_LAYOUT: Record<string, { count: number; stereo: boolean }> = {
  i: { count: 4, stereo: false }, // mic inputs 1-4
  p: { count: 3, stereo: true }, // players 5/6, 7/8, 9/10
  s: { count: 1, stereo: true }, // samples bus 11/12
  m: { count: 1, stereo: true }, // master
  a: { count: 4, stereo: true }, // headphone mixes
  f: { count: 2, stereo: true }, // FX returns
  v: { count: 0, stereo: true }, // virtual strips (XS only)
}

/** Strip names a real console uses in VU frames (seen on a DLZ Creator, build 1240) -> the one-letter types used here. */
const STRIP_ALIAS: Record<string, string> = { in: 'i', pl: 'p', smp: 's' }

export const FLOOR_DB = -80

export function byteToDb(b: number): number {
  const v = Math.max(0, Math.min(b, 255)) / 254
  if (v <= 0) return FLOOR_DB
  return Math.max(FLOOR_DB, (v - 1) * 80)
}

/** Channel id as used in state keys: `i.0`, `p.2`, `m`, `s`. */
export function channelId(type: string, index: number): string {
  return type === 'm' || type === 's' ? type : `${type}.${index}`
}

export type MeterFrame = {
  at: number
  /** channelId -> tap -> dBFS (stereo strips: louder side). */
  levels: Record<string, Partial<Record<Tap, number>>>
}

export function isVuMessage(msg: unknown): boolean {
  return !!msg && typeof msg === 'object' && (msg as any).cmd === 'VU'
}

export function decodeVu(msg: any, at = Date.now(), layout = STRIP_LAYOUT): MeterFrame | null {
  if (!msg || typeof msg !== 'object') return null
  // A real DLZ sends `args: {}` with the levels in `data`, so take the first envelope that has any keys.
  const filled = (o: unknown): o is object => !!o && typeof o === 'object' && Object.keys(o).length > 0
  const body = msg.cmd === 'VU' ? [msg.args, msg.data].find(filled) ?? msg : msg
  if (!body || typeof body !== 'object') return null
  const levels: MeterFrame['levels'] = {}
  let found = false
  for (const [key, raw] of Object.entries(body)) {
    const m = /^([a-z]+)\.(pre|gain|post|dynin|dynout|comp|gate|ds)$/.exec(key)
    if (!m || typeof raw !== 'string') continue
    const [, name, tap] = m
    const type = STRIP_ALIAS[name] ?? name
    let bytes: Buffer
    try {
      bytes = Buffer.from(raw, 'base64')
    } catch {
      continue
    }
    const shape = layout[type] ?? { count: bytes.length, stereo: false }
    const per = shape.stereo ? 2 : 1
    const n = Math.floor(bytes.length / per)
    for (let i = 0; i < n; i++) {
      let db = FLOOR_DB
      for (let k = 0; k < per; k++) db = Math.max(db, byteToDb(bytes[i * per + k]))
      const id = channelId(type, i)
      ;(levels[id] ??= {})[tap as Tap] = db
      found = true
    }
  }
  return found ? { at, levels } : null
}
