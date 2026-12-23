/**
 * Bolin HTTP/JSON API v2 (POST http://host:port/apiv2/<area>, salted login, token in a Cookie).
 * The only file that knows this protocol. Written from the published N2-220X docs, see
 * ../../../docs/bolin-n2-api-notes.md. NOT yet confirmed on a real camera.
 */
import { EventEmitter } from 'node:events'
import { createHash, randomBytes } from 'node:crypto'
import type { CameraAdvanced, CameraDriver, CameraStatus, Position, Result, SettingField, SettingGroup, SettingRead } from './camera.js'

const VERSION = '2.00.000'
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(Number.isFinite(n) ? n : lo)))

/** Sign = MD5( UPPERCASE( sha256(password) + salt ) ), as the API page describes it. */
export const loginSign = (password: string, salt: string) =>
  createHash('md5').update((createHash('sha256').update(password).digest('hex') + salt).toUpperCase()).digest('hex')

const DIR8: Record<string, string> = { '-1,1': 'LeftUp', '0,1': 'Up', '1,1': 'RightUp', '-1,0': 'Left', '1,0': 'Right', '-1,-1': 'LeftDown', '0,-1': 'Down', '1,-1': 'RightDown', '0,0': 'Stop' }

export const moveBody = (pan: -1 | 0 | 1, tilt: -1 | 0 | 1, speed: number) =>
  ({ PTZFMoveInfo: { Mode: 1, SuperfineSpeed: clamp(speed * 21, 1, 255), Direction: DIR8[`${pan},${tilt}`] } })
/**
 * Proportional move. The camera (firmware 1.04.017) refuses Mode 2 (separate pan and tilt speeds, status -1), so this uses Mode 1:
 * the direction is the nearest of the 8, and the speed follows how far the stick is pushed. x right+, y up+.
 */
export const analogMoveBody = (x: number, y: number, speed: number) => {
  const ax = Math.abs(x), ay = Math.abs(y), mag = Math.min(1, Math.hypot(x, y))
  const k = Math.tan(Math.PI / 8) // inside 22.5 degrees of an axis counts as straight along it
  const sx = (ay > ax * (1 / k) ? 0 : Math.sign(x)) as -1 | 0 | 1, sy = (ax > ay * (1 / k) ? 0 : Math.sign(y)) as -1 | 0 | 1
  const sp = Math.round(mag * clamp(speed * 21, 1, 255))
  return { PTZFMoveInfo: { Mode: 1, SuperfineSpeed: Math.max(1, sp), Direction: sp === 0 ? 'Stop' : DIR8[`${sx},${sy}`] } }
}
/** Relative move in degrees; the camera accepts -100..100 on each axis. */
export const nudgeBody = (pan: number, tilt: number, speed = 60) =>
  ({ PTZFRelPosition: { PanPosition: Math.max(-100, Math.min(100, pan)), TiltPosition: Math.max(-100, Math.min(100, tilt)), PanTiltSpeed: clamp(speed, 1, 255) } })
export const zoomBody = (dir: -1 | 0 | 1, speed: number) =>
  ({ PTZFZoomInfo: { Speed: clamp(speed, 1, 8), Direction: dir === 0 ? 'Stop' : dir > 0 ? 'Tele' : 'Wide' } })
export const focusBody = (dir: -1 | 0 | 1) =>
  ({ PTZFFocusInfo: { Speed: 3, Direction: dir === 0 ? 'Stop' : dir > 0 ? 'Far' : 'Near' } })
export const autoFocusBody = (on: boolean) => ({ PTZFFocusInfo: { Speed: 3, Direction: on ? 'Auto' : 'Manual' } })
export const homeBody = () => ({ GoHomeInfo: { Action: 'GoHome' } })
export const presetBody = (op: 'recall' | 'save', n: number, name?: string) =>
  ({ PresetInfo: { Action: op === 'recall' ? 'Call' : 'Set', Name: name || `preset${clamp(n, 1, 255)}`, Number: clamp(n, 1, 255) } })

type GroupDef = SettingGroup & { area: string; key: string; get: string; set: string }
const G = (id: string, label: string, section: string, area: string, key: string, list = false): GroupDef =>
  ({ id, label, section, area, key, list, get: `ReqGet${key.replace(/Info$/, '')}Info`.replace('PTZFPresetSpeedInfo', 'PTZFPresetSpeed'), set: `ReqSet${key.replace(/Info$/, '')}Info`.replace('PTZFPresetSpeedInfo', 'PTZFPresetSpeed') })
export const GROUPS: GroupDef[] = [
  G('exposure', 'Exposure', 'Picture', 'image', 'ExposureInfo'),
  G('whitebalance', 'White balance', 'Picture', 'image', 'WhiteBalanceInfo'),
  G('gamma', 'Gamma and WDR', 'Picture', 'image', 'GammaInfo'),
  G('picture', 'Picture', 'Picture', 'image', 'PictureInfo'),
  G('presetspeed', 'Preset speed', 'Motion', 'ptzctrl', 'PTZFPresetSpeed'),
  G('ndi', 'NDI', 'Streaming', 'av', 'NDIInfo'),
  G('srt', 'SRT', 'Streaming', 'av', 'SRTInfo', true),
  G('rtmp', 'RTMP', 'Streaming', 'av', 'RTMPInfo', true),
  G('rtsp', 'RTSP', 'Streaming', 'av', 'RTSPInfo', true),
]

const humanize = (k: string) => k.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/^2 DNR$/, '2D noise reduction').replace(/^3 DNR$/, '3D noise reduction')

/** Turns one capabilities entry ({Type, Readonly, Data}) into a field description. */
function fieldFromCap(key: string, c: any, sample: unknown): SettingField {
  const f: SettingField = { key, label: humanize(key), type: 'string', readonly: !!c?.Readonly }
  const t = String(c?.Type ?? '').toLowerCase()
  if (t === 'enum' && Array.isArray(c.Data)) { f.type = 'enum'; f.options = c.Data.map((d: any) => ({ value: d.Value, label: String(d.Description ?? d.Value) })) }
  else if (t === 'range' && c.Data) { f.type = 'range'; f.min = Number(c.Data.Min); f.max = Number(c.Data.Max) }
  else if (t === 'bool') f.type = 'bool'
  else if (t === 'int' || t === 'float') f.type = 'range'
  else if (typeof sample === 'boolean') f.type = 'bool'
  else if (typeof sample === 'number') f.type = 'range'
  return f
}
const fieldFromSample = (key: string, v: unknown): SettingField =>
  ({ key, label: humanize(key), type: typeof v === 'boolean' ? 'bool' : typeof v === 'number' ? 'range' : 'string', readonly: key === 'Channel' || /SDKVer$/.test(key) })

export class BolinHttpCamera extends EventEmitter<{ status: [CameraStatus] }> implements CameraDriver {
  status: CameraStatus = 'down'
  private token = ''
  private timer: NodeJS.Timeout | null = null
  private stopped = false
  private busy = false

  constructor(private host: string, private port: number, private user: string, private password: string, private log: (m: string) => void, private pollMs = 5000) {
    super()
  }

  connect() {
    if (this.stopped || this.busy || this.status === 'connected') return
    this.set('connecting')
    this.busy = true
    this.login()
      .then(() => { this.log(`camera: logged in ${this.host}:${this.port}`); this.set('connected') })
      .catch((e) => { this.log(`camera: ${e.message}`); this.set('down') })
      .finally(() => { this.busy = false; this.schedule() })
  }

  close() {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
  }

  private schedule() {
    if (this.stopped) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => (this.status === 'connected' ? this.poll() : this.connect()), this.status === 'connected' ? this.pollMs : 3000)
  }

  /** Keep-alive that also notices a camera that has gone away. */
  private poll() {
    this.call('ptzctrl', 'ReqGetPTZFPosition')
      .catch((e) => { this.log(`camera: ${e.message}`); this.set('down') })
      .finally(() => this.schedule())
  }

  private set(s: CameraStatus) {
    if (this.status === s) return
    this.status = s
    this.emit('status', s)
  }

  private async post(area: string, cmd: string, content?: object, cookie = true): Promise<any> {
    const body = JSON.stringify({ Cmd: cmd, Version: VERSION, ...(content ? { Content: content } : {}) })
    const headers: Record<string, string> = { 'content-type': 'application/json' }
    if (cookie && this.token) headers.cookie = `Username=${this.user};Token=${this.token}`
    const url = `http://${this.host}:${this.port}/apiv2/${area}`
    let r: Response
    try { r = await fetch(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(3000) }) }
    catch (e: any) { throw new Error(`cannot reach ${this.host}:${this.port} (${e.cause?.code ?? e.name ?? e.message})`) }
    const j: any = await r.json().catch(() => { throw new Error(`${url} did not answer like a Bolin camera (HTTP ${r.status})`) })
    if (r.status === 404) throw new Error(`${cmd}: the camera has no /apiv2/${area} (HTTP 404). If this is the fake camera, restart it from the latest sim folder`)
    return j?.Content ?? {}
  }

  private async login() {
    const salt = randomBytes(16).toString('hex')
    const c = await this.post('login', 'ReqHttpLogin', { LoginInfo: { Username: this.user, Salt: salt, Sign: loginSign(this.password, salt) } }, false)
    if (c.Status !== 0 || !c.Token?.Value) throw new Error(`login refused (status ${c.Status ?? '?'}${c.Status === 36 || c.Status === 155 ? ', check the camera password' : ''})`)
    this.token = c.Token.Value
  }

  /** One API call; logs in again once if the token has gone stale. Throws on network failure or a bad status. */
  private async call(area: string, cmd: string, content?: object): Promise<any> {
    let c = await this.post(area, cmd, content)
    if (c.Status === 36 || c.Status === 37) { await this.login(); c = await this.post(area, cmd, content) }
    if (c.Status !== 0) throw new Error(`${cmd} failed (status ${c.Status ?? 'none: not a Bolin reply'})`)
    return c
  }

  private send(cmd: string, content: object): Result {
    if (this.status !== 'connected') return { ok: false, reason: 'camera not connected' }
    this.call('ptzctrl', cmd, content).catch((e) => {
      this.log(`camera: ${e.message}`)
      if (!/failed \(status/.test(e.message)) { this.set('down'); this.schedule() }
    })
    return { ok: true }
  }

  /**
   * Movement commands go out one at a time, in order, and a newer command for the same thing replaces one still waiting.
   * Sending them all at once let a late "move" overtake a "stop" and made motion stutter.
   */
  private motionPending = new Map<string, object>()
  private motionBusy = false
  private sendMotion(cmd: string, content: object): Result {
    if (this.status !== 'connected') return { ok: false, reason: 'camera not connected' }
    this.motionPending.set(cmd, content)
    this.pumpMotion()
    return { ok: true }
  }
  private pumpMotion() {
    if (this.motionBusy) return
    const next = this.motionPending.entries().next()
    if (next.done) return
    const [cmd, content] = next.value
    this.motionPending.delete(cmd)
    this.motionBusy = true
    this.call('ptzctrl', cmd, content)
      .catch((e) => {
        this.log(`camera: ${e.message}`)
        if (!/failed \(status/.test(e.message)) { this.set('down'); this.schedule() }
      })
      .finally(() => { this.motionBusy = false; this.pumpMotion() })
  }

  move(pan: -1 | 0 | 1, tilt: -1 | 0 | 1, speed: number) { return this.sendMotion('ReqSetPTZFMove', moveBody(pan, tilt, speed)) }
  moveAnalog(x: number, y: number, speed: number) { return this.sendMotion('ReqSetPTZFMove', analogMoveBody(x, y, speed)) }
  nudge(pan: number, tilt: number) { return this.send('ReqSetPTZFRelPosition', nudgeBody(pan, tilt)) }
  zoom(dir: -1 | 0 | 1, speed: number) { return this.sendMotion('ReqSetPTZFZoom', zoomBody(dir, speed)) }
  focus(dir: -1 | 0 | 1) { return this.send('ReqSetPTZFFocus', focusBody(dir)) }
  autoFocus(on: boolean) { return this.send('ReqSetPTZFFocus', autoFocusBody(on)) }
  home() { return this.send('ReqGoHome', homeBody()) }
  /**
   * With a speed (0-5), set the camera's own preset speed first (keeping its zoom speed), then recall: one after the other, so the
   * recall never overtakes the setting. The camera keeps that speed for later recalls until another cue sets one.
   */
  private presetSpeedNow: number | null = null
  private presetChain: Promise<unknown> = Promise.resolve()
  /** Like recallPreset, but resolves with what the camera really answered, so a cue's result shows a refusal. */
  recallPresetAsync(n: number, speed?: number): Promise<Result> {
    if (this.status !== 'connected') return Promise.resolve({ ok: false, reason: 'camera not connected' })
    const sp = speed === undefined ? undefined : Math.max(0, Math.min(5, Math.round(speed)))
    // one preset recall at a time, in the order asked: two moves close together must not tangle their speed setting
    const run = this.presetChain.then(async (): Promise<Result> => {
      try {
        if (sp !== undefined && this.presetSpeedNow !== sp) {
          const cur = (await this.call('ptzctrl', 'ReqGetPTZFPresetSpeed'))?.PTZFPresetSpeed ?? {}
          await this.call('ptzctrl', 'ReqSetPTZFPresetSpeed', { PTZFPresetSpeed: { ...cur, PresetSpeed: sp } })
          this.presetSpeedNow = sp
          this.log(`camera: preset speed set to ${sp}`)
        }
        try {
          await this.call('ptzctrl', 'ReqSetPTZFPreset', presetBody('recall', n))
        } catch (e) {
          // right after a speed change the camera has been seen to answer -1 once; give it a moment and ask again
          if (!/status -1/.test((e as Error).message)) throw e
          this.log(`camera: preset ${n} refused (status -1), trying once more`)
          await new Promise((r) => setTimeout(r, 400))
          await this.call('ptzctrl', 'ReqSetPTZFPreset', presetBody('recall', n))
        }
        this.log(`camera: recall preset ${n}${sp !== undefined ? ` at speed ${sp}` : ''} sent`)
        return { ok: true }
      } catch (e) {
        this.presetSpeedNow = null // unknown now: set it again next time
        const msg = (e as Error).message
        const reason = /status -1/.test(msg) ? `the camera refused preset ${n} twice (status -1). If it plays from the Camera page, tell me: it may dislike a recall right after a speed change` : msg
        this.log(`camera: preset ${n}${sp !== undefined ? ` at speed ${sp}` : ''} FAILED: ${msg}${reason !== msg ? ` (${reason})` : ''}`)
        if (!/failed \(status/.test(msg)) { this.set('down'); this.schedule() }
        return { ok: false, reason }
      }
    })
    this.presetChain = run
    return run
  }
  recallPreset(n: number, speed?: number) {
    if (speed === undefined) return this.send('ReqSetPTZFPreset', presetBody('recall', n))
    if (this.status !== 'connected') return { ok: false, reason: 'camera not connected' }
    void this.recallPresetAsync(n, speed)
    return { ok: true }
  }
  savePreset(n: number, name?: string) { return this.send('ReqSetPTZFPreset', presetBody('save', n, name)) }

  // ---- advanced: settings groups are discovered from the camera's own capability lists ----
  private caps = new Map<string, Promise<any>>()
  private capsFor(area: string): Promise<any> {
    const cmd = area === 'image' ? 'ReqGetImageCapabilities' : area === 'av' ? 'ReqGetAVStreamCapabilities' : area === 'ptzctrl' ? 'ReqGetPTZFCapabilities' : ''
    if (!cmd) return Promise.resolve({})
    let p = this.caps.get(area)
    // The capability reply carries no Status field, so call() (which insists on Status 0) threw it away and every group looked limitless. Read it directly.
    if (!p) {
      p = (async () => {
        let r = await this.post(area, cmd)
        if (r.Status === 36 || r.Status === 37) { await this.login(); r = await this.post(area, cmd) }
        return r
      })().catch(() => { this.caps.delete(area); return {} })
      this.caps.set(area, p)
    }
    return p
  }

  readonly advanced: CameraAdvanced = {
    groups: () => GROUPS.map(({ id, label, section, list }) => ({ id, label, section, list })),
    read: async (id) => {
      const g = GROUPS.find((x) => x.id === id)
      if (!g) throw new Error('unknown setting group')
      const [c, caps] = await Promise.all([this.call(g.area, g.get), this.capsFor(g.area)])
      const values = c[g.key] ?? (g.list ? [] : {})
      const sample = (Array.isArray(values) ? values[0] : values) ?? {}
      const capGroup = caps?.[g.key] && !Array.isArray(caps[g.key]) ? caps[g.key] : Array.isArray(caps?.[g.key]) ? caps[g.key][0] : {}
      const fields = Object.keys(sample).map((k) => (capGroup?.[k]?.Type ? fieldFromCap(k, capGroup[k], sample[k]) : fieldFromSample(k, sample[k])))
      return { fields, values, caps: capGroup, capsRaw: Object.keys(capGroup ?? {}).length ? undefined : caps } as SettingRead
    },
    write: async (id, values) => {
      const g = GROUPS.find((x) => x.id === id)
      if (!g) return { ok: false, reason: 'unknown setting group' }
      if (g.list && values.Channel === undefined) return { ok: false, reason: 'say which channel' }
      // The camera wants the whole block back, not just the one value that changed (a lone Iris gives status -1), so lay the change over what it has now.
      let body: Record<string, unknown> = values
      // Fields the camera marks read-only (Gain, Iris and Shutter speed it chooses itself, RGain/BGain, the colour temperature read-out) are refused if sent back.
      const capsNow = await this.capsFor(g.area)
      const capG = capsNow?.[g.key] && !Array.isArray(capsNow[g.key]) ? capsNow[g.key] : Array.isArray(capsNow?.[g.key]) ? capsNow[g.key][0] : {}
      const readOnly = Object.keys(capG ?? {}).filter((k) => capG[k]?.Readonly)
      for (const k of readOnly) delete (values as Record<string, unknown>)[k]
      try {
        const cur = (await this.call(g.area, g.get))[g.key]
        const row = (Array.isArray(cur) ? cur.find((r: any) => String(r?.Channel) === String(values.Channel)) ?? cur[0] : cur) ?? {}
        body = { ...row, ...values }
        for (const k of readOnly) delete body[k]
      } catch { /* fall back to sending only the change */ }
      try { await this.call(g.area, g.set, { [g.key]: g.list ? [body] : body }) } catch (e) {
        this.log(`camera: ${g.set} refused. Sent ${JSON.stringify({ [g.key]: g.list ? [body] : body })} (you changed ${JSON.stringify(values)})`)
        throw e
      }
      return { ok: true }
    },
    position: async (): Promise<Position> => {
      const c = await this.call('ptzctrl', 'ReqGetPTZFPosition')
      const p = c.PTZFPosition ?? {}
      // N2-210XW: ReqGetPTZFPosition reports tilt with the opposite sign to the one ReqSetPTZFPosition takes (measured on a real camera:
      // set 16.83 -> read -16.82). Flip it here, once, so goto(position()) lands where it was and Up raises the number, as the API's -30..90 range implies.
      return { pan: p.PanPosition, tilt: typeof p.TiltPosition === 'number' ? 0 - p.TiltPosition : p.TiltPosition, zoom: p.ZoomPosition }
    },
    goto: async (p): Promise<Result> => {
      await this.call('ptzctrl', 'ReqSetPTZFPosition', { PTZFPosition: { PanPosition: p.pan, TiltPosition: p.tilt, ZoomPosition: p.zoom, PanTiltSpeed: 200, ZoomSpeed: 3 } })
      return { ok: true }
    },
    presets: async () => {
      const c = await this.call('ptzctrl', 'ReqGetPTZFPreset')
      return (c.PresetInfo ?? []).map((x: any) => ({ number: Number(x.Number), name: String(x.Name ?? '') }))
    },
  }
}
