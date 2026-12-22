/**
 * Write guard: the only path from the app to the mixer.
 * - allow-list of key patterns and commands (no settings.*, no formatting, no firmware, no reset,
 *   no delete, no Bluetooth pairing, no lock)
 * - clamps per parameter, argument checks per command
 * - per-key rate limit with coalescing (latest value wins)
 *
 * Every entry says where it comes from, so the Monday probe knows what to check:
 *   module  = read in bitfocus/companion-module-mackie-dlzcreator v1.2 source (its author reports
 *             reads on build 1731; writes are "server readback", not proven hardware behaviour)
 *   notes   = Oulsen/DLZ-Creator-Modded reverse-engineering notes
 *   guess   = our own inference, not seen anywhere
 * Nothing here has been confirmed on AC's mixer yet.
 */

export type Value = number | string
export type Source = 'module' | 'notes' | 'guess' | 'web-ui'

export type KeyRule = {
  re: RegExp
  what: string
  source: Source
  clamp?: (v: number) => number
  /** String-valued key: only these values. */
  str?: readonly string[]
  /** String-valued key: any value matching this (a label, not a setting). */
  strRe?: RegExp
}

const bool = (v: number) => (v ? 1 : 0)
/** A send level: -96..+6 dB, or exactly -200 for the console's own "off". */
const sendLevel = (v: number) => (v === -200 ? -200 : Math.min(6, Math.max(-96, v)))
const range = (lo: number, hi: number) => (v: number) => Math.min(hi, Math.max(lo, v))
const STRIP = String.raw`(i\.[0-3]|p\.[0-2]|v\.[0-1]|a\.[0-3]|f\.[0-1]|s|m)`
const SRC = String.raw`(i\.[0-3]|p\.[0-2]|v\.[0-1]|s)` // channels that feed aux/FX sends
const CH = String.raw`(i\.[0-3]|p\.[0-2]|v\.[0-1])`
const k = (s: string) => new RegExp(`^${s}$`)

export const KEY_RULES: KeyRule[] = [
  // --- basic (auto-mix loop uses these) ---
  // -200 is the console's own "off" (what a pulled-down fader reports), so it is allowed as an explicit value;
  // anything else is clamped to -96..+6, so a stray huge negative number is never read as off.
  { re: k(`${STRIP}\\.mix`), what: 'fader, dB (-96 to +6, or exactly -200 for off)', source: 'module', clamp: (v) => (v === -200 ? -200 : range(-96, 6)(v)) },
  { re: k(`${STRIP}\\.mute`), what: 'mute', source: 'module', clamp: bool },
  { re: /^i\.[0-3]\.gain$/, what: 'preamp gain, 0-80 dB', source: 'module', clamp: (v) => Math.round(range(0, 80)(v)) },
  { re: /^amix$/, what: 'AutoMix on/off', source: 'module', clamp: bool },
  { re: /^i\.[0-3]\.amix$/, what: 'mic assigned to AutoMix', source: 'module', clamp: bool },
  { re: /^i\.[0-3]\.amixweight$/, what: 'AutoMix weight (range unknown)', source: 'guess' },
  { re: /^i\.[0-3]\.autogain$/, what: 'start auto gain', source: 'module', clamp: () => 1 },
  // --- advanced console ---
  { re: k(`${SRC}\\.solo`), what: 'solo (master solo is refused by the mixer)', source: 'module', clamp: bool },
  { re: k(`${CH}\\.pan`), what: 'pan, 0 left .. 0.5 centre .. 1 right', source: 'module', clamp: range(0, 1) },
  { re: /^i\.[0-3]\.phantom$/, what: '48 V phantom power', source: 'module', clamp: bool },
  { re: k(String.raw`(i\.[0-3]|p\.[0-2]|v\.[0-1]|s|m)\.(eq|comp|gate)\.bypass`), what: 'EQ / compressor / gate bypass', source: 'module', clamp: bool },
  { re: /^i\.[0-3]\.ds\.bypass$/, what: 'de-esser bypass', source: 'module', clamp: bool },
  // presenter profiles: compressor and gate settings (ranges from the Companion module's controls)
  { re: /^(i\.[0-3]|p\.[0-2]|s|m)\.comp\.thresh$/, what: 'compressor threshold, -60 to 0 dB', source: 'module', clamp: range(-60, 0) },
  { re: /^(i\.[0-3]|p\.[0-2]|s|m)\.comp\.ratio$/, what: 'compressor ratio, 1 to 20', source: 'module', clamp: range(1, 20) },
  { re: /^(i\.[0-3]|p\.[0-2]|s|m)\.comp\.gain$/, what: 'compressor make-up gain, 0 to 24 dB', source: 'module', clamp: range(0, 24) },
  { re: /^(i\.[0-3]|p\.[0-2]|s|m)\.gate\.thresh$/, what: 'gate threshold, -60 to 0 dB', source: 'module', clamp: range(-60, 0) },
  // Strip EQ, compressor, gate and de-esser, mics, players, samples and Main (de-esser: mics only). The key names are from the console's web UI and a real
  // snapshot; the RANGES below are not published anywhere, so each is a deliberately conservative band around what the
  // console itself reports (an out-of-band value is clamped, never refused) and is marked 'guess'.
  { re: /^(i\.[0-3]|p\.[0-2]|s|m)\.eq\.b[1-3]\.bypass$/, what: 'EQ band bypass', source: 'web-ui', clamp: bool },
  { re: /^(i\.[0-3]|p\.[0-2]|s|m)\.eq\.hp\.bypass$/, what: 'high-pass filter bypass', source: 'web-ui', clamp: bool },
  { re: /^(i\.[0-3]|p\.[0-2]|s|m)\.eq\.b[1-3]\.freq$/, what: 'EQ band frequency, 20 to 20000 Hz', source: 'guess', clamp: range(20, 20000) },
  { re: /^(i\.[0-3]|p\.[0-2]|s|m)\.eq\.b[1-3]\.gain$/, what: 'EQ band gain, -18 to +18 dB', source: 'guess', clamp: range(-18, 18) },
  { re: /^(i\.[0-3]|p\.[0-2]|s|m)\.eq\.b[1-3]\.q$/, what: 'EQ band Q, 0.1 to 16', source: 'guess', clamp: range(0.1, 16) },
  { re: /^(i\.[0-3]|p\.[0-2]|s|m)\.eq\.hp\.freq$/, what: 'high-pass frequency, 20 to 400 Hz', source: 'guess', clamp: range(20, 400) },
  { re: /^(i\.[0-3]|p\.[0-2]|s|m)\.comp\.attack$/, what: 'compressor attack, 0.1 to 300 ms', source: 'guess', clamp: range(0.1, 300) },
  { re: /^(i\.[0-3]|p\.[0-2]|s|m)\.comp\.release$/, what: 'compressor release, 10 to 2000 ms', source: 'guess', clamp: range(10, 2000) },
  { re: /^(i\.[0-3]|p\.[0-2]|s|m)\.(comp|gate)\.knee$/, what: 'knee, 0 (hard) to 1 (soft)', source: 'guess', clamp: range(0, 1) },
  { re: /^(i\.[0-3]|p\.[0-2]|s|m)\.gate\.depth$/, what: 'gate depth (attenuation), -80 to 0 dB', source: 'guess', clamp: range(-80, 0) },
  { re: /^(i\.[0-3]|p\.[0-2]|s|m)\.gate\.attack$/, what: 'gate attack, 0.1 to 300 ms', source: 'guess', clamp: range(0.1, 300) },
  { re: /^(i\.[0-3]|p\.[0-2]|s|m)\.gate\.hold$/, what: 'gate hold, 0 to 2000 ms', source: 'guess', clamp: range(0, 2000) },
  { re: /^(i\.[0-3]|p\.[0-2]|s|m)\.gate\.release$/, what: 'gate release, 5 to 4000 ms', source: 'guess', clamp: range(5, 4000) },
  { re: /^i\.[0-3]\.ds\.thresh$/, what: 'de-esser threshold, -60 to 0 dB', source: 'guess', clamp: range(-60, 0) },
  { re: /^i\.[0-3]\.ds\.freq$/, what: 'de-esser frequency, 1000 to 16000 Hz', source: 'guess', clamp: range(1000, 16000) },
  { re: /^i\.[0-3]\.ds\.q$/, what: 'de-esser Q, 0.3 to 10', source: 'guess', clamp: range(0.3, 10) },
  { re: /^i\.[0-3]\.ds\.range$/, what: 'de-esser reduction range, -24 to 0 dB', source: 'guess', clamp: range(-24, 0) },
  // Names below were checked against the console's own web UI (firmware 01.04.2023, build 1240; docs/dlz-web-ui-notes.md).
  // There is no aux mute key: a send is muted by writing -200 (off) to its value. Sends take -200 as an explicit "off".
  { re: k(`${SRC}\\.aux\\.[0-3]\\.value`), what: 'aux (headphone) send, dB (-96 to +6, or exactly -200 for off)', source: 'web-ui', clamp: sendLevel },
  { re: k(`${SRC}\\.aux\\.[0-3]\\.value2`), what: 'aux send pan, 0 left .. 0.5 centre .. 1 right', source: 'web-ui', clamp: range(0, 1) },
  { re: k(`${CH}\\.fx\\.[0-1]\\.value`), what: 'FX send, dB (-96 to +6, or exactly -200 for off). fx.0 is the delay return, fx.1 the reverb', source: 'web-ui', clamp: sendLevel },
  // FX returns: f.0 is the delay and f.1 the reverb on this firmware (f.N.fxtype says which). 1 = bypassed (effect off).
  { re: /^p\.[0-2]\.trim$/, what: 'player input trim, -20 to +40 dB', source: 'web-ui', clamp: range(-20, 40) },
  { re: /^p\.[0-2]\.mixminus$/, what: 'player mix-minus (keeps the return off the far-end feed)', source: 'web-ui', clamp: bool },
  { re: /^f\.[0-1]\.bypass$/, what: 'FX return bypass (1 = effect off)', source: 'web-ui', clamp: bool },
  // FX knobs: key names from the console's web UI; the ranges are not published, so each is a conservative band (clamped, never refused)
  { re: /^f\.0\.time$/, what: 'delay time, 10 to 2000 ms', source: 'guess', clamp: range(10, 2000) },
  { re: /^f\.0\.feedback$/, what: 'delay feedback, 0 to 95 %', source: 'guess', clamp: range(0, 95) },
  { re: /^f\.1\.predelay$/, what: 'reverb pre-delay, 0 to 250 ms', source: 'guess', clamp: range(0, 250) },
  { re: /^f\.1\.time$/, what: 'reverb decay, 100 to 10000 ms', source: 'guess', clamp: range(100, 10000) },
  { re: /^f\.[0-1]\.lpf$/, what: 'FX low-pass, 200 to 20000 Hz', source: 'guess', clamp: range(200, 20000) },
  // There is no console-wide ducking, fade, censor-bleep or voice/phone FX key on this firmware. The only "auto ducking" key
  // is the recorder's option (settings.rec.autoDucking); settings.* stays read-only here (see READ_KEYS).
  // the preset name label the console shows on a strip's EQ / compressor / gate / de-esser page (the web UI sets it when it loads a preset)
  { re: /^i\.[0-3]\.(eq|comp|gate|ds)\.prname$/, what: 'name of the preset last loaded on that processor', source: 'web-ui', strRe: /^[A-Za-z0-9 .+#_-]{0,32}$/ },
  // sample pad behaviour and fades (names from the console's web UI; the fade range is a conservative guess: the console shows milliseconds, default 3)
  { re: /^B\.[0-7]\.[0-5]\.type$/, what: 'sample pad behaviour: stop, pause, retrigger, loop or bleep', source: 'web-ui', str: ['stop', 'pause', 'retrigger', 'loop', 'bleep'] },
  { re: /^B\.[0-7]\.[0-5]\.fade(In|Out)$/, what: 'sample pad fade in / out, 0 to 1500 ms', source: 'guess', clamp: range(0, 1500) },
  // the name the console shows on a strip (a short plain label; the console's own limit is not published, so 16 characters)
  { re: /^(i\.[0-3]|p\.[0-2]|v\.[0-1]|a\.[0-3]|s)\.name$/, what: 'strip name shown on the mixer, up to 16 plain characters', source: 'web-ui', strRe: /^[A-Za-z0-9 .+#_()&-]{0,16}$/ },
  { re: /^bank$/, what: 'sample pad bank, 0-7', source: 'module', clamp: (v) => Math.round(range(0, 7)(v)) },
]

/**
 * Read-only keys the console shows. The app never writes these; listed for the probe.
 */
export const READ_KEYS: Array<{ key: string; what: string; source: Source }> = [
  { key: 'B.<bank>.<pad>.name', what: 'pad name', source: 'module' },
  { key: 'B.<bank>.<pad>.state', what: 'pad play state, same numbers as player.state: 2 stopped, 3 playing, 4 looping, 5 paused', source: 'web-ui' },
  { key: 'B.<bank>.<pad>.type', what: 'pad behaviour: stop, pause, retrigger, loop or bleep', source: 'web-ui' },
  { key: 'B.<bank>.<pad>.colorhex', what: 'pad colour', source: 'notes' },
  { key: 'player.state', what: '0 closed, 1 error, 2 stop, 3 play, 4 loop, 5 pause', source: 'module' },
  { key: 'player.name', what: 'current track', source: 'module' },
  { key: 'player.pos / player.length', what: 'position and length (units unknown: seconds assumed)', source: 'guess' },
  { key: 'recState', what: '0 ready, 1 recording, 2 paused, 3 saving, 4 saved, 5 full', source: 'module' },
  { key: 'recTime / recFile', what: 'recording time (seconds assumed) and file name', source: 'guess' },
  { key: 'snapshot', what: 'current snapshot name', source: 'module' },
  { key: 'settings.rec.autoDucking', what: 'recorder auto-ducking option (the only ducking key; not writable here)', source: 'web-ui' },
  { key: 'pad.<n>.pressed', what: 'a hardware pad is held down (set by the console; not a trigger we can write)', source: 'web-ui' },
  { key: 'f.<n>.fxtype', what: 'FX return type: 0 reverb, 1 delay (this firmware has no telephone or voice effect)', source: 'web-ui' },
]

export type CommandRule = {
  what: string
  source: Source
  /** Read-only: allowed even in dry run, because it changes nothing on the mixer. */
  read?: boolean
  /** Returns cleaned args, or a reason string when refused. */
  args?: (a: Record<string, unknown>) => Record<string, unknown> | string
}

const SNAP_NAME = /^(?!\s)[A-Za-z0-9 ._()-]{1,40}(?<!\s)$/
const int = (v: unknown, lo: number, hi: number) => (typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : null)

export const PRESET_TYPES: readonly string[] = ['eq', 'comp', 'gate', 'ds']
const PRESET_NAME = /^[A-Za-z0-9 .+#_-]{1,32}$/

export const COMMAND_RULES: Record<string, CommandRule> = {
  // presets stored on the console: the app lists them and reads one (both reads); loading one is done by writing its values through the key guard
  PRESET_LIST: { what: "list the console's presets of one kind", source: 'web-ui', read: true, args: (a) => (PRESET_TYPES.includes(a.type as string) ? { type: a.type } : 'preset type must be eq, comp, gate or ds') },
  PRESET_READ: { what: "read one preset's values", source: 'web-ui', read: true, args: (a) => (PRESET_TYPES.includes(a.type as string) && typeof a.name === 'string' && PRESET_NAME.test(a.name) ? { type: a.type, name: a.name } : 'preset type and a plain name required') },
  INIT: { what: 'read the whole state', source: 'module', read: true },
  SNAP_LIST: { what: 'list snapshots (reply shape not seen: we guess an array of names)', source: 'module', read: true },
  SNAP_LOAD: {
    what: 'recall a snapshot by name',
    source: 'module',
    args: (a) => (typeof a.name === 'string' && a.name.length > 0 && a.name.length <= 64 ? { name: a.name } : 'snapshot name required'),
  },
  // Saving or renaming only touches the snapshot store (never delete). Names are kept to plain file-name characters.
  SNAP_SAVE: {
    what: 'save the current mix as a snapshot (an existing name is overwritten: the page asks first)',
    source: 'web-ui',
    args: (a) => (typeof a.name === 'string' && SNAP_NAME.test(a.name) ? { name: a.name } : 'snapshot name: 1-40 letters, digits, spaces, . _ - ( )'),
  },
  SNAP_RENAME: {
    what: 'rename a snapshot',
    source: 'web-ui',
    args: (a) => (typeof a.name === 'string' && a.name.length > 0 && a.name.length <= 64 && typeof a.newName === 'string' && SNAP_NAME.test(a.newName) && a.newName !== a.name ? { name: a.name, newName: a.newName } : 'old name and a different new name (1-40 letters, digits, spaces, . _ - ( )) required'),
  },
  AUTO_GAIN_STOP: { what: 'stop auto gain', source: 'module' },
  PADPRSD: {
    what: 'pad press (val 1) / release (val 0); idx 0-5 within the current bank',
    source: 'module',
    args: (a) => {
      const idx = int(a.idx, 0, 5), val = int(a.val, 0, 1)
      return idx === null || val === null ? 'pad idx 0-5 and val 0 or 1 required' : { idx, val }
    },
  },
  STOP_ACTIVE_PADS: { what: 'stop every playing pad', source: 'module' },
  MEDIA_PLAY: { what: 'player play', source: 'module' },
  MEDIA_PAUSE: { what: 'player pause', source: 'module' },
  MEDIA_STOP: { what: 'player stop', source: 'module' },
  MEDIA_NEXT: { what: 'player next track', source: 'module' },
  MEDIA_PREV: { what: 'player previous track', source: 'module' },
  MEDIA_SEEK: {
    what: 'seek the player: pos is a fraction of the track, 0 to 1 (the console\'s own seek bar sends position / length)',
    source: 'web-ui',
    args: (a) => (typeof a.pos === 'number' && Number.isFinite(a.pos) ? { pos: Math.min(1, Math.max(0, a.pos)) } : 'pos 0-1 required'),
  },
  REC_START: { what: 'start recording to SD/USB', source: 'module' },
  REC_PAUSE: { what: 'pause recording', source: 'module' },
  REC_CONT: { what: 'continue a paused recording', source: 'module' },
  REC_STOP: { what: 'stop and save the recording', source: 'module' },
}

/** Commands the app may send. Everything else (FORMAT_*, FACTORY_RESET, FIRMWARE_*, *_DELETE, BT_*) is refused. */
export const ALLOWED_COMMANDS = new Set(Object.keys(COMMAND_RULES))

export function checkWrite(key: string, value: Value): { ok: true; value: Value } | { ok: false; reason: string } {
  const rule = KEY_RULES.find((r) => r.re.test(key))
  if (!rule) return { ok: false, reason: `key not allowed: ${key}` }
  if (rule.strRe) return typeof value === 'string' && rule.strRe.test(value) ? { ok: true, value } : { ok: false, reason: `${key} must be a short plain name` }
  if (rule.str) {
    return typeof value === 'string' && rule.str.includes(value)
      ? { ok: true, value }
      : { ok: false, reason: `${key} must be one of ${rule.str.join(', ')}` }
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) return { ok: false, reason: `non-numeric value for ${key}` }
  return { ok: true, value: rule.clamp ? rule.clamp(value) : value }
}

export function checkCommand(
  cmd: string,
  args: Record<string, unknown> = {},
): { ok: true; args?: Record<string, unknown>; read: boolean } | { ok: false; reason: string } {
  const rule = Object.hasOwn(COMMAND_RULES, cmd) ? COMMAND_RULES[cmd] : undefined
  if (!rule) return { ok: false, reason: `command not allowed: ${cmd}` }
  const read = !!rule.read
  if (!rule.args) return { ok: true, read }
  const r = rule.args(args ?? {})
  return typeof r === 'string' ? { ok: false, reason: r } : { ok: true, args: r, read }
}

/** Coalesces writes per key and releases at most one per key per `minIntervalMs`. */
export class WriteQueue {
  private pending = new Map<string, Value>()
  private lastSent = new Map<string, number>()
  private timer: NodeJS.Timeout | null = null

  constructor(
    private send: (batch: Record<string, Value>) => void,
    private minIntervalMs = 100,
    private now: () => number = Date.now,
  ) {}

  enqueue(key: string, value: Value): { ok: boolean; reason?: string } {
    const c = checkWrite(key, value)
    if (!c.ok) return { ok: false, reason: c.reason }
    this.pending.set(key, c.value)
    this.schedule()
    return { ok: true }
  }

  flush(): void {
    const t = this.now()
    const batch: Record<string, Value> = {}
    for (const [k, v] of this.pending) {
      if (t - (this.lastSent.get(k) ?? 0) >= this.minIntervalMs) {
        batch[k] = v
        this.lastSent.set(k, t)
        this.pending.delete(k)
      }
    }
    if (Object.keys(batch).length) this.send(batch)
    if (this.pending.size) this.schedule()
  }

  private schedule(): void {
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      this.flush()
    }, this.minIntervalMs / 2)
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.pending.clear()
  }
}
