/**
 * VISCA over IP (raw VISCA on a TCP socket; Bolin's usual port is 5678). The only file that
 * knows VISCA bytes. All commands are UNCONFIRMED on real Bolin hardware: see ../../CAMERA.md.
 */
import { EventEmitter } from 'node:events'
import { createConnection, type Socket } from 'node:net'
import type { CameraDriver, CameraStatus, Result } from './camera.js'

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(Number.isFinite(n) ? n : lo)))
const frame = (...b: number[]) => Buffer.from([0x81, ...b, 0xff])

export const moveFrame = (pan: -1 | 0 | 1, tilt: -1 | 0 | 1, speed: number) =>
  frame(0x01, 0x06, 0x01, clamp(speed, 1, 24), clamp(speed, 1, 20), pan === 0 ? 3 : pan < 0 ? 1 : 2, tilt === 0 ? 3 : tilt > 0 ? 1 : 2)
export const zoomFrame = (dir: -1 | 0 | 1, speed: number) =>
  frame(0x01, 0x04, 0x07, dir === 0 ? 0x00 : (dir > 0 ? 0x20 : 0x30) | clamp(speed, 0, 7))
export const focusFrame = (dir: -1 | 0 | 1) => frame(0x01, 0x04, 0x08, dir === 0 ? 0x00 : dir > 0 ? 0x02 : 0x03)
export const autoFocusFrame = (on: boolean) => frame(0x01, 0x04, 0x38, on ? 0x02 : 0x03)
export const homeFrame = () => frame(0x01, 0x06, 0x04)
export const presetFrame = (op: 'recall' | 'save', n: number) => frame(0x01, 0x04, 0x3f, op === 'recall' ? 0x02 : 0x01, clamp(n, 1, 255) - 1)

export class ViscaIpCamera extends EventEmitter<{ status: [CameraStatus] }> implements CameraDriver {
  status: CameraStatus = 'down'
  private sock: Socket | null = null
  private retry: NodeJS.Timeout | null = null
  private stopped = false

  constructor(private host: string, private port: number, private log: (m: string) => void) {
    super()
  }

  connect() {
    if (this.stopped || this.sock) return
    this.set('connecting')
    const s = createConnection({ host: this.host, port: this.port })
    this.sock = s
    s.setNoDelay(true)
    s.on('connect', () => { this.log(`camera: connected ${this.host}:${this.port}`); this.set('connected') })
    s.on('data', () => {}) // acks and completions are not used
    s.on('error', () => {})
    s.on('close', () => {
      this.sock = null
      this.set('down')
      if (!this.stopped) this.retry = setTimeout(() => { this.retry = null; this.connect() }, 3000)
    })
  }

  close() {
    this.stopped = true
    if (this.retry) clearTimeout(this.retry)
    this.sock?.destroy()
  }

  private set(s: CameraStatus) {
    if (this.status === s) return
    this.status = s
    this.emit('status', s)
  }

  private send(f: Buffer): Result {
    if (this.status !== 'connected' || !this.sock) return { ok: false, reason: 'camera not connected' }
    this.sock.write(f)
    return { ok: true }
  }

  move(pan: -1 | 0 | 1, tilt: -1 | 0 | 1, speed: number) { return this.send(moveFrame(pan, tilt, speed)) }
  zoom(dir: -1 | 0 | 1, speed: number) { return this.send(zoomFrame(dir, speed)) }
  focus(dir: -1 | 0 | 1) { return this.send(focusFrame(dir)) }
  autoFocus(on: boolean) { return this.send(autoFocusFrame(on)) }
  home() { return this.send(homeFrame()) }
  recallPreset(n: number) { return this.send(presetFrame('recall', n)) }
  savePreset(n: number) { return this.send(presetFrame('save', n)) }
}
