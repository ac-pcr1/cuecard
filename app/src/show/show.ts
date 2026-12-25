/**
 * Run of show: an ordered list of steps the operator walks through with Next.
 * Each step can switch the OBS program scene, load presenter settings onto mics, load an
 * auto-mix profile, fire mixer cues (pads, snapshots, FX, mutes, player, recorder) and press
 * Companion buttons (Companion modes set camera presets and so on).
 * Rehearsal walks the same steps and fires nothing.
 */
import { EventEmitter } from 'node:events'
import { existsSync, readdirSync, writeFileSync, mkdirSync, renameSync } from 'node:fs'
import { readText } from '../json.js'
import { join } from 'node:path'
import type { CompanionPress, RoomConfig } from '../room/config.js'
import { parseCue, describeCue, type Cue } from '../room/cues.js'
import type { ShowHistory } from './history.js'
import type { ShowRecorder } from './recorder.js'

export type Step = {
  id: string
  title: string
  notes?: string
  scene?: string
  /** Camera preset to recall right after the OBS scene (1-based). */
  camera?: number
  /** which camera the preset is on (default: the first) */
  cameraId?: string
  /** How fast the camera travels to `camera` (0-5): slow (1-2) when it is live, fast (4-5) in the dark. Unset = the camera's own setting. */
  cameraSpeed?: number
  profile?: string
  /** Presenter profile per mic, e.g. {"i.0": "Dana"}. */
  presenters?: Record<string, string>
  /** Mixer cues, one per line (see room/cues.ts). */
  cues?: string[]
  companion?: CompanionPress[]
  /** Planned length; drives the presenter countdown. */
  durationMin?: number
  /** Output ids expected live during this step (preflight warns if not). */
  needs?: string[]
  /** Shown to viewers on the /countdown page (e.g. "Thank you for attending"). */
  message?: string
  /** When this step's time runs out, stop all live outputs cleanly (a closing step). Needs durationMin. Can be cancelled by the operator. */
  stopAfter?: boolean
  /** The step runs (scene, outputs) but its clock waits until the operator presses Start clock. */
  holdClock?: boolean
}
export type Show = {
  name: string
  steps: Step[]
  /** Outputs every step expects live, unless the step lists its own `needs`. */
  outputs?: string[]
  /** The step that starts the viewer countdown (its message is shown); the first step if unset. */
  countdownStep?: string
  /** Audio mix profile for the whole show, loaded when the show starts. */
  profile?: string
  /** Start the needed outputs that are not live when a step begins. Never stops one. Off unless set. */
  autoStart?: boolean
  /** Use OBS Studio Mode: the next step's scene waits in preview and Next takes it to program. Default on. */
  previewFirst?: boolean
}
export type Check = { label: string; result: 'ok' | 'warn' | 'fail'; detail?: string; /** shorter text for Advanced mode */ short?: string }
export type Preflight = { light: 'green' | 'amber' | 'red'; checks: Check[] }
export type Fired = { what: string; ok: boolean; reason?: string }
/** One thing a step sends. `mic` is set when it mutes or unmutes that channel. */
type Item = { what: string; run: () => Promise<{ ok: boolean; reason?: string }>; mic?: string }

/** What the runner needs from the rest of the app. Kept small so it can be tested alone. */
export interface ShowDeps {
  room: RoomConfig
  mixerReady(): boolean
  metersArriving(): boolean
  obsConnected(): boolean
  obsScenes(): string[]
  /** Non-empty when the scene sent to Zoom/Teams contains the Zoom window. */
  zoomLoop?(): string
  outputLive(id: string): boolean
  profileExists(name: string): boolean
  presenterExists(name: string): boolean
  loadPresenter(name: string, ch: string): { ok: boolean; reason?: string }
  runCue(cue: Cue): Promise<{ ok: boolean; reason?: string }>
  companionConfigured(): boolean
  cameraStatus(id?: string): string
  cameraPresets(id?: string): number
  /** Optional: is there a camera with this name? (single-camera setups may leave it out) */
  cameraKnown?(id: string): boolean
  setScene(name: string): Promise<{ ok: boolean; reason?: string }>
  /** Studio Mode: put a scene in OBS preview / take a scene to program through the transition. */
  stageScene?(name: string): Promise<{ ok: boolean; reason?: string }>
  takeScene?(name: string): Promise<{ ok: boolean; reason?: string }>
  loadProfile(name: string): Promise<{ ok: boolean; reason?: string }>
  startOutput(id: string): Promise<{ ok: boolean; reason?: string }>
  press(p: CompanionPress): Promise<{ ok: boolean; reason?: string }>
  muteMic(ch: string): { ok: boolean; reason?: string }
  /** Optional: is the mic muted on the mixer right now? null when the mixer has not said. */
  micMuted?(ch: string): boolean | null
  autoMixOff(): void
  /** Optional: stop timed fades (SAFE does). */
  stopFades?(): void
  /** Optional: needed for "Resume" after SAFE. */
  unmuteMic?(ch: string): { ok: boolean; reason?: string }
  autoMixOn?(): void | { ok: boolean; reason?: string }
  autoMixIsOn?(): boolean
  /** Clean end-of-show stop of every live output (optional; used by stopAfter steps). */
  stopOutputs?(): Promise<unknown>
  log(m: string): void
}

const clean = (s: unknown, max: number) => String(s ?? '').slice(0, max)

/** A run older than this is a finished show, not one to pick up again after a restart. */
const RESUME_WINDOW_MS = 6 * 60 * 60 * 1000

export function validateShow(raw: any): Show {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.steps)) throw new Error('show needs a steps list')
  if (raw.steps.length > 200) throw new Error('too many steps')
  // Outputs are a whole-show setting. Older shows had per-step lists: fold them into the show's list and drop them.
  const showOutputs: string[] = Array.isArray(raw.outputs) ? raw.outputs.map((n: unknown) => clean(n, 40)).filter(Boolean) : []
  for (const st of raw.steps) if (Array.isArray(st?.needs)) for (const n of st.needs) { const id = clean(n, 40); if (id && !showOutputs.includes(id)) showOutputs.push(id) }
  // The mix profile is a whole-show setting too: an older show's first per-step profile becomes the show's.
  const okProfile = (p: unknown) => (typeof p === 'string' && /^[a-z0-9_-]{1,40}$/i.test(p) ? p : undefined)
  const showProfile = okProfile(raw.profile) ?? raw.steps.map((st: any) => okProfile(st?.profile)).find(Boolean)
  return {
    name: clean(raw.name || 'Show', 80),
    profile: showProfile,
    countdownStep: clean(raw.countdownStep, 40).trim() || undefined,
    outputs: showOutputs.slice(0, 8),
    autoStart: raw.autoStart === true,
    previewFirst: raw.previewFirst !== false,
    steps: raw.steps.map((s: any, i: number) => ({
      id: clean(s.id || `s${Date.now().toString(36)}${i}`, 40),
      title: clean(s.title || `Step ${i + 1}`, 80),
      notes: clean(s.notes, 2000) || undefined,
      scene: clean(s.scene, 80) || undefined,
      camera: Number.isInteger(Number(s.camera)) && s.camera !== null && s.camera !== '' && Number(s.camera) >= 1 && Number(s.camera) <= 255 ? Number(s.camera) : undefined,
      cameraId: clean(s.cameraId, 20) || undefined,
      cameraSpeed: s.cameraSpeed !== null && s.cameraSpeed !== '' && s.cameraSpeed !== undefined && Number.isInteger(Number(s.cameraSpeed)) && Number(s.cameraSpeed) >= 0 && Number(s.cameraSpeed) <= 5 ? Number(s.cameraSpeed) : undefined,
      presenters: s.presenters && typeof s.presenters === 'object' && !Array.isArray(s.presenters)
        ? Object.fromEntries(Object.entries(s.presenters).filter(([ch, n]) => /^i\.[0-3]$/.test(ch) && typeof n === 'string' && n.trim()).map(([ch, n]) => [ch, clean(n, 40)]))
        : undefined,
      cues: Array.isArray(s.cues) ? s.cues.map((c: unknown) => clean(c, 120).trim()).filter(Boolean).slice(0, 30) : undefined,
      companion: Array.isArray(s.companion)
        ? s.companion.filter((p: any) => [p?.page, p?.row, p?.col].every((n) => Number.isInteger(n) && n >= 0)).slice(0, 16).map((p: any) => ({ page: p.page, row: p.row, col: p.col }))
        : undefined,
      durationMin: Number.isFinite(+s.durationMin) && +s.durationMin > 0 ? Math.min(600, +s.durationMin) : undefined,
      message: clean(s.message, 200).trim() || undefined,
      stopAfter: s.stopAfter === true ? true : undefined,
      holdClock: s.holdClock === true ? true : undefined,
    })),
  }
}

export class ShowRunner extends EventEmitter<{ changed: [] }> {
  show: Show = { name: 'Empty', steps: [] }
  index = 0
  stepStartedAt = Date.now()
  rehearsal = false
  safeAt: number | null = null
  /** Run one cue line now, outside any step (the step editor's Test button). Goes through the same guard as a step's cues. */
  async testCue(line: string): Promise<{ ok: boolean; reason?: string; described?: string }> {
    const c = parseCue(String(line ?? '').slice(0, 200))
    if (typeof c === 'string') return { ok: false, reason: c }
    // Test now always fires at once: the delay only applies when a show runs the step
    const { afterMs: _delay, ...now } = c
    const r = await this.deps.runCue(now as Cue)
    return { ...r, described: describeCue(now as Cue) }
  }
  /** Logs what happens during a run (set by the room). */
  recorder?: ShowRecorder
  private safeAutoWasOn = false
  private safeMuted: string[] = []
  /** Mics SAFE was asked to mute while the mixer had not said whether they already were. */
  private safeUnknown: string[] = []
  /** Counts SAFE presses, so work started before one can tell it happened. */
  private safeCount = 0
  /** Set while a step's cues are being sent. */
  private sending: { gen: number; since: number } | null = null
  /** What the current step tried to send and could not. Kept until the next step, for "Send again". */
  private failed: Item[] = []
  private resending: Item[] | null = null
  /** How long a step may take to send before another press is allowed to take over from it. */
  takeOverMs = 5000
  /** False until a step has been run: the first step is shown as ready, its clock not running, nothing fired. */
  started = false
  /** False while a hold-clock step waits for Start clock. */
  clockRunning = true
  lastFired: Fired[] = []
  /** Set when a restart picked the show up mid-run; cleared by the next step. */
  resumed = false
  /** The step run (index:start time) whose automatic stop has fired or was cancelled. */
  private stopHandled = ''
  private stopTimer: NodeJS.Timeout | null = null

  constructor(private deps: ShowDeps, private dir: string) {
    super()
    mkdirSync(join(dir, 'templates'), { recursive: true })
    const cur = join(dir, 'current.json')
    let loaded = false
    if (existsSync(cur)) {
      try { this.show = validateShow(JSON.parse(readText(cur))); loaded = true }
      catch (e) { // a half-written or hand-edited file must not stop the app from starting
        const aside = `${cur}.damaged-${Date.now()}`
        renameSync(cur, aside)
        this.deps.log(`the current show could not be read (${(e as Error).message}); kept as ${aside}, starting from a template`)
      }
    }
    if (!loaded && this.templates().length) this.loadTemplate(this.templates()[0])
    else if (loaded) this.restoreRun()
    this.stopTimer = setInterval(() => void this.stopTick(), 1000)
    this.stopTimer.unref?.()
  }

  private get runFile() { return join(this.dir, 'run.json') }

  /** Where the run is, so a restart (crash, update, power) does not put a live show back at step 1. */
  private saveRun() {
    const run = { at: Date.now(), started: this.started, step: this.show.steps[this.index]?.id, stepStartedAt: this.stepStartedAt, clockRunning: this.clockRunning, rehearsal: this.rehearsal, safeAt: this.safeAt, safeMuted: this.safeMuted, safeUnknown: this.safeUnknown, safeAutoWasOn: this.safeAutoWasOn }
    try {
      writeFileSync(this.runFile + '.tmp', JSON.stringify(run))
      renameSync(this.runFile + '.tmp', this.runFile)
    } catch (e) { this.deps.log(`could not note the show position: ${(e as Error).message}`) }
  }

  /** Puts the position back. Fires nothing: the mixer, OBS and camera are left as they are. */
  private restoreRun() {
    let r: any
    try { r = JSON.parse(readText(this.runFile)) } catch { return } // none yet, or unreadable: start at the top
    if (!(Date.now() - r?.at < RESUME_WINDOW_MS)) return
    if (r.rehearsal === true) this.rehearsal = true
    this.safeMuted = Array.isArray(r.safeMuted) ? r.safeMuted.map(String) : []
    this.safeUnknown = Array.isArray(r.safeUnknown) ? r.safeUnknown.map(String) : []
    this.safeAutoWasOn = r.safeAutoWasOn === true
    const i = this.show.steps.findIndex((s) => s.id === r.step)
    if (r.started !== true || i < 0) return
    this.index = i
    this.started = true
    this.resumed = true
    this.clockRunning = r.clockRunning !== false
    this.stepStartedAt = Number(r.stepStartedAt) || Date.now()
    this.safeAt = Number(r.safeAt) || null
    this.stopHandled = this.stopKey() // a restart must never stop live outputs on its own
    this.deps.log(`picked the show up at step ${i + 1} "${this.show.steps[i].title}" after a restart; nothing was sent`)
  }

  /** Back to the top, nothing run. Fires nothing. */
  reset() {
    this.endRun() // mics SAFE left muted are still muted, so that note stays
    this.index = 0
    this.started = false
    this.resumed = false
    this.clockRunning = true
    this.safeAt = null
    this.lastFired = []
    this.stepStartedAt = Date.now()
    this.saveRun()
    this.deps.log('show set back to the top; nothing was sent')
    this.emit('changed')
  }

  private stopKey() { return `${this.index}:${this.stepStartedAt}` }

  /** When the current step will stop the outputs by itself, or null. */
  stopAt(): number | null {
    const s = this.show.steps[this.index]
    if (!this.started || !this.clockRunning || !s?.stopAfter || !s.durationMin || this.rehearsal || this.stopHandled === this.stopKey()) return null
    return this.stepStartedAt + s.durationMin * 60000
  }

  /** Starts the current step's clock (for steps set to wait for the operator). */
  startClock() {
    if (!this.started || this.clockRunning) return
    this.clockRunning = true
    this.stepStartedAt = Date.now()
    this.saveRun()
    this.deps.log('step clock started')
    this.emit('changed')
  }

  cancelStop() { this.stopHandled = this.stopKey(); this.deps.log('automatic stop cancelled'); this.emit('changed') }

  private async stopTick() {
    const at = this.stopAt()
    if (at === null || Date.now() < at) return
    this.stopHandled = this.stopKey()
    this.deps.log('closing step ended: stopping all live outputs')
    const r = await (this.deps.stopOutputs?.() ?? Promise.resolve(null)).catch((e) => ({ ok: false, error: String(e) }))
    this.lastFired = [{ what: 'Stop all live outputs', ok: !!r && (r as { ok?: boolean }).ok !== false, reason: r ? undefined : 'not available' }]
    this.emit('changed')
  }

  templates(): string[] {
    return readdirSync(join(this.dir, 'templates')).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort()
  }

  loadTemplate(name: string) {
    if (!/^[a-z0-9_-]{1,40}$/i.test(name)) throw new Error('bad template name')
    this.setShow(validateShow(JSON.parse(readText(join(this.dir, 'templates', `${name}.json`)))))
  }

  /** Set by the room: what shows were saved, edited or run (optional). */
  history?: ShowHistory

  private slug(name: string) { return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) }

  /** Shows someone saved with "Save as" (templates stay untouched). */
  saved(): string[] {
    const d = join(this.dir, 'saved')
    return existsSync(d) ? readdirSync(d).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort() : []
  }

  loadSaved(slug: string) {
    if (!/^[a-z0-9_-]{1,40}$/i.test(slug)) throw new Error('bad show name')
    this.setShow(validateShow(JSON.parse(readText(join(this.dir, 'saved', `${slug}.json`)))))
  }

  /** Save a copy under its own name and make it the current show. Refuses names that belong to a template. */
  saveAs(show: Show, name: string): { ok: boolean; reason?: string; slug?: string } {
    const clean = name.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 60)
    const slug = this.slug(clean)
    if (!slug) return { ok: false, reason: 'give the show a name' }
    if (this.templates().map((t) => t.toLowerCase()).includes(slug)) return { ok: false, reason: `"${clean}" is a template name. Pick a different name so the template stays as it is.` }
    const v = validateShow({ ...show, name: clean })
    mkdirSync(join(this.dir, 'saved'), { recursive: true })
    writeFileSync(join(this.dir, 'saved', `${slug}.json`), JSON.stringify(v, null, 2))
    this.setShow(v)
    this.history?.record('saved', v)
    return { ok: true, slug }
  }

  /** A file to keep: the current show, or every saved show in one bundle. Plain JSON, safe to archive and re-import. */
  exportCurrent() { return { format: 'cue-card-show', version: 1, exportedAt: new Date().toISOString(), show: this.show } }
  exportAll() {
    const shows = this.saved().map((s) => { try { return validateShow(JSON.parse(readText(join(this.dir, 'saved', `${s}.json`)))) } catch { return null } }).filter((x): x is Show => !!x)
    if (!shows.length) shows.push(this.show)
    return { format: 'cue-card-shows', version: 1, exportedAt: new Date().toISOString(), shows }
  }

  /**
   * Read an exported file (one show, a bundle, or a bare show) and save each show under My shows.
   * Templates are never overwritten (a clash is skipped with a reason). Existing saved shows with the same name ARE replaced.
   * A single show also becomes the current show.
   */
  importShows(data: unknown): { ok: boolean; reason?: string; imported: string[]; replaced: string[]; skipped: Array<{ name: string; reason: string }> } {
    const out: { ok: boolean; reason?: string; imported: string[]; replaced: string[]; skipped: Array<{ name: string; reason: string }> } = { ok: true, imported: [] as string[], replaced: [] as string[], skipped: [] as Array<{ name: string; reason: string }> }
    const d = data as { format?: string; shows?: unknown[]; show?: unknown; name?: unknown; steps?: unknown }
    const list: unknown[] = Array.isArray(d?.shows) ? d.shows : d?.show ? [d.show] : d?.steps ? [d] : []
    if (!list.length) return { ...out, ok: false, reason: 'that file does not look like an exported show' }
    if (list.length > 100) return { ...out, ok: false, reason: 'too many shows in one file (limit 100)' }
    const exists = new Set(this.saved())
    let last: Show | null = null
    for (const raw of list) {
      const nm = String((raw as { name?: unknown })?.name ?? 'Untitled').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 60)
      try {
        const slug = this.slug(nm)
        if (!slug) { out.skipped.push({ name: nm, reason: 'no name' }); continue }
        if (this.templates().map((t) => t.toLowerCase()).includes(slug)) { out.skipped.push({ name: nm, reason: 'same name as a template' }); continue }
        const v = validateShow({ ...(raw as object), name: nm })
        mkdirSync(join(this.dir, 'saved'), { recursive: true })
        writeFileSync(join(this.dir, 'saved', `${slug}.json`), JSON.stringify(v, null, 2))
        ;(exists.has(slug) ? out.replaced : out.imported).push(nm); last = v
        this.history?.record('imported', v)
      } catch (e) { out.skipped.push({ name: nm, reason: (e as Error).message }) }
    }
    if (list.length === 1 && last) this.setShow(last)
    if (!out.imported.length && !out.replaced.length) out.ok = false, out.reason = out.skipped[0]?.reason ?? 'nothing to import'
    return out
  }

  setShow(show: Show) {
    const keepId = this.show.steps[this.index]?.id
    this.show = validateShow(show)
    const i = this.show.steps.findIndex((s) => s.id === keepId)
    if (i >= 0) this.index = i
    else { this.index = 0; this.stepStartedAt = Date.now(); this.started = false; this.clockRunning = true }
    const cur = join(this.dir, 'current.json')
    writeFileSync(cur + '.tmp', JSON.stringify(this.show, null, 2)) // whole file or nothing, even if the power goes
    renameSync(cur + '.tmp', cur)
    this.saveRun()
    this.emit('changed')
  }

  setRehearsal(on: boolean) {
    this.rehearsal = on
    this.saveRun()
    this.deps.log(`rehearsal ${on ? 'ON: steps fire nothing' : 'off'}`)
    this.emit('changed')
  }

  preflight(step: Step | undefined): Preflight {
    const d = this.deps
    const checks: Check[] = []
    if (!step) return { light: 'red', checks: [{ label: 'No step', result: 'fail' }] }
    checks.push(d.mixerReady() ? { label: 'Mixer', result: 'ok' } : { label: 'Mixer', result: 'fail', detail: 'not connected' })
    checks.push(d.metersArriving() ? { label: 'Mic meters', result: 'ok' } : { label: 'Mic meters', result: 'warn', detail: 'no meters arriving' })
    if (step.scene) {
      if (!d.obsConnected()) checks.push({ label: `Scene "${step.scene}"`, result: 'fail', detail: 'OBS not connected' })
      else if (!d.obsScenes().includes(step.scene)) checks.push({ label: `Scene "${step.scene}"`, result: 'fail', detail: 'not in OBS' })
      else checks.push({ label: `Scene "${step.scene}"`, result: 'ok' })
    }
    if (step.camera) {
      checks.push({ label: `Camera${step.cameraId ? ' ' + step.cameraId : ''} preset ${step.camera}`, result: 'ok' })
      this.cameraChecks(checks, step.camera, step.cameraId)
    }
    if (this.show.profile && step === this.show.steps[0])
      checks.push(d.profileExists(this.show.profile) ? { label: `Mix profile "${this.show.profile}"`, result: 'ok' } : { label: `Mix profile "${this.show.profile}"`, result: 'fail', detail: 'file missing' })
    for (const [ch, name] of Object.entries(step.presenters ?? {}))
      checks.push(d.presenterExists(name) ? { label: `${name} on ${ch}`, result: 'ok' } : { label: `${name} on ${ch}`, result: 'fail', detail: 'no saved presenter by that name', short: 'no such presenter' })
    ;(step.cues ?? []).forEach((line, i) => {
      const c = parseCue(line)
      checks.push(typeof c === 'string' ? { label: `Cue ${i + 1} "${line}"`, result: 'fail', detail: c } : { label: `Cue: ${describeCue(c)}`, result: 'ok' })
      if (typeof c !== 'string' && c.kind === 'cam') this.cameraChecks(checks, c.action === 'preset' ? c.n : null, c.cam)
    })
    if (step.companion?.length)
      checks.push(d.companionConfigured() ? { label: 'Companion', result: 'ok' } : { label: 'Companion', result: 'warn', detail: 'not set: button presses will be skipped', short: 'not set; presses skipped' })
    for (const id of this.needs(step)) {
      const o = d.room.outputs.find((x) => x.id === id)
      const label = o?.label ?? id
      if (!o) checks.push({ label, result: 'warn', detail: 'unknown output' })
      else if (o.kind === 'virtualcam' && d.zoomLoop?.()) checks.push({ label, result: 'warn', detail: 'Zoom/Teams window is in the scene sent to it: participants would see themselves', short: 'Zoom loop: window is in the scene' })
      else if (d.outputLive(id)) checks.push({ label, result: 'ok', detail: 'active' })
      else if (o.kind === 'manual') checks.push({ label, result: 'warn', detail: 'not monitored here' })
      else if (this.show.autoStart) checks.push({ label, result: 'ok', detail: 'will start when this step begins', short: 'auto-start' })
      else checks.push({ label, result: 'warn', detail: 'not live' })
    }
    const light = checks.some((c) => c.result === 'fail') ? 'red' : checks.some((c) => c.result === 'warn') ? 'amber' : 'green'
    return { light, checks }
  }

  /** A step's own list wins (even an empty one); otherwise the show's outputs apply. */
  private needs(step: Step): string[] {
    return step.needs ?? this.show.outputs ?? []
  }

  /** Adds a failing check if the camera is down or the preset doesn't exist. */
  private cameraChecks(checks: Check[], preset: number | null, id?: string) {
    const d = this.deps
    const name = id ? `Camera ${id}` : 'Camera'
    if (id && d.cameraKnown && !d.cameraKnown(id)) { checks.push({ label: name, result: 'fail', detail: `no camera called "${id}"` }); return }
    if (d.cameraStatus(id) !== 'connected') checks.push({ label: name, result: 'fail', detail: 'camera not connected' })
    else if (preset !== null && preset > d.cameraPresets(id)) checks.push({ label: name, result: 'fail', detail: `preset ${preset} is beyond the camera's ${d.cameraPresets(id)} presets` })
  }

  async next() {
    return this.goTo(this.started ? this.index + 1 : this.index)
  }

  async back() {
    if (!this.started) return { ok: false, reason: 'the show has not started' }
    return this.goTo(this.index - 1)
  }

  /** Drops whatever has not been sent yet: the rest of a step still going out, and cues waiting on "after". */
  cancelCues() {
    this.cueGen++
    this.sending = null
  }

  /** The show is over, or back at the top: nothing left from it may be sent. */
  endRun() {
    this.cancelCues()
    this.failed = []
  }

  /** Mics that SAFE muted and that are still muted now that SAFE is over (Next does not unmute them). */
  private leftMuted(): string[] {
    return this.safeAt !== null ? [] : this.safeMuted.filter((ch) => this.deps.micMuted?.(ch) !== false)
  }

  /** A mic was unmuted (desk, page or a cue): it is no longer SAFE's to put back. */
  micOpened(ch: string) {
    if (!this.safeMuted.includes(ch)) return
    this.safeMuted = this.safeMuted.filter((c) => c !== ch)
    this.safeUnknown = this.safeUnknown.filter((c) => c !== ch)
    this.saveRun()
    this.emit('changed')
  }

  /** The operator asks for the mics SAFE left muted to be opened again. Never happens on its own. */
  unmuteSafe(): { ok: boolean; reason?: string; fired?: Fired[] } {
    const d = this.deps
    if (this.safeAt !== null) return { ok: false, reason: 'SAFE is on: press Resume instead' }
    if (this.rehearsal) return { ok: false, reason: 'rehearsal is on: nothing is sent' }
    if (d.mixerReady?.() === false) return { ok: false, reason: 'mixer not connected' }
    const chs = this.leftMuted()
    if (!chs.length || !d.unmuteMic) return { ok: false, reason: 'no mics are muted by SAFE' }
    const fired: Fired[] = chs.map((ch) => ({ what: `Unmute ${ch}`, ...d.unmuteMic!(ch) }))
    this.safeMuted = chs.filter((_, i) => !fired[i]!.ok)
    this.safeUnknown = []
    const ok = fired.every((f) => f.ok)
    if (ok && this.safeAutoWasOn && d.autoMixOn) { const r = d.autoMixOn(); fired.push({ what: 'Auto-mix on', ...(r ?? { ok: true }) }) }
    if (ok) this.safeAutoWasOn = false
    this.saveRun()
    this.lastFired = fired
    this.recorder?.event('resume', { fired })
    this.emit('changed')
    return { ok, fired }
  }

  /** The operator asks for what the current step could not send. Only those go out, in the same order. */
  async sendFailed(): Promise<{ ok: boolean; reason?: string; fired?: Fired[] }> {
    if (this.safeAt !== null) return { ok: false, reason: 'SAFE is on: press Resume first' }
    if (this.rehearsal) return { ok: false, reason: 'rehearsal is on: nothing is sent' }
    const list = this.failed
    if (this.sending || this.resending === list) return { ok: false, reason: 'Still being sent. Press again in a moment.' }
    if (!list.length) return { ok: false, reason: 'nothing to send again' }
    const gen = this.cueGen
    const sending = { gen, since: Date.now() }
    this.sending = sending
    this.resending = list
    const fired: Fired[] = []
    try {
      for (const item of [...list]) {
        if (gen !== this.cueGen) break
        const f = await this.send(item)
        fired.push({ ...f, what: `Sent again: ${f.what}` })
        if (f.ok) list.splice(list.indexOf(item), 1)
      }
    } finally {
      if (this.sending === sending) this.sending = null
      if (this.resending === list) this.resending = null
    }
    this.recorder?.event('step', { index: this.index, title: this.show.steps[this.index]?.title, fired })
    if (gen === this.cueGen) this.lastFired = fired
    this.emit('changed')
    return { ok: fired.every((f) => f.ok), fired }
  }

  private async send(item: Item): Promise<Fired> {
    const d = this.deps
    const safes = this.safeCount
    const r = await item.run().catch((e) => ({ ok: false, reason: (e as Error).message }))
    // a scene change that was already on its way can land after SAFE's: put the safe scene back
    if (safes !== this.safeCount && item.what.startsWith('OBS scene ') && this.safeAt !== null && d.room.safe.obsScene) await d.setScene(d.room.safe.obsScene)
    // a cue that mutes or unmutes a mic takes it over from SAFE
    else if (r.ok && item.mic && safes === this.safeCount) this.micOpened(item.mic)
    return { what: item.what, ok: r.ok, reason: r.reason }
  }

  /** A timed fade was cut short (the mixer dropped): say so, and let "Send again" run it once more. */
  fadeStopped(key: string, reason: string) {
    const step = this.show.steps[this.index]
    const cue = (step?.cues ?? []).map(parseCue).find((c): c is Cue => typeof c !== 'string' && c.kind === 'fade' && c.key === key)
    if (cue && this.started) {
      const { afterMs: _delay, ...now } = cue
      const what = `Cue: ${describeCue(now as Cue)}`
      if (!this.failed.some((i) => i.what === what)) this.failed.push({ what, run: () => this.deps.runCue(now as Cue) })
    }
    this.report({ what: `Fade ${key.replace('.mix', '')} stopped part way`, ok: false, reason })
  }

  /** Something that happened outside a press, shown with the last step's results. */
  report(f: Fired) {
    this.lastFired = [...this.lastFired, f]
    this.recorder?.event('cue', f)
    this.emit('changed')
  }

  /**
   * The mixer is connected again. Nothing from the run is sent, with one exception: while SAFE is on, any mic it
   * should have muted that is still open (the mute never arrived, or the mixer restarted) is muted now.
   */
  mixerBack() {
    if (this.safeAt === null || this.rehearsal) return
    const d = this.deps
    const out: Fired[] = []
    for (const ch of [...this.safeMuted]) {
      if (d.micMuted?.(ch) === true) {
        // muted already, and SAFE never knew how it was before: leave it to whoever muted it
        if (this.safeUnknown.includes(ch)) this.safeMuted = this.safeMuted.filter((c) => c !== ch)
        continue
      }
      out.push({ what: `Mute ${ch} (mixer is back, SAFE is on)`, ...d.muteMic(ch) })
    }
    this.safeUnknown = []
    this.saveRun()
    if (!out.length) return
    d.log(`SAFE after reconnect: ${out.map((f) => `${f.what} ${f.ok ? 'ok' : 'FAILED ' + f.reason}`).join('; ')}`)
    for (const f of out) this.report(f)
  }

  async goTo(i: number): Promise<{ ok: boolean; reason?: string; fired?: Fired[] }> {
    const step = this.show.steps[i]
    if (!step) return { ok: false, reason: 'no such step' }
    // a second press while cues are still going out would run two steps over each other
    if (this.sending && Date.now() - this.sending.since < this.takeOverMs) return { ok: false, reason: 'The last step is still being sent. Press again in a moment.' }
    const wasStarted = this.started
    this.index = i
    this.started = true
    this.clockRunning = !step.holdClock
    this.stepStartedAt = Date.now()
    this.safeAt = null
    this.resumed = false
    this.saveRun() // before the cues: if the app dies while firing, it comes back on this step
    if (!wasStarted && !this.rehearsal) this.history?.record('started', this.show)
    if (!wasStarted) this.recorder?.begin(this.show, this.rehearsal)
    const gen = ++this.cueGen // a new step cancels the last step's waiting cues
    const sending = { gen, since: Date.now() }
    this.sending = sending
    const failed: Item[] = []
    this.failed = failed
    let fired: Fired[]
    try { fired = await this.fire(step, wasStarted, gen, failed) }
    finally { if (this.sending === sending) this.sending = null }
    this.recorder?.event('step', { index: i, title: step.title, fired })
    // SAFE, End show, Back to the top or a later press came in while this was going out: theirs stays on screen
    if (gen === this.cueGen) {
      this.lastFired = fired
      await this.stageNext(i)
    }
    this.deps.log(`step ${i + 1} "${step.title}"${this.rehearsal ? ' (rehearsal)' : ''}`)
    this.emit('changed')
    return { ok: true, fired }
  }

  /** Studio Mode: line up the following step's scene in preview so Next just takes it. */
  private async stageNext(i: number) {
    const d = this.deps
    if (this.rehearsal || this.show.previewFirst === false || !d.stageScene) return
    const scene = this.show.steps[i + 1]?.scene
    if (!scene) return
    const r = await d.stageScene(scene).catch((e) => ({ ok: false, reason: (e as Error).message }))
    if (!r.ok) d.log(`preview: ${scene}: ${r.reason}`)
  }

  /** Delayed cues ("after 5s ..."): fire later, only if the show is still on the same step and nothing (Next, Back, SAFE, End) has moved on. */
  private cueGen = 0
  private later(c: Cue): { ok: boolean; reason?: string } {
    const gen = this.cueGen
    const failed = this.failed
    const timer = setTimeout(() => {
      if (gen !== this.cueGen || this.rehearsal) return
      this.deps.runCue(c).then((r) => { this.deps.log(`delayed cue ${describeCue(c)}: ${r.ok ? 'sent' : 'failed: ' + r.reason}`); this.recorder?.event('cue', { what: describeCue(c), ok: r.ok, reason: r.reason }); if (!r.ok) { const { afterMs: _delay, ...now } = c; failed.push({ what: `Cue: ${describeCue(now as Cue)}`, run: () => this.deps.runCue(now as Cue) }) } if (gen === this.cueGen) { this.lastFired = [...this.lastFired, { what: `Delayed cue: ${describeCue(c)}`, ok: r.ok, reason: r.reason }]; this.emit('changed') } }).catch((e) => this.deps.log(`delayed cue failed: ${(e as Error).message}`))
    }, c.afterMs)
    timer.unref?.()
    return { ok: true, reason: `in ${(c.afterMs ?? 0) / 1000}s` }
  }

  private async fire(step: Step, wasStarted: boolean, gen: number, failed: Item[]): Promise<Fired[]> {
    const d = this.deps
    const out: Fired[] = []
    const plan: Array<[string, Item['run'], string?]> = []
    const take = this.show.previewFirst !== false && d.takeScene
    if (step.scene) plan.push([`OBS scene ${step.scene}`, () => (take ? d.takeScene!(step.scene!) : d.setScene(step.scene!))])
    if (step.camera) plan.push([`Camera preset ${step.camera}`, () => d.runCue({ kind: 'cam', action: 'preset', n: step.camera!, ...(step.cameraId ? { cam: step.cameraId } : {}), ...(step.cameraSpeed !== undefined ? { speed: step.cameraSpeed } : {}) })])
    for (const [ch, name] of Object.entries(step.presenters ?? {})) plan.push([`Presenter ${name} on ${ch}`, async () => d.loadPresenter(name, ch)])
    if (this.show.profile && !wasStarted) plan.push([`Mix profile ${this.show.profile}`, () => d.loadProfile(this.show.profile!)])
    for (const line of step.cues ?? []) {
      const c = parseCue(line)
      if (typeof c === 'string') plan.push([`Cue "${line}"`, async () => ({ ok: false, reason: c })])
      else if (c.afterMs) plan.push([`Cue: ${describeCue(c)}`, async () => this.later(c)])
      else plan.push([`Cue: ${describeCue(c)}`, () => d.runCue(c), c.kind === 'set' && c.key.endsWith('.mute') ? c.key.slice(0, -5) : undefined])
    }
    for (const p of step.companion ?? []) plan.push([`Companion ${p.page}/${p.row}/${p.col}`, () => d.press(p)])
    // last, so a stream never opens on the previous scene; only ever starts, never stops
    if (this.show.autoStart)
      for (const id of this.needs(step)) {
        const o = d.room.outputs.find((x) => x.id === id)
        if (o && o.kind !== 'manual' && !d.outputLive(id)) plan.push([`Start ${o.label}`, async () => (d.outputLive(id) ? { ok: true } : d.startOutput(id))])
      }
    for (const [what, run, mic] of plan) {
      // a cue line that cannot be read will never send, so it is not offered again
      const again = !what.startsWith('Cue "')
      if (gen !== this.cueGen) { out.push({ what, ok: false, reason: 'not sent: a later press took over' }); if (again) failed.push({ what, run, mic }); continue }
      if (this.rehearsal) { out.push({ what, ok: true, reason: 'rehearsal: not sent' }); continue }
      const f = await this.send({ what, run, mic })
      out.push(f)
      if (!f.ok && again) failed.push({ what, run, mic })
    }
    return out
  }

  async safe(): Promise<Fired[]> {
    const d = this.deps
    const p = d.room.safe
    const resafe = this.safeAt !== null
    this.safeAt = Date.now()
    this.cancelCues() // SAFE cancels cues still waiting, and the rest of a step still going out
    const out: Fired[] = []
    d.stopFades?.()
    this.safeCount++
    if (this.rehearsal) {
      this.saveRun()
      out.push({ what: 'Safe', ok: true, reason: 'rehearsal: not sent' })
    } else {
      // What Resume has to put back. A second SAFE (or one after Next) must not forget what the first one changed,
      // and a mic somebody had muted before SAFE stays muted.
      const autoWasOn = !!d.autoMixIsOn?.()
      this.safeAutoWasOn = resafe || this.safeMuted.length ? this.safeAutoWasOn || autoWasOn : autoWasOn
      const still = this.safeMuted.filter((ch) => d.micMuted?.(ch) !== false)
      const muted = new Set(still)
      for (const ch of p.muteMics) {
        const before = d.micMuted?.(ch)
        if (before !== true) muted.add(ch)
        if (before === null && !this.safeUnknown.includes(ch)) this.safeUnknown.push(ch)
      }
      this.safeMuted = [...muted]
      if (p.autoMixOff) { d.autoMixOff(); out.push({ what: 'Auto-mix off', ok: true }) }
      for (const ch of p.muteMics) { const r = d.muteMic(ch); out.push({ what: `Mute ${ch}`, ...r }) }
      this.saveRun()
      if (p.obsScene) out.push({ what: `OBS scene ${p.obsScene}`, ...(await d.setScene(p.obsScene)) })
      for (const c of p.companion) out.push({ what: `Companion ${c.page}/${c.row}/${c.col}`, ...(await d.press(c)) })
    }
    d.log(`SAFE: ${out.map((f) => `${f.what} ${f.ok ? 'ok' : 'FAILED ' + f.reason}`).join('; ')}`)
    this.lastFired = out
    this.saveRun()
    this.recorder?.event('safe', { fired: out })
    this.emit('changed')
    return out
  }

  /** Leave SAFE without changing step: unmute what SAFE muted, put auto-mix back, return to this step's scene. */
  async resume(): Promise<Fired[]> {
    const d = this.deps
    const out: Fired[] = []
    if (this.safeAt === null) return out
    const step = this.show.steps[this.index]
    if (this.rehearsal) {
      out.push({ what: 'Resume', ok: true, reason: 'rehearsal: not sent' })
    } else if (d.mixerReady?.() === false && (this.safeMuted.length || this.safeAutoWasOn)) {
      // ending SAFE now would forget what it muted: stay in SAFE, send nothing, and let Resume be pressed again
      out.push({ what: 'Resume', ok: false, reason: 'mixer not connected: still in SAFE. Press Resume again when it is back.' })
      this.lastFired = out
      this.emit('changed')
      return out
    } else {
      for (const ch of this.safeMuted) if (d.unmuteMic) out.push({ what: `Unmute ${ch}`, ...d.unmuteMic(ch) })
      if (this.safeAutoWasOn && d.autoMixOn) { const r = d.autoMixOn(); out.push({ what: 'Auto-mix on', ...(r ?? { ok: true }) }) }
      this.safeMuted = []
      this.safeUnknown = []
      this.safeAutoWasOn = false
      const safes = this.safeCount
      if (step?.scene) out.push({ what: `OBS scene ${step.scene}`, ...(await d.setScene(step.scene)) })
      if (safes !== this.safeCount) { // SAFE was pressed again meanwhile: it stays on, with its scene
        if (d.room.safe.obsScene) await d.setScene(d.room.safe.obsScene)
        return out
      }
    }
    this.safeAt = null
    this.saveRun()
    d.log(`RESUME: ${out.map((f) => `${f.what} ${f.ok ? 'ok' : 'FAILED ' + f.reason}`).join('; ')}`)
    this.lastFired = out
    this.recorder?.event('resume', { fired: out })
    this.emit('changed')
    return out
  }

  state() {
    const cur = this.show.steps[this.index]
    const nxt = this.show.steps[this.started ? this.index + 1 : this.index]
    return {
      name: this.show.name,
      outputs: this.show.outputs ?? [],
      profile: this.show.profile ?? '',
      countdownStep: this.show.countdownStep ?? '',
      autoStart: !!this.show.autoStart,
      previewFirst: this.show.previewFirst !== false,
      steps: this.show.steps,
      index: this.index,
      started: this.started,
      clockRunning: this.clockRunning,
      stepStartedAt: this.stepStartedAt,
      stopAt: this.stopAt(),
      rehearsal: this.rehearsal,
      safeAt: this.safeAt,
      resumed: this.resumed,
      lastFired: this.lastFired,
      /** what the current step could not send, offered as "Send again" */
      failed: this.failed.map((i) => i.what),
      /** mics SAFE muted that are still muted after it ended */
      safeLeft: this.leftMuted(),
      safeLeftAuto: this.safeAutoWasOn,
      templates: this.templates(),
      savedShows: this.saved(),
      preflight: { current: this.preflight(cur), next: nxt ? this.preflight(nxt) : null },
      lights: this.show.steps.map((s) => this.preflight(s).light),
    }
  }
}
