/**
 * Who may control. The machine running the app always can (loopback). Addresses in
 * control.allowFrom (e.g. the Companion box) always can. Any other device watches only,
 * unless control.remote is on and it unlocks with the PIN.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { RoomConfig } from '../room/config.js'

const normalize = (a: string | undefined) => (a ?? '').replace(/^::ffff:/, '')
export const isLoopback = (a: string) => a === '127.0.0.1' || a === '::1' || a.startsWith('127.')

export class Access {
  private tokens = new Set<string>()
  private fails = new Map<string, { n: number; until: number }>()

  constructor(private control: RoomConfig['control']) {}

  remoteAddress(req: IncomingMessage) {
    return normalize(req.socket.remoteAddress)
  }

  canControl(req: IncomingMessage): boolean {
    const a = this.remoteAddress(req)
    if (isLoopback(a)) return true
    if (this.control.allowFrom.map(normalize).includes(a)) return true
    if (!this.control.remote) return false
    const t = /(?:^|;\s*)dlz_ctl=([a-f0-9]{32})/.exec(req.headers.cookie ?? '')?.[1]
    return !!t && this.tokens.has(t)
  }

  pinAvailable() {
    return this.control.remote && this.control.pin.length >= 4
  }

  /** Returns a session token on the right PIN. Five wrong tries lock that address for a minute. */
  unlock(req: IncomingMessage, pin: string): { ok: true; token: string } | { ok: false; reason: string } {
    if (!this.pinAvailable()) return { ok: false, reason: 'control from other devices is off' }
    const a = this.remoteAddress(req)
    const f = this.fails.get(a)
    if (f && f.until > Date.now()) return { ok: false, reason: 'too many tries, wait a minute' }
    const want = Buffer.from(this.control.pin)
    const got = Buffer.from(String(pin))
    if (want.length !== got.length || !timingSafeEqual(want, got)) {
      const n = (f?.n ?? 0) + 1
      this.fails.set(a, { n: n >= 5 ? 0 : n, until: n >= 5 ? Date.now() + 60_000 : 0 })
      return { ok: false, reason: 'wrong PIN' }
    }
    this.fails.delete(a)
    const token = randomBytes(16).toString('hex')
    this.tokens.add(token)
    return { ok: true, token }
  }

  lock(req: IncomingMessage) {
    const t = /(?:^|;\s*)dlz_ctl=([a-f0-9]{32})/.exec(req.headers.cookie ?? '')?.[1]
    if (t) this.tokens.delete(t)
  }
}
