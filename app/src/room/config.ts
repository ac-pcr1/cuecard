/**
 * Room config (room.json, or the file named by ROOM_CONFIG). Everything here is
 * site-specific: OBS address, Companion address, outputs, safe state, who may control.
 */
import { readFileSync, writeFileSync, renameSync } from 'node:fs'
import { DEFAULT_LOUDNESS, type LoudnessConfig } from '../engine/loudness.js'

export type ReceiverDef = { id: string; label: string; host: string; port: number; channels: number; /** which wireless make's driver talks to it (see wireless/wireless.ts WIRELESS_MAKES) */ driver: string }
export type DanteRoute = { from: string; to: string; note: string }
export type OutputKind = 'virtualcam' | 'stream' | 'record' | 'manual'
export type OutputDef = { id: string; label: string; kind: OutputKind; note?: string; /** OBS output name (e.g. the NDI or SRT plugin's) to watch, so a manual output can show live/off */ obsOutput?: string; /** virtualcam only: the OBS scene sent to Zoom/Teams (set in OBS), used to warn if it contains the Zoom window */ showsScene?: string }
export type CompanionPress = { page: number; row: number; col: number }

export type RoomConfig = {
  room: string
  /** The mixer's address. Empty means not configured; DLZ_HOST / DLZ_PORT override. */
  /** The mixer. (Named dlz for old config files; `driver` picks the make, see mixer/mixer.ts.) */
  dlz: { host: string; port: number; driver: string; /** console channel per key, for makes that need it */ map?: Record<string, string> }
  obs: { url: string; password?: string }
  companion: { url: string }
  /** Camera: obsSource drives the on-air light; the rest picks and addresses the control driver. */
  camera: { id: string; obsSource: string; label: string; driver: string; host: string; port: number; username: string; password: string; presets: number; dryRun: boolean
    /** Name of the face-tracking filter on obsSource that a step's "tracking" switches (default "Face Tracker"). */
    trackingFilter?: string }
  /** Wireless-mic receivers, one entry each. driver picks the implementation. */
  /** Every PTZ camera; `camera` above is always the first of these. */
  cameras: RoomConfig['camera'][]
  wireless: { driver: string; dryRun: boolean; receivers: ReceiverDef[] }
  /** Dante routing is set in Dante Controller; this records it so the room documents itself. */
  dante: { note: string; routes: DanteRoute[] }
  outputs: OutputDef[]
  /** OBS source name of the Zoom/Teams window capture. Default "Zoom window". */
  zoomSource?: string
  safe: { obsScene?: string; muteMics: string[]; autoMixOff: boolean; companion: CompanionPress[] }
  /** Approximate stream loudness from the mixer's master meter (see engine/loudness.ts). */
  loudness: LoudnessConfig
  control: {
    /** Allow control from other devices at all. Off: other devices watch only. */
    remote: boolean
    /** PIN another device enters to get control (needs remote: true). Empty: no PIN unlock. */
    pin: string
    /** Addresses that always get control without a PIN, e.g. the Companion box. */
    allowFrom: string[]
    /** Bearer tokens for tools such as the MCP server, each limited to named scopes (see server/access.ts). */
    tokens?: { name: string; /** SHA-256 of the token, hex (npm run token) */ sha256: string; scope: ('read' | 'show.step' | 'mixer.trim' | 'show.edit' | 'camera.ptz')[] }[]
    /** Everyone gets control (public demo, DEMO=1). Never set it for a real room. */
    open?: boolean
  }
}

export const DEFAULT_ROOM: RoomConfig = {
  room: 'Room',
  dlz: { host: '', port: 80, driver: 'mackie-dlz' },
  obs: { url: 'ws://127.0.0.1:4455', password: '' },
  companion: { url: '' },
  camera: { id: 'cam1', obsSource: 'Camera', label: 'Camera', driver: 'visca-ip', host: '', port: 5678, username: 'admin', password: '', presets: 16, dryRun: true },
  cameras: [],
  wireless: { driver: 'shure-cmd', dryRun: true, receivers: [] },
  dante: { note: '', routes: [] },
  outputs: [],
  safe: { obsScene: 'Safe', muteMics: [], autoMixOff: true, companion: [] },
  loudness: DEFAULT_LOUDNESS,
  control: { remote: false, pin: '', allowFrom: [] },
}

function normalizeWireless(raw: Partial<RoomConfig['wireless']> | undefined): RoomConfig['wireless'] {
  const d = DEFAULT_ROOM.wireless
  const receivers: ReceiverDef[] = []
  for (const r of Array.isArray(raw?.receivers) ? raw!.receivers : []) {
    if (!r || typeof r.id !== 'string' || !/^[a-z0-9_-]{1,20}$/i.test(r.id)) { console.error(`room config: wireless receiver id ${JSON.stringify(r?.id)} is not allowed (letters, digits, - and _); skipped`); continue }
    receivers.push({ id: r.id, label: String(r.label ?? r.id).slice(0, 60), host: String(r.host ?? '').trim(), port: Number(r.port) || 2202, channels: Math.min(8, Math.max(1, Number(r.channels) || 2)), driver: typeof r.driver === 'string' && r.driver.trim() ? r.driver.trim() : (raw?.driver ?? d.driver) })
  }
  return { driver: raw?.driver ?? d.driver, dryRun: raw?.dryRun ?? d.dryRun, receivers }
}

const TOKEN_SCOPES = ['read', 'show.step', 'mixer.trim', 'show.edit', 'camera.ptz']
/** Keep only well-formed token entries (a name, a sha256, known scopes); say why anything is dropped. */
function normalizeTokens(raw: unknown): NonNullable<RoomConfig['control']['tokens']> {
  const out: NonNullable<RoomConfig['control']['tokens']> = []
  for (const t of Array.isArray(raw) ? raw : []) {
    const name = String(t?.name ?? '').trim().slice(0, 40)
    const sha256 = typeof t?.sha256 === 'string' ? t.sha256.trim().toLowerCase() : ''
    const scope = (Array.isArray(t?.scope) ? t.scope : []).filter((x: unknown) => typeof x === 'string' && TOKEN_SCOPES.includes(x)) as NonNullable<RoomConfig['control']['tokens']>[number]['scope']
    if (!name || !/^[0-9a-f]{64}$/.test(sha256) || !scope.length) { console.error(`room config: control token ${JSON.stringify(name || '?')} skipped (needs a name, the token's sha256 as 64 hex characters, and at least one known scope: ${TOKEN_SCOPES.join(', ')}; make one with npm run token)`); continue }
    out.push({ name, sha256, scope })
  }
  return out
}

function normalizeCameras(raw: any): RoomConfig['camera'][] {
  const src: any[] = Array.isArray(raw.cameras) && raw.cameras.length ? raw.cameras : [raw.camera ?? {}]
  const out: RoomConfig['camera'][] = []
  const used = new Set<string>()
  src.slice(0, MAX_CAMERAS).forEach((c, i) => {
    let id = typeof c?.id === 'string' && /^[a-z0-9_-]{1,20}$/i.test(c.id) ? c.id : `cam${i + 1}`
    if (used.has(id.toLowerCase())) id = `cam${i + 1}`
    used.add(id.toLowerCase())
    const label = typeof c?.label === 'string' && c.label.trim() ? c.label : src.length > 1 ? `Camera ${i + 1}` : DEFAULT_ROOM.camera.label
    out.push({ ...DEFAULT_ROOM.camera, ...c, id, label, obsSource: typeof c?.obsSource === 'string' && c.obsSource ? c.obsSource : src.length > 1 ? label : DEFAULT_ROOM.camera.obsSource })
  })
  return out
}
export const MAX_CAMERAS = 6

function normalizeDante(raw: Partial<RoomConfig['dante']> | undefined): RoomConfig['dante'] {
  const routes: DanteRoute[] = []
  for (const r of Array.isArray(raw?.routes) ? raw!.routes : []) {
    const from = typeof r?.from === 'string' ? r.from.trim().slice(0, 80) : ''
    const to = typeof r?.to === 'string' ? r.to.trim().slice(0, 80) : ''
    if (from && to) routes.push({ from, to, note: typeof r.note === 'string' ? r.note.trim().slice(0, 120) : '' })
  }
  return { note: typeof raw?.note === 'string' ? raw.note.trim().slice(0, 200) : '', routes }
}

export function loadRoom(path: string): RoomConfig {
  let raw: Partial<RoomConfig> = {}
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'))
  } catch (e) {
    console.error(`room config ${path}: ${(e as Error).message}; using defaults`)
  }
  const c: RoomConfig = {
    ...DEFAULT_ROOM,
    ...raw,
    dlz: { ...DEFAULT_ROOM.dlz, ...raw.dlz },
    obs: { ...DEFAULT_ROOM.obs, ...raw.obs },
    companion: { ...DEFAULT_ROOM.companion, ...raw.companion },
    cameras: [],
    camera: DEFAULT_ROOM.camera,
    wireless: normalizeWireless(raw.wireless),
    dante: normalizeDante(raw.dante),
    safe: { ...DEFAULT_ROOM.safe, ...(raw as { panic?: object }).panic, ...raw.safe }, // "panic" = old name, still read
    loudness: { ...DEFAULT_ROOM.loudness, ...raw.loudness },
    control: { ...DEFAULT_ROOM.control, ...raw.control, tokens: normalizeTokens((raw.control as { tokens?: unknown } | undefined)?.tokens) },
  }
  // Older seeded files carry the original wording for two outputs; show the short names unless someone changed them.
  const RENAME: Record<string, [string, string]> = { 'Building screens (NDI)': ['NDI', 'OBS NDI output (DistroAV)'], 'In-house platform (SRT)': ['SRT', 'OBS SRT output'], 'SRT stream': ['SRT', 'OBS SRT output'], 'Public stream': ['Stream', ''] }
  c.outputs = (c.outputs ?? []).map((o) => { const r = RENAME[o.label]; return r ? { ...o, label: r[0], ...(r[1] ? { note: r[1] } : {}) } : o })
  if (process.env.DLZ_HOST) c.dlz.host = process.env.DLZ_HOST
  if (process.env.DLZ_PORT) c.dlz.port = Number(process.env.DLZ_PORT)
  if (process.env.WIRELESS_DRY_RUN === '0') c.wireless.dryRun = false
  c.cameras = normalizeCameras(raw as any)
  c.camera = c.cameras[0]
  if (process.env.CAMERA_HOST) c.camera.host = process.env.CAMERA_HOST
  if (process.env.CAMERA_PORT) c.camera.port = Number(process.env.CAMERA_PORT)
  if (process.env.CAMERA_USER) c.camera.username = process.env.CAMERA_USER
  if (process.env.CAMERA_PASSWORD) c.camera.password = process.env.CAMERA_PASSWORD
  if (process.env.CAMERA_DRY_RUN === '0') c.camera.dryRun = false
  if (process.env.OBS_URL) c.obs.url = process.env.OBS_URL
  if (process.env.OBS_PASSWORD) c.obs.password = process.env.OBS_PASSWORD
  if (process.env.COMPANION_URL) c.companion.url = process.env.COMPANION_URL
  if (process.env.CONTROL_PIN) c.control = { ...c.control, remote: true, pin: process.env.CONTROL_PIN }
  return c
}

export type AddressEdit = { dlzHost?: string; dlzPort?: number; obsUrl?: string; companionUrl?: string; cameraHost?: string; cameraPort?: number; wirelessHosts?: Record<string, string> }

/** Write edited addresses into room.json, keeping every other key. Applied on the next start. */
export function saveAddresses(path: string, a: AddressEdit): { ok: true } | { ok: false; reason: string } {
  let raw: Record<string, any> = {}
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'))
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return { ok: false, reason: `room config is not valid JSON: ${(e as Error).message}` }
  }
  if (a.dlzPort !== undefined && !(Number.isInteger(a.dlzPort) && a.dlzPort >= 1 && a.dlzPort <= 65535)) return { ok: false, reason: 'mixer port must be 1-65535' }
  if (a.cameraPort !== undefined && !(Number.isInteger(a.cameraPort) && a.cameraPort >= 1 && a.cameraPort <= 65535)) return { ok: false, reason: 'camera port must be 1-65535' }
  const camHost = a.cameraHost?.trim()
  if (camHost !== undefined && /[\s/]/.test(camHost)) return { ok: false, reason: 'camera address must be a host name or IP, no spaces or slashes' }
  if (a.wirelessHosts) {
    const rxs: any[] = raw.wireless?.receivers ?? []
    for (const [id, h] of Object.entries(a.wirelessHosts)) {
      if (!rxs.some((r) => r?.id === id)) return { ok: false, reason: `no receiver "${id}" in the room config` }
      if (typeof h !== 'string' || /[\s/]/.test(h.trim())) return { ok: false, reason: 'receiver address must be a host name or IP, no spaces or slashes' }
    }
    for (const r of rxs) if (r && Object.hasOwn(a.wirelessHosts, r.id)) r.host = a.wirelessHosts[r.id].trim()
  }
  const obsUrl = a.obsUrl?.trim()
  if (obsUrl !== undefined && obsUrl !== '' && !/^wss?:\/\/\S+$/.test(obsUrl)) return { ok: false, reason: 'OBS address must start with ws:// or wss://' }
  const host = a.dlzHost?.trim()
  if (host !== undefined && /[\s/]/.test(host)) return { ok: false, reason: 'mixer address must be a host name or IP, no spaces or slashes' }
  if (host !== undefined) raw.dlz = { ...raw.dlz, host }
  if (a.dlzPort !== undefined) raw.dlz = { ...raw.dlz, port: a.dlzPort }
  if (Array.isArray(raw.cameras) && raw.cameras.length) { // several cameras: the address boxes edit the first
    if (camHost !== undefined) raw.cameras[0] = { ...raw.cameras[0], host: camHost }
    if (a.cameraPort !== undefined) raw.cameras[0] = { ...raw.cameras[0], port: a.cameraPort }
  } else {
    if (camHost !== undefined) raw.camera = { ...raw.camera, host: camHost }
    if (a.cameraPort !== undefined) raw.camera = { ...raw.camera, port: a.cameraPort }
  }
  if (obsUrl !== undefined) raw.obs = { ...raw.obs, url: obsUrl }
  if (a.companionUrl !== undefined) raw.companion = { ...raw.companion, url: a.companionUrl.trim() }
  try {
    writeFileSync(path + '.tmp', JSON.stringify(raw, null, 2) + '\n')
    renameSync(path + '.tmp', path)
  } catch (e) {
    return { ok: false, reason: (e as Error).message }
  }
  return { ok: true }
}


/** Replace the camera list in room.json (Setup > Cameras). A blank password keeps the one already saved. Applied on the next start. */
export function saveCameras(path: string, list: unknown, knownDrivers: string[]): { ok: true } | { ok: false; reason: string } {
  if (!Array.isArray(list) || list.length < 1 || list.length > MAX_CAMERAS) return { ok: false, reason: `give 1 to ${MAX_CAMERAS} cameras` }
  let raw: Record<string, any> = {}
  try { raw = JSON.parse(readFileSync(path, 'utf8')) } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return { ok: false, reason: `room config is not valid JSON: ${(e as Error).message}` } }
  const old: any[] = Array.isArray(raw.cameras) && raw.cameras.length ? raw.cameras : raw.camera ? [{ id: 'cam1', ...raw.camera }] : []
  const out: Array<Record<string, unknown>> = []
  const seen = new Set<string>()
  for (const r of list as Array<Record<string, unknown>>) {
    const id = typeof r?.id === 'string' ? r.id.trim() : ''
    if (!/^[a-z0-9_-]{1,20}$/i.test(id)) return { ok: false, reason: `camera name "${id}" is not allowed: use letters, digits, - and _ (up to 20)` }
    if (seen.has(id.toLowerCase())) return { ok: false, reason: `two cameras are called "${id}"` }
    seen.add(id.toLowerCase())
    const host = typeof r.host === 'string' ? r.host.trim() : ''
    if (/[\s/]/.test(host)) return { ok: false, reason: `address of "${id}" must be a host name or IP, no spaces or slashes` }
    const port = Number(r.port)
    if (!(Number.isInteger(port) && port >= 1 && port <= 65535)) return { ok: false, reason: `port of "${id}" must be 1-65535` }
    const presets = Number(r.presets)
    if (!(Number.isInteger(presets) && presets >= 1 && presets <= 255)) return { ok: false, reason: `presets of "${id}" must be 1-255` }
    const driver = typeof r.driver === 'string' ? r.driver.trim() : ''
    if (!knownDrivers.includes(driver)) return { ok: false, reason: `"${id}": unknown make "${driver}"` }
    const before = old.find((o) => o?.id === id) ?? (old.length === 1 && list.length === 1 ? old[0] : undefined)
    const pw = typeof r.password === 'string' && r.password !== '' ? r.password : String(before?.password ?? '')
    out.push({ ...(before ?? {}), id, label: String(r.label ?? id).trim().slice(0, 60) || id, obsSource: String(r.obsSource ?? '').trim().slice(0, 100) || String(r.label ?? id), driver, host, port, username: String(r.username ?? before?.username ?? 'admin').slice(0, 60), password: pw, presets })
  }
  raw.cameras = out
  delete raw.camera
  try { writeFileSync(path + '.tmp', JSON.stringify(raw, null, 2) + '\n'); renameSync(path + '.tmp', path) } catch (e) { return { ok: false, reason: (e as Error).message } }
  return { ok: true }
}

/** Save the mixer make, address and channel map in room.json (Setup > Mixer). Applied on the next start. */
export function saveMixer(
  path: string,
  e: { driver?: unknown; host?: unknown; port?: unknown; map?: unknown },
  makes: Array<{ id: string; map?: { valid(ch: string): boolean } }>,
): { ok: true } | { ok: false; reason: string } {
  const make = makes.find((m) => m.id === e.driver)
  if (!make) return { ok: false, reason: `unknown mixer make "${String(e.driver)}"` }
  const host = typeof e.host === 'string' ? e.host.trim() : ''
  if (/[\s/]/.test(host)) return { ok: false, reason: 'mixer address must be a host name or IP, no spaces or slashes' }
  const port = Number(e.port)
  if (!(Number.isInteger(port) && port >= 1 && port <= 65535)) return { ok: false, reason: 'mixer port must be 1-65535' }
  let map: Record<string, string> | undefined
  if (make.map) {
    if (!e.map || typeof e.map !== 'object' || Array.isArray(e.map)) return { ok: false, reason: 'give the channel map' }
    map = {}
    for (const [k, v] of Object.entries(e.map as Record<string, unknown>)) {
      if (!/^(i\.[0-3]|p\.[0-2]|s|m)$/.test(k)) return { ok: false, reason: `"${k}" is not a channel of ours` }
      if (v === '' || v == null) continue // not used
      if (typeof v !== 'string' || !make.map.valid(v)) return { ok: false, reason: `"${String(v)}" is not a channel this console has (for ${k})` }
      map[k] = v
    }
    const used = Object.values(map)
    const dup = used.find((c, i) => used.indexOf(c) !== i)
    if (dup) return { ok: false, reason: `${dup} is used for two things` }
    if (!Object.keys(map).length) return { ok: false, reason: 'map at least one channel' }
  }
  let raw: Record<string, any> = {}
  try { raw = JSON.parse(readFileSync(path, 'utf8')) } catch (er) { if ((er as NodeJS.ErrnoException).code !== 'ENOENT') return { ok: false, reason: `room config is not valid JSON: ${(er as Error).message}` } }
  const dlz: Record<string, unknown> = { ...raw.dlz, driver: make.id, host, port }
  if (map) dlz.map = map; else delete dlz.map
  raw.dlz = dlz
  try { writeFileSync(path + '.tmp', JSON.stringify(raw, null, 2) + '\n'); renameSync(path + '.tmp', path) } catch (er) { return { ok: false, reason: (er as Error).message } }
  return { ok: true }
}

/** Replace the wireless receiver list in room.json (Setup > Wireless receivers). Applied on the next start. */
export function saveReceivers(path: string, list: unknown, knownDrivers: string[]): { ok: true } | { ok: false; reason: string } {
  if (!Array.isArray(list) || list.length > 24) return { ok: false, reason: 'give a list of at most 24 receivers' }
  const out: ReceiverDef[] = []
  const seen = new Set<string>()
  for (const r of list as Array<Record<string, unknown>>) {
    const id = typeof r?.id === 'string' ? r.id.trim() : ''
    if (!/^[a-z0-9_-]{1,20}$/i.test(id)) return { ok: false, reason: `receiver name "${id}" is not allowed: use letters, digits, - and _ (up to 20)` }
    if (seen.has(id.toLowerCase())) return { ok: false, reason: `two receivers are called "${id}"` }
    seen.add(id.toLowerCase())
    const host = typeof r.host === 'string' ? r.host.trim() : ''
    if (/[\s/]/.test(host)) return { ok: false, reason: `address of "${id}" must be a host name or IP, no spaces or slashes` }
    const port = Number(r.port)
    if (!(Number.isInteger(port) && port >= 1 && port <= 65535)) return { ok: false, reason: `port of "${id}" must be 1-65535` }
    const channels = Number(r.channels)
    if (!(Number.isInteger(channels) && channels >= 1 && channels <= 8)) return { ok: false, reason: `channels of "${id}" must be 1-8` }
    const driver = typeof r.driver === 'string' ? r.driver.trim() : ''
    if (!knownDrivers.includes(driver)) return { ok: false, reason: `"${id}": unknown make "${driver}"` }
    out.push({ id, label: String(r.label ?? id).trim().slice(0, 60) || id, host, port, channels, driver })
  }
  let raw: Record<string, any> = {}
  try { raw = JSON.parse(readFileSync(path, 'utf8')) } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return { ok: false, reason: `room config is not valid JSON: ${(e as Error).message}` } }
  raw.wireless = { ...raw.wireless, receivers: out }
  try { writeFileSync(path + '.tmp', JSON.stringify(raw, null, 2) + '\n'); renameSync(path + '.tmp', path) } catch (e) { return { ok: false, reason: (e as Error).message } }
  return { ok: true }
}

/** Remember which scene goes to Zoom/Teams and what the Zoom window source is called (written to room.json; the caller updates the live config). */
export function saveZoomFeed(path: string, a: { scene: string; source: string }): { ok: true } | { ok: false; reason: string } {
  let raw: Record<string, any> = {}
  try { raw = JSON.parse(readFileSync(path, 'utf8')) } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return { ok: false, reason: `room config is not valid JSON: ${(e as Error).message}` } }
  const vc = (raw.outputs ?? []).find((o: any) => o?.kind === 'virtualcam')
  if (!vc) return { ok: false, reason: 'no Zoom / Teams (virtual camera) output in the room config' }
  if (a.scene) vc.showsScene = a.scene; else delete vc.showsScene
  if (a.source) raw.zoomSource = a.source; else delete raw.zoomSource
  try { writeFileSync(path + '.tmp', JSON.stringify(raw, null, 2) + '\n'); renameSync(path + '.tmp', path) } catch (e) { return { ok: false, reason: (e as Error).message } }
  return { ok: true }
}
