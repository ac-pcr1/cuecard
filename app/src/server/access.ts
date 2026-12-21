/**
 * Who may control. The machine running the app always can (loopback). Addresses in
 * control.allowFrom (e.g. the Companion box) always can. Any other device watches only,
 * unless control.remote is on and it unlocks with the PIN.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { RoomConfig } from '../room/config.js'

/**
 * Scoped tokens (control.tokens): a bearer token that may do only what its scopes name, from any address.
 * A token never grants control as such: a request that carries one is held to its scopes even from this machine
 * or an allowFrom address, so a token handed to a tool can be narrower than the box it runs on.
 * room.json keeps only the SHA-256 of each token (npm run token makes one), so the file never holds a usable secret.
 *   read       GET endpoints (every token has it)
 *   show.step  POST /api/show/next, /api/show/back, /api/show/goto/<n>
 */
export type Scope = 'read' | 'show.step'
export const SCOPES: readonly Scope[] = ['read', 'show.step']
export type TokenGrant = { name: string; scope: Scope[] }

/** The scope a request needs, or null when no token scope covers it (so a token can never do it). */
export function routeScope(method: string, path: string): Scope | null {
  if (method === 'GET') return 'read'
  if (method === 'POST' && /^\/api\/show\/(next|back|goto\/\d{1,3})$/.test(path)) return 'show.step'
  return null
}

const normalize = (a: string | undefined) => (a ?? '').replace(/^::ffff:/, '')
export const isLoopback = (a: string) => a === '127.0.0.1' || a === '::1' || a.startsWith('127.')

export class Access {
  /** Unlock tokens and when each expires. With a file they survive a restart. */
  private tokens = new Map<string, number>()
  private fails = new Map<string, { n: number; until: number }>()

  constructor(private control: RoomConfig['control'], private file?: string, readonly ttlMs = 12 * 3600_000) {
    if (file && existsSync(file)) {
      try { for (const [t, exp] of Object.entries(JSON.parse(readFileSync(file, 'utf8')) as Record<string, number>)) if (exp > Date.now()) this.tokens.set(t, exp) } catch { /* start clean */ }
    }
  }

  private save() {
    if (!this.file) return
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      const tmp = this.file + '.tmp'
      writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.tokens)))
      renameSync(tmp, this.file)
    } catch { /* unlock still works until restart */ }
  }

  private valid(t: string | undefined) {
    if (!t) return false
    const exp = this.tokens.get(t)
    if (exp === undefined) return false
    if (exp <= Date.now()) { this.tokens.delete(t); this.save(); return false }
    return true
  }

  /** The token a request carries: its grant, 'invalid' for a bearer that matches nothing, or undefined with no bearer. */
  token(req: IncomingMessage): TokenGrant | 'invalid' | undefined {
    const m = /^Bearer\s+(\S{1,200})$/i.exec(String(req.headers.authorization ?? ''))
    if (!m) return undefined
    const got = createHash('sha256').update(m[1]).digest()
    let found: NonNullable<RoomConfig['control']['tokens']>[number] | undefined
    for (const t of this.control.tokens ?? []) {
      if (timingSafeEqual(Buffer.from(t.sha256, 'hex'), got)) found = t // check them all, no early exit
    }
    return found ? { name: found.name, scope: [...new Set<Scope>(['read', ...found.scope])] } : 'invalid'
  }

  remoteAddress(req: IncomingMessage) {
    return normalize(req.socket.remoteAddress)
  }

  canControl(req: IncomingMessage): boolean {
    if (this.control.open) return true
    const a = this.remoteAddress(req)
    if (isLoopback(a)) return true
    if (this.control.allowFrom.map(normalize).includes(a)) return true
    if (!this.control.remote) return false
    const t = /(?:^|;\s*)dlz_ctl=([a-f0-9]{32})/.exec(req.headers.cookie ?? '')?.[1]
    return this.valid(t)
  }

  /** Why this device has control: this machine, an allowed address, or a PIN session ('' when it has none). */
  via(req: IncomingMessage): 'local' | 'allowFrom' | 'pin' | 'open' | '' {
    if (this.control.open) return 'open'
    const a = this.remoteAddress(req)
    if (isLoopback(a)) return 'local'
    if (this.control.allowFrom.map(normalize).includes(a)) return 'allowFrom'
    return this.control.remote && this.valid(/(?:^|;\s*)dlz_ctl=([a-f0-9]{32})/.exec(req.headers.cookie ?? '')?.[1]) ? 'pin' : ''
  }

  /** True when this device has control only because it unlocked with the PIN (so Lock means something). */
  viaPin(req: IncomingMessage): boolean { return this.via(req) === 'pin' }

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
    this.tokens.set(token, Date.now() + this.ttlMs)
    this.save()
    return { ok: true, token }
  }

  lock(req: IncomingMessage) {
    const t = /(?:^|;\s*)dlz_ctl=([a-f0-9]{32})/.exec(req.headers.cookie ?? '')?.[1]
    if (t && this.tokens.delete(t)) this.save()
  }
}
