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
 *   read        GET endpoints (every token has it)
 *   show.step   POST /api/show/next, /api/show/back, /api/show/goto/<n>
 *   mixer.trim  mute or unmute a mic (POST /api/mute/i.N/on|off) and set a mic fader (POST /api/set, key i.N.mix only,
 *               -60 to +6 dB). Still goes through the write guard.
 *   show.edit   save, save-as or import a show, and turn rehearsal on. The show may not carry cues, Companion presses,
 *               auto-start or auto-stop, because those make a show fire the mixer, Companion or outputs on its own.
 *   camera.ptz  recall a camera preset (POST /api/camera/preset/N/recall), go home (POST /api/camera/home), nudge the
 *               camera a little (POST /api/camera/nudge, at most 20 degrees pan or tilt or 3000 zoom per call), and read its
 *               position and preset names. Not: save or delete presets, focus, image or stream settings, or absolute moves.
 * Never grantable, whatever the config says: SAFE, outputs, devices, other camera settings, OBS setup, backup restore, settings.
 */
export type Scope = 'read' | 'show.step' | 'mixer.trim' | 'show.edit' | 'camera.ptz'
export const SCOPES: readonly Scope[] = ['read', 'show.step', 'mixer.trim', 'show.edit', 'camera.ptz']
export type TokenGrant = { name: string; scope: Scope[] }

/** The scope a request needs, or null when no token scope covers it (so a token can never do it). Path and method only. */
export function routeScope(method: string, path: string): Scope | null {
  if (method === 'GET') return 'read'
  if (method !== 'POST') return null
  if (/^\/api\/show\/(next|back|goto\/\d{1,3})$/.test(path)) return 'show.step'
  if (/^\/api\/mute\/i\.[0-3]\/(on|off)$/.test(path) || path === '/api/set') return 'mixer.trim'
  if (/^\/api\/show\/(save|saveas|import|rehearsal\/on)$/.test(path)) return 'show.edit'
  if (/^\/api\/camera\/(preset\/\d{1,3}\/recall|home|nudge)$/.test(path)) return 'camera.ptz'
  return null
}

/** Routes whose request body must be checked before a token may use them. */
export const needsBodyCheck = (path: string) => path === '/api/set' || path === '/api/camera/nudge' || /^\/api\/show\/(save|saveas|import)$/.test(path)

const MIC_FADER = /^i\.[0-3]\.mix$/
export const TRIM_MIN = -60, TRIM_MAX = 6
/** Largest nudge one call may ask for: degrees of pan or tilt, and zoom units (the camera's range is 0 to 16384). */
export const NUDGE_MAX_DEG = 20, NUDGE_MAX_ZOOM = 3000

/** Why a scoped token may not send this body, or null when it may. */
export function bodyProblem(path: string, b: any): string | null {
  if (path === '/api/camera/nudge') {
    const limit: Record<string, number> = { pan: NUDGE_MAX_DEG, tilt: NUDGE_MAX_DEG, zoom: NUDGE_MAX_ZOOM }
    const keys = Object.keys(b ?? {})
    if (!keys.length || keys.some((k) => !(k in limit))) return 'a nudge takes pan, tilt and zoom only'
    for (const k of keys) if (typeof b[k] !== 'number' || !Number.isFinite(b[k]) || Math.abs(b[k]) > limit[k]) return `a nudge of ${k} must be a number from -${limit[k]} to ${limit[k]}`
    return null
  }
  if (path === '/api/set') {
    if (!MIC_FADER.test(String(b?.key))) return 'a token may only set a mic fader (i.0.mix to i.3.mix)'
    if (typeof b.value !== 'number' || !Number.isFinite(b.value) || b.value < TRIM_MIN || b.value > TRIM_MAX) return `a mic fader from a token must be a number from ${TRIM_MIN} to ${TRIM_MAX} dB`
    return null
  }
  // Check exactly the shows the handler will use: save takes the body as the show, saveas takes body.show, import takes
  // shows[], else show, else the body (the same order as ShowRunner.importShows).
  const shows: any[] = path === '/api/show/save' ? [b]
    : path === '/api/show/saveas' ? [b?.show]
    : Array.isArray(b?.shows) ? b.shows : b?.show ? [b.show] : [b]
  if (!shows.length || shows.length > 100) return 'expected a show'
  for (const s of shows) {
    if (!s || typeof s !== 'object' || !Array.isArray(s.steps)) return 'expected a show with steps'
    if (s.autoStart === true) return 'a token may not save a show that auto-starts outputs'
    for (const st of s.steps) {
      if (Array.isArray(st?.cues) && st.cues.length) return 'a token may not save a show with mixer cues'
      if (Array.isArray(st?.companion) && st.companion.length) return 'a token may not save a show with Companion presses'
      if (st?.stopAfter === true) return 'a token may not save a show that stops outputs by itself'
    }
  }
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
