/**
 * Bolin HTTP/JSON API v2 (POST http://host:port/apiv2/<area>, salted login, token in a Cookie).
 * The only file that knows this protocol. Written from the published N2-220X docs, see
 * ../../../docs/bolin-n2-api-notes.md. NOT yet confirmed on a real camera.
 */
import { EventEmitter } from 'node:events'
import { createHash, randomBytes } from 'node:crypto'
import type { CameraDriver, CameraStatus, Result } from './camera.js'

const VERSION = '2.00.000'
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(Number.isFinite(n) ? n : lo)))

/** Sign = MD5( UPPERCASE( sha256(password) + salt ) ), as the API page describes it. */
export const loginSign = (password: string, salt: string) =>
  createHash('md5').update((createHash('sha256').update(password).digest('hex') + salt).toUpperCase()).digest('hex')

const DIR8: Record<string, string> = { '-1,1': 'LeftUp', '0,1': 'Up', '1,1': 'RightUp', '-1,0': 'Left', '1,0': 'Right', '-1,-1': 'LeftDown', '0,-1': 'Down', '1,-1': 'RightDown', '0,0': 'Stop' }

export const moveBody = (pan: -1 | 0 | 1, tilt: -1 | 0 | 1, speed: number) =>
  ({ PTZFMoveInfo: { Mode: 1, SuperfineSpeed: clamp(speed * 21, 1, 255), Direction: DIR8[`${pan},${tilt}`] } })
export const zoomBody = (dir: -1 | 0 | 1, speed: number) =>
  ({ PTZFZoomInfo: { Speed: clamp(speed, 1, 8), Direction: dir === 0 ? 'Stop' : dir > 0 ? 'Tele' : 'Wide' } })
export const focusBody = (dir: -1 | 0 | 1) =>
  ({ PTZFFocusInfo: { Speed: 3, Direction: dir === 0 ? 'Stop' : dir > 0 ? 'Far' : 'Near' } })
export const autoFocusBody = (on: boolean) => ({ PTZFFocusInfo: { Speed: 3, Direction: on ? 'Auto' : 'Manual' } })
export const homeBody = () => ({ GoHomeInfo: { Action: 'GoHome' } })
export const presetBody = (op: 'recall' | 'save', n: number) =>
  ({ PresetInfo: { Action: op === 'recall' ? 'Call' : 'Set', Name: `preset${clamp(n, 1, 255)}`, Number: clamp(n, 1, 255) } })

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
    if (c.Status !== 0) throw new Error(`${cmd} failed (status ${c.Status})`)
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

  move(pan: -1 | 0 | 1, tilt: -1 | 0 | 1, speed: number) { return this.send('ReqSetPTZFMove', moveBody(pan, tilt, speed)) }
  zoom(dir: -1 | 0 | 1, speed: number) { return this.send('ReqSetPTZFZoom', zoomBody(dir, speed)) }
  focus(dir: -1 | 0 | 1) { return this.send('ReqSetPTZFFocus', focusBody(dir)) }
  autoFocus(on: boolean) { return this.send('ReqSetPTZFFocus', autoFocusBody(on)) }
  home() { return this.send('ReqGoHome', homeBody()) }
  recallPreset(n: number) { return this.send('ReqSetPTZFPreset', presetBody('recall', n)) }
  savePreset(n: number) { return this.send('ReqSetPTZFPreset', presetBody('save', n)) }
}
