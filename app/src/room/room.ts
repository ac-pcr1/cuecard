/** Ties the mixer app, OBS, Companion and the run of show together for the operator page. */
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { App } from '../app.js'
import { Obs, type PresType } from '../obs/obs.js'
import { CountdownStyleStore } from './countdown-style.js'
import { ShowHistory } from '../show/history.js'
import { ShowRecorder } from '../show/recorder.js'
import { MIXER_MAKES } from '../mixer/mixer.js'
import { ScreenLayouts, fingerprintOf, matchScreens, describeFp } from './screens.js'
import { ShowRunner } from '../show/show.js'
import { Companion } from './companion.js'
import type { RoomConfig } from './config.js'
import { Presenters } from './presenters.js'
import { runCue, describeCue } from './cues.js'
import { withSource, cleanLabel } from '../writesource.js'
import { deviceLine } from '../dlz/console.js'
import { MicCheck } from '../engine/miccheck.js'
import { LoudnessMeter } from '../engine/loudness.js'
import { DeviceRegistry } from './devices.js'
import { ModeStore } from './mode.js'
import { UpdateCheck } from '../update.js'
import { ScreenCloser } from '../screenclose.js'
import { QuietMode } from '../quiet.js'
import { TestStream } from '../teststream.js'
import { FadeRunner } from '../engine/fade.js'
import { CameraControl, createDriver } from '../camera/camera.js'
import { PresetBook } from '../camera/presets.js'
import { CameraLimits } from '../camera/limits.js'
import { WirelessControl, createWirelessDrivers } from '../wireless/wireless.js'

export type CameraUnit = { id: string; def: RoomConfig['camera']; control: CameraControl; book: PresetBook; limits: CameraLimits; active: boolean | null }

export class Room {
  readonly obs: Obs
  readonly countdownStyle: CountdownStyleStore
  readonly screens: ScreenLayouts
  readonly history: ShowHistory
  readonly recorder: ShowRecorder
  readonly companion: Companion
  readonly show: ShowRunner
  readonly presenters: Presenters
  version = ''
  readonly micCheck = new MicCheck()
  readonly devices = new DeviceRegistry()
  readonly mode: ModeStore
  readonly update: UpdateCheck
  /** Windows program: closes OBS's room-screen windows. Paths are set by main.ts. */
  closer: ScreenCloser
  quiet = new QuietMode([])
  testStream = new TestStream([])
  readonly fades: FadeRunner
  readonly camera: CameraControl
  /** Every camera (the first is `camera`). */
  readonly units: CameraUnit[]
  readonly presetBook: PresetBook
  readonly wireless: WirelessControl
  readonly loudness: LoudnessMeter
  cameraActive: boolean | null = null
  private poll: NodeJS.Timeout
  private checkTimer: NodeJS.Timeout
  /** Set when the scene sent to Zoom/Teams contains the Zoom/Teams window (participants would see themselves). */
  zoomLoopWarning = ''
  private zoomTimer: NodeJS.Timeout
  private zoomDebounce: NodeJS.Timeout | undefined

  private profilesDir: string
  constructor(readonly app: App, readonly config: RoomConfig, profilesDir: string, showsDir: string, readonly log: (m: string) => void) {
    this.profilesDir = profilesDir
    this.countdownStyle = new CountdownStyleStore(join(showsDir, '..', 'state', 'countdown-style.json'))
    this.screens = new ScreenLayouts(join(showsDir, '..', 'state'))
    this.obs = new Obs(config.obs.url, config.obs.password, log)
    this.obs.setManual(config.outputs)
    this.obs.watch(config.outputs.flatMap((o) => (o.obsOutput ? [o.obsOutput] : [])), true)
    this.companion = new Companion(config.companion.url, log)
    this.presenters = new Presenters(join(showsDir, '..', 'presenters'))
    this.loudness = new LoudnessMeter(config.loudness)
    this.units = (config.cameras.length ? config.cameras : [config.camera]).map((def, i) => {
      const limits = new CameraLimits(join(showsDir, '..', 'state', i === 0 ? 'camera-limits.json' : `camera-limits-${def.id}.json`))
      return {
      id: def.id, def, limits,
      control: new CameraControl(createDriver(def, log), { presets: def.presets, dryRun: def.dryRun, log, limits }),
      book: new PresetBook(join(showsDir, '..', 'state', i === 0 ? 'camera-presets' : `camera-presets-${def.id}`)),
      active: null as boolean | null,
    } })
    this.camera = this.units[0].control
    this.presetBook = this.units[0].book
    this.wireless = new WirelessControl(createWirelessDrivers(config.wireless, log), { dryRun: config.wireless.dryRun, log })
    this.mode = new ModeStore(join(showsDir, '..', 'state', 'mode.json'))
    this.closer = new ScreenCloser(join(showsDir, '..', 'state', 'screen-close.json'), [])
    this.update = new UpdateCheck(join(showsDir, '..', 'state', 'update.json'), undefined, undefined, log)
    this.devices.register({
      id: 'mixer', kind: 'mixer', label: `Mixer (${MIXER_MAKES.find((m) => m.id === config.dlz.driver)?.label.replace(/ \(.*\)$/, '') ?? 'Mackie DLZ Creator'})`, editable: true,
      address: () => (config.dlz.host ? `${config.dlz.host}:${config.dlz.port}` : ''),
      status: () => (app.mixer.status === 'ready' ? 'connected' : app.mixer.status === 'disconnected' ? 'down' : 'connecting'),
      dryRun: () => app.mixer.dryRun,
      info: () => (app.mixer.status === 'ready' ? deviceLine(app.mixer) : ''),
    })
    this.devices.register({
      id: 'obs', kind: 'obs', label: 'OBS (video core)', editable: true,
      address: () => config.obs.url,
      status: () => (this.obs.status === 'connected' ? 'connected' : this.obs.status === 'connecting' ? 'connecting' : 'down'),
      error: () => (this.obs.status === 'connected' ? '' : this.obs.lastError),
    })
    this.devices.register({
      id: 'companion', kind: 'companion', label: 'Companion (buttons)', editable: true,
      address: () => config.companion.url,
      status: () => 'connected',
      error: () => 'Not checked: Companion is only called when a step presses a button.',
    })
    this.units.forEach((u, i) => this.devices.register({
      id: i === 0 ? 'camera' : `camera-${u.id}`, kind: 'camera', label: `${u.def.label} (camera)`, editable: i === 0,
      address: () => (u.def.host ? `${u.def.host}:${u.def.port}` : ''),
      status: () => (u.control.status === 'not-configured' ? 'down' : u.control.status),
      dryRun: () => u.control.dryRun,
    }))
    if (!config.wireless.receivers.length) this.devices.register({ id: 'wireless', kind: 'wireless', label: 'Wireless receivers', address: () => '', status: () => 'down' })
    for (const r of config.wireless.receivers)
      this.devices.register({
        id: `wireless-${r.id}`, kind: 'wireless', label: `${r.label} (wireless)`, editable: true,
        address: () => (r.host ? `${r.host}:${r.port}` : ''),
        status: () => this.wireless.drivers.find((d) => d.id === r.id)?.status ?? 'down',
        dryRun: () => this.wireless.dryRun,
      })
    this.devices.register({
      id: 'dante', kind: 'dante', label: 'Dante audio network', manual: true,
      address: () => '',
      status: () => (config.dante.routes.length ? 'manual' : 'not-configured'),
      info: () => (config.dante.routes.length ? `${config.dante.routes.length} route${config.dante.routes.length === 1 ? '' : 's'} recorded. Set in Dante Controller; the app does not change them.` : 'No routing recorded. Dante is set in Dante Controller; list the routes under "dante" in room.json.'),
    })
    // program level = master meter (before the master fader) + master fader
    app.mixer.on('meters', (f) => {
      const m = f.levels['m']?.post
      if (m !== undefined) this.loudness.add(m + app.mixer.num('m.mix'), f.at)
      for (const [ch, lv] of Object.entries(f.levels)) {
        const db = lv.gain ?? lv.pre
        if (db !== undefined) this.micCheck.feed(ch, db, f.at, (k) => app.mixer.num(k))
      }
    })
    this.fades = new FadeRunner({
      get: (k) => (app.mixer.state.has(k) ? app.mixer.num(k) : null),
      set: (k, v) => app.manualSet(k, v),
      dryRun: () => app.mixer.dryRun,
      log,
      failed: (k, reason) => this.show.fadeStopped(k, reason),
    })
    const target = { set: (k: string, v: number | string) => app.manualSet(k, v), command: (c: string, a?: Record<string, unknown>) => app.mixer.command(c, a), fade: (k: string, to: number, ms: number, curve: 'linear' | 'ease') => this.fades.start(k, to, ms, curve) }
    this.show = new ShowRunner(
      {
        room: config,
        mixerReady: () => app.mixer.status === 'ready',
        metersArriving: () => Date.now() - app.mixer.lastMeterAt < 3000,
        obsConnected: () => this.obs.status === 'connected',
        obsScenes: () => this.obs.scenes,
        zoomLoop: () => this.zoomLoopWarning,
        outputLive: (id) => {
          const o = config.outputs.find((x) => x.id === id)
          return !!o && this.obs.outputState(o) === 'live'
        },
        profileExists: (n) => /^[a-z0-9_-]{1,40}$/i.test(n) && existsSync(join(profilesDir, `${n}.json`)),
        companionConfigured: () => this.companion.configured,
        presenterExists: (n) => this.presenters.exists(n),
        loadPresenter: (n, ch) => {
          if (app.mixer.status !== 'ready') return { ok: false, reason: 'mixer not connected' }
          const r = this.presenters.load(n, ch, (k, v) => app.manualSet(k, v))
          return app.mixer.dryRun && r.ok ? { ok: true, reason: 'dry run: logged, not sent' } : r
        },
        cameraStatus: (id) => (this.unit(id)?.control.status ?? 'not-configured'),
        cameraPresets: (id) => this.unit(id)?.def.presets ?? 0,
        cameraKnown: (id) => !!this.unit(id),
        runCue: async (c) => {
          if (c.kind === 'cam') {
            const u = this.unit(c.cam)
            if (!u) return { ok: false, reason: `no camera called "${c.cam}"` }
            return c.action === 'home' ? u.control.home() : u.control.recallAsync(c.n, c.speed)
          }
          if (app.mixer.status !== 'ready') return { ok: false, reason: 'mixer not connected' }
          const r = await withSource(`cue:${cleanLabel(describeCue(c), 80)}`, () => runCue(c, target))
          return app.mixer.dryRun && r.ok ? { ok: true, reason: 'dry run: logged, not sent' } : r
        },
        startOutput: (id) => this.outputs(id, true),
        stopOutputs: () => this.stopAllOutputs(),
        setScene: (n) => this.obs.setScene(n),
        stageScene: (n) => this.obs.stageScene(n),
        takeScene: (n) => this.obs.takeScene(n),
        loadProfile: async (n) => {
          if (app.mixer.status !== 'ready') return { ok: false, reason: 'mixer not connected' }
          const r = await app.loadProfile(n)
          return r.refused.length ? { ok: false, reason: r.refused.join('; ') } : { ok: true }
        },
        press: (p) => this.companion.press(p),
        muteMic: (ch) => app.manualSet(`${ch}.mute`, 1),
        autoMixOff: () => void app.setAuto(false),
        stopFades: () => this.fades.cancel(),
        unmuteMic: (ch) => app.manualSet(`${ch}.mute`, 0),
        autoMixOn: () => app.setAuto(true),
        micMuted: (ch) => (app.mixer.state.has(`${ch}.mute`) ? app.mixer.num(`${ch}.mute`) === 1 : null),
        autoMixIsOn: () => app.engine.enabled,
        log,
      },
      showsDir,
    )
    app.mixer.on('ready', () => this.show.mixerBack())
    app.mixer.on('change', (k, v) => { if (v === 0 && /^i\.[0-3]\.mute$/.test(k)) this.show.micOpened(k.slice(0, -5)) })
    this.history = new ShowHistory(join(showsDir, '..', 'state', 'show-history'))
    this.show.history = this.history
    this.recorder = new ShowRecorder(join(showsDir, '..', 'state', 'show-runs'), Date.now, join(showsDir, '..', 'state', 'recording.json'))
    this.show.recorder = this.recorder
    app.on('desk', (k, v, prev) => this.recorder.desk(k, v, prev))
    { let lastScene = '', lastOut = new Map<string, string>()
      this.obs.on('changed', () => {
        if (!this.recorder.current) { lastScene = this.obs.program; return }
        if (this.obs.program && this.obs.program !== lastScene) { lastScene = this.obs.program; this.recorder.event('scene', { name: lastScene }) }
        for (const o of this.config.outputs) { const st = this.obs.outputState(o); if (lastOut.get(o.id) !== st) { if (lastOut.has(o.id)) this.recorder.event('output', { id: o.id, label: o.label, state: st }); lastOut.set(o.id, st) } }
      }) }
    this.poll = setInterval(async () => {
      for (const u of this.units) u.active = await this.obs.sourceActive(u.def.obsSource)
      this.cameraActive = this.units[0].active
    }, 2000)
    const zl = () => void this.refreshZoomLoop()
    this.zoomTimer = setInterval(zl, 10_000); this.zoomTimer.unref?.()
    this.obs.on('changed', () => { clearTimeout(this.zoomDebounce); this.zoomDebounce = setTimeout(zl, 1500); this.zoomDebounce.unref?.() })
    this.checkTimer = setInterval(() => this.micCheck.tick(Date.now(), (k) => app.mixer.num(k)), 250)
  }

  start() {
    void this.obs.connect()
    for (const u of this.units) u.control.driver?.connect()
    this.wireless.connect()
  }

  state() {
    const mic = this.app.engine.status(Date.now()).mics
    return {
      room: this.config.room,
      recording: { enabled: this.recorder.enabled, active: !!this.recorder.current },
      mixer: { status: this.app.mixer.status, dryRun: this.app.mixer.dryRun, model: this.app.mixer.model, make: this.config.dlz.driver, address: this.config.dlz.host ? `${this.config.dlz.host}:${this.config.dlz.port}` : '' },
      metersArriving: Date.now() - this.app.mixer.lastMeterAt < 3000,
      version: this.version,
      autoMix: this.app.engine.enabled,
      assist: { duck: this.app.engine.duckOn, zoom: this.app.engine.farEndOn, zoomCh: this.app.engine.profile.farEnd.ch,
        beds: this.app.engine.profile.beds.map((b) => b.ch) },
      loudness: this.loudness.status(Date.now()),
      micCheck: this.micCheck.state(Date.now()),
      presenters: this.presenters.list(),
      profiles: this.profileNames(),
      mics: mic.map((m) => ({ ch: m.ch, label: m.label, muted: this.app.mixer.num(`${m.ch}.mute`) === 1, handsOff: m.handsOff, /** who last moved the fader: this app, or the desk (null: not since start) */ src: this.app.lastSource(`${m.ch}.mix`), /** fader position, dB; -200 is the console's "off" */ mix: this.app.mixer.num(`${m.ch}.mix`, -200) })),
      obs: { status: this.obs.status, version: this.obs.obsVersion, simulated: this.obs.simulated, program: this.obs.program, preview: this.obs.preview, studio: this.obs.studio, scenes: this.obs.scenes, error: this.obs.status === 'connected' ? '' : this.obs.lastError },
      camera: { label: this.config.camera.label, active: this.cameraActive, status: this.camera.status, lastPreset: this.camera.lastPreset, dryRun: this.camera.dryRun, presets: this.config.camera.presets },
      cameras: this.units.map((u) => ({ id: u.id, label: u.def.label, active: u.active, status: u.control.status, lastPreset: u.control.lastPreset, dryRun: u.control.dryRun, presets: u.def.presets })),
      companion: { configured: this.companion.configured },
      outputs: this.config.outputs.map((o) => ({ id: o.id, label: o.label, kind: o.kind, note: o.note, state: this.obs.outputState(o), trouble: this.obs.outputTrouble(o) })),
      wireless: { ...this.wireless.state(), dryRun: this.wireless.dryRun },
      mode: this.mode.get(),
      devices: this.devices.list(),
      show: this.show.state(),
    }
  }

  startMicCheck() {
    if (this.app.mixer.status !== 'ready') return { ok: false, reason: 'mixer not connected' }
    this.micCheck.start(this.app.engine.profile.mics.map((m) => ({ ch: m.ch, label: m.label })))
    return { ok: true }
  }

  /** Apply the mic check's suggested gain for one mic. */
  applyMicGain(ch: string) {
    const r = this.micCheck.results.find((x) => x.ch === ch)
    if (!r || r.suggestGain === null) return { ok: false, reason: 'no suggestion for that mic' }
    const w = this.app.manualSet(`${ch}.gain`, r.suggestGain)
    if (w.ok) { r.note = `Gain set to ${r.suggestGain} dB: listen again to confirm.`; r.suggestGain = null }
    return w
  }

  async outputs(id: string, on: boolean) {
    const o = this.config.outputs.find((x) => x.id === id)
    if (!o) return { ok: false, reason: 'no such output' }
    if (on && this.show.rehearsal) return { ok: false, reason: 'rehearsal is on: outputs stay off' }
    return this.obs.setOutput(o, on)
  }

  /** The cleanup: stops every live OBS output one at a time and waits for OBS to confirm each. Zoom camera first, recording next, the public stream last. NDI and SRT (manual) can't be stopped from here. */
  async stopAllOutputs() {
    const done: { label: string; ok: boolean; reason?: string }[] = []
    if (this.show.rehearsal) return { ok: true, stopped: done, note: 'rehearsal is on: nothing was stopped' }
    const order = { virtualcam: 0, record: 1, stream: 2, manual: 9 } as const
    const live = this.config.outputs.filter((o) => o.kind !== 'manual' && this.obs.outputState(o) === 'live').sort((a, b) => order[a.kind] - order[b.kind])
    for (const o of live) {
      const r = await this.obs.setOutput(o, false)
      let ok = r.ok, reason = r.reason
      if (ok) {
        for (let t = 0; t < 40 && this.obs.outputState(o) === 'live'; t++) await new Promise((res) => setTimeout(res, 150))
        if (this.obs.outputState(o) === 'live') { ok = false; reason = 'asked to stop but OBS still says it is live' }
      }
      done.push({ label: o.label, ok, reason })
    }
    return { ok: done.every((d) => d.ok), stopped: done }
  }

  /** Mix profiles on disk (profiles/<name>.json), for the show editor's drop-down. */
  profileNames(): string[] {
    try { return readdirSync(this.profilesDir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).filter((n) => /^[a-z0-9_-]{1,40}$/i.test(n)).sort() } catch { return [] }
  }

  /** The camera with this name (case does not matter); none given means the first. */
  unit(id?: string | null): CameraUnit | undefined {
    this.units[0].control = this.camera; this.units[0].book = this.presetBook // `camera` and `presetBook` stay the first camera's, even if swapped
    return id ? this.units.find((u) => u.id.toLowerCase() === id.toLowerCase()) : this.units[0]
  }

  /** One live frame of the camera's OBS source for the camera pages. */
  async cameraLive(u: CameraUnit = this.units[0]): Promise<{ image: string | null; error: string }> {
    const image = await this.obs.screenshot(u.def.obsSource, 480)
    return { image, error: image ? '' : `no picture from OBS source "${u.def.obsSource}"${this.obs.lastScreenshotError ? ': ' + this.obs.lastScreenshotError : ''}` }
  }

  /** Takes a small picture of the camera's OBS source and keeps it as the preview for a preset. */
  async snapshotPreset(n: number, u: CameraUnit = this.units[0]): Promise<{ ok: boolean; reason?: string }> {
    const img = await this.obs.screenshot(u.def.obsSource, 320)
    return u.book.saveSnapshot(n, img) ? { ok: true } : { ok: false, reason: `no picture from OBS source "${u.def.obsSource}"${this.obs.lastScreenshotError ? ': ' + this.obs.lastScreenshotError : ''}` }
  }

  /** Scenes the show uses: the standard five, the safe scene, and every scene a step names. */
  private neededScenes() {
    const set = new Set<string>(['Holding', 'Presenter', 'Slides', 'Wide', this.config.safe.obsScene || 'Safe'])
    for (const s of this.show.show.steps) if (s.scene) set.add(s.scene)
    return [...set]
  }
  /** The Zoom window source: the one set in the config, else a source called "Zoom window", else the first one named like Zoom or Teams. */
  private async zoomSourceName(): Promise<{ name: string; found: boolean; inputs: string[] }> {
    const inputs = await this.obs.inputNames()
    const set = this.config.zoomSource
    const name = set || inputs.find((n) => n === 'Zoom window') || inputs.find((n) => /zoom|teams/i.test(n)) || 'Zoom window'
    return { name, found: inputs.includes(name), inputs }
  }
  async refreshZoomLoop() {
    const vc = this.config.outputs.find((o) => o.kind === 'virtualcam')
    const scene = vc?.showsScene
    let w = ''
    if (scene && this.obs.status === 'connected') {
      const src = (await this.zoomSourceName()).name
      if (!this.obs.scenes.includes(scene)) w = `scene "${scene}" (sent to Zoom/Teams) is not in OBS`
      else if (await this.obs.sceneContains(scene, src)) w = `the scene sent to Zoom/Teams ("${scene}") contains the Zoom/Teams window ("${src}"): participants would see themselves`
    }
    if (w !== this.zoomLoopWarning) { this.zoomLoopWarning = w; if (w) this.log('warning: ' + w) }
  }
  async zoomFeed() {
    const vc = this.config.outputs.find((o) => o.kind === 'virtualcam')
    const z = this.obs.status === 'connected' ? await this.zoomSourceName() : { name: this.config.zoomSource || 'Zoom window', found: false, inputs: [] as string[] }
    const withZoom: string[] = []
    if (z.found) for (const s of this.obs.scenes) if (await this.obs.sceneContains(s, z.name)) withZoom.push(s)
    return { scene: vc?.showsScene ?? '', source: z.name, sourceFound: z.found, sourceIsScene: !z.found && this.obs.scenes.includes(z.name), sourceCustom: !!this.config.zoomSource, warning: this.zoomLoopWarning, scenes: this.obs.scenes, inputs: z.inputs, captures: z.found ? [] : await this.obs.captureNames(), withZoom, connected: this.obs.status === 'connected' }
  }
  applyZoomFeed(scene: string, source: string) {
    const vc = this.config.outputs.find((o) => o.kind === 'virtualcam')
    if (vc) vc.showsScene = scene || undefined
    this.config.zoomSource = source || undefined
    void this.refreshZoomLoop()
  }
  presentationShot() { return this.obs.presentationShot() }
  presentationState() { return this.obs.presentationState() }
  presentationPrepare(type: PresType) { return this.obs.presentationPrepare(type) }
  presentationUse(type: PresType, value: string) { return this.obs.presentationUse(type, value) }
  dismissOutputTrouble(id: string) { const o = this.config.outputs.find((x) => x.id === id); if (o) this.obs.dismissTrouble(o) }
  async obsSetupCheck() { return { ...(await this.obs.setupCheck(this.neededScenes(), this.config.camera.obsSource || 'Camera', 'Countdown')), desktopAudio: await this.obs.desktopAudio() } }
  muteDesktopAudio() { return this.obs.muteDesktopAudio() }
  obsSetupFix(baseUrl: string) { return this.obs.setupFix(this.neededScenes(), 'Countdown', baseUrl.replace(/\/$/, '') + '/countdown', 'Holding') }
  /** Monitors now plus the saved layouts and whether each layout's screens are all found. */
  async screensState() {
    const monitors = await this.obs.monitors()
    return {
      connected: this.obs.status === 'connected',
      canClose: this.closer.available, autoClose: this.closer.autoClose,
      monitors: monitors.map((m) => ({ ...m, open: this.obs.projectors.get(m.index) ?? { program: false, identify: false, timer: false } })),
      layouts: this.screens.layouts.map((l) => { const m = matchScreens(l.screens, monitors); return { id: l.id, name: l.name, image: l.image, rev: l.rev, screens: l.screens.length, found: m.indices.length, missing: m.missing.map(describeFp) } }),
    }
  }

  /** Puts a big number on every monitor so the operator can see which physical screen is which. */
  async identifyScreens() {
    const monitors = await this.obs.monitors()
    if (!monitors.length) return { ok: false, reason: this.obs.status === 'connected' ? 'OBS reports no monitors' : 'OBS not connected' }
    const inputs = monitors.map((m) => ({ name: `Identify ${m.index + 1}`, text: `SCREEN ${m.index + 1}` }))
    const r = await this.obs.ensureRoomScene(null, inputs)
    if (!r.ok) return r
    const failed: string[] = []
    let already = 0
    for (const m of monitors) { const p = await this.obs.openSourceProjector(`Identify ${m.index + 1}`, m.index); if (!p.ok) failed.push(`screen ${m.index + 1}: ${p.reason}`); else if (p.already) already++ }
    return failed.length ? { ok: false, reason: failed.join('; ') } : { ok: true, already }
  }

  async saveScreenLayout(name: unknown, monitorIdx: number[], image?: string | null) {
    const monitors = await this.obs.monitors()
    const chosen = monitorIdx.map((i) => monitors.find((m) => m.index === i)).filter((m) => !!m)
    if (this.obs.status !== 'connected') return { ok: false as const, reason: 'OBS not connected' }
    return this.screens.save(name, chosen.map((m) => fingerprintOf(m!)), image)
  }

  /** Opens the program projector on each saved screen that is found, and loads the layout's picture into OBS. */
  async applyScreenLayout(id: string, baseUrl: string) {
    const l = this.screens.get(id)
    if (!l) return { ok: false, reason: 'no such configuration' }
    const monitors = await this.obs.monitors()
    if (!monitors.length) return { ok: false, reason: this.obs.status === 'connected' ? 'OBS reports no monitors' : 'OBS not connected' }
    const m = matchScreens(l.screens, monitors)
    const notes: string[] = []
    if (l.image) {
      const r = await this.obs.ensureRoomScene(`${baseUrl.replace(/\/$/, '')}/screen-show/${l.id}?v=${l.rev}`, [])
      if (!r.ok) notes.push(`picture: ${r.reason}`)
    }
    let already = 0
    for (const i of m.indices) { const r = await this.obs.openProjector(i); if (!r.ok) notes.push(`screen ${i + 1}: ${r.reason}`); else if (r.already) already++ }
    const missing = m.missing.map(describeFp)
    return { ok: !notes.length && !missing.length, opened: m.indices.length - already, already, missing, reason: [...notes, ...(missing.length ? [`not found: ${missing.join('; ')}`] : [])].join('; ') || undefined }
  }
  obsProjector(index: number) { return this.obs.openProjector(index) }
  presenterTimer(index: number, baseUrl: string) { return this.obs.openPresenterTimer(baseUrl.replace(/\/$/, '') + '/presenter?layout=timer', index) }
  /** Close OBS's room-screen windows (Windows program) and forget them. */
  async closeRoomScreens() {
    const r = await this.closer.close()
    if (r.ok) this.obs.markReleased()
    return r
  }
  screensReleased(monitors?: number[]) { this.obs.markReleased(monitors) }
  setStream(server: string, key: string) { return this.obs.setStreamCustom(server, key) }

  /** Program (what's on now) and the next step's scene, as small screenshots. */
  async previews() {
    const next = this.show.show.steps[this.show.index + 1]
    const program = this.obs.program
    const [p, n] = await Promise.all([this.obs.screenshot(program, 960, 85), next?.scene ? this.obs.screenshot(next.scene, 640, 80) : Promise.resolve(null)])
    return { program: { scene: program, image: p }, next: { scene: next?.scene ?? '', image: n } }
  }

  stop() {
    clearInterval(this.poll)
    clearInterval(this.checkTimer)
    this.recorder.end('app stopped')
    this.fades.cancel()
    for (const u of this.units) { u.control.stop(); u.control.driver?.close() }
    this.wireless.close()
    this.obs.close()
  }
}
