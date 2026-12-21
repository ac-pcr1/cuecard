/**
 * OBS over obs-websocket 5. The app never encodes video: OBS does program, virtual camera
 * (Zoom/Teams), NDI and stream outputs; the app switches scenes, starts and stops outputs,
 * and pulls small screenshots for the operator previews.
 * If OBS isn't running the page shows it as disconnected; the app keeps retrying.
 */
import { EventEmitter } from 'node:events'
import OBSWebSocket from 'obs-websocket-js/json'
import type { OutputDef } from '../room/config.js'
import type { Monitor } from '../room/screens.js'

export type PresType = 'slides' | 'screen' | 'ndi' | 'device'
export const PRES_SCENE = 'Presentation'
export const PRES_INPUT = 'Presentation source'
/** kind = OBS source kind; props = the setting that names the choice (newer OBS first); extra = settings applied with it. */
const PRES: Record<PresType, { kind: string; props: string[]; label: string; extra: Record<string, unknown> }> = {
  slides: { kind: 'window_capture', props: ['window'], label: 'Window Capture', extra: { priority: 2 } }, // priority 2 = follow the program (any PowerPoint slide show)
  screen: { kind: 'monitor_capture', props: ['monitor_id', 'monitor'], label: 'Display Capture', extra: {} },
  ndi: { kind: 'ndi_source', props: ['ndi_source_name'], label: 'NDI Source', extra: {} },
  device: { kind: 'dshow_input', props: ['video_device_id'], label: 'Video Capture Device', extra: {} },
}
export const ROOM_SCENE = 'Room screens'
export const ROOM_IMAGE = 'Room image'
export const PRESENTER_SCENE = 'Presenter monitor'
export const PRESENTER_INPUT = 'Presenter page'

export type ObsStatus = 'disconnected' | 'connecting' | 'connected'

export class Obs extends EventEmitter<{ status: [ObsStatus]; changed: [] }> {
  status: ObsStatus = 'disconnected'
  scenes: string[] = []
  program = ''
  /** Studio Mode: OBS shows a preview next to program, and a transition sends preview to program. */
  studio = false
  /** Projector windows this app has opened, per monitor. OBS can't close them or report them, so this is only what we did since OBS connected. */
  projectors = new Map<number, { program: boolean; identify: boolean; timer: boolean }>()
  preview = ''
  version = ''
  /** What OBS says it is (e.g. "31.0.2", platform "windows"); the simulator says "(fake)" and "sim". */
  obsVersion = ''
  simulated = false
  lastError = ''
  private ws = new OBSWebSocket()
  private active: Record<string, boolean> = { stream: false, virtualcam: false, record: false }
  private retry: NodeJS.Timeout | null = null
  private stopped = false
  private watchNames: string[] = []
  private named: Record<string, boolean> = {}
  private poll: NodeJS.Timeout | null = null
  private explicitNames: string[] = []
  private manualDefs: OutputDef[] = []
  /** manual output id -> OBS output name, found by looking for the output's own name (NDI, SRT) in OBS's output list */
  private resolved: Record<string, string> = {}

  constructor(private url: string, private password: string | undefined, private log: (m: string) => void) {
    super()
    this.ws.on('ConnectionClosed', (e) => {
      if (this.status === 'connected') this.log(`obs: disconnected (${e.message || e.code})`)
      this.projectors.clear()
      this.setStatus('disconnected')
      this.scheduleRetry()
    })
    this.ws.on('CurrentProgramSceneChanged', (d) => { this.program = d.sceneName; this.emit('changed') })
    this.ws.on('CurrentPreviewSceneChanged', (d) => { this.preview = d.sceneName; this.emit('changed') })
    this.ws.on('StudioModeStateChanged', (d) => { this.studio = d.studioModeEnabled; this.emit('changed') })
    this.ws.on('SceneListChanged', () => this.refreshScenes())
    this.ws.on('StreamStateChanged', (d) => { this.active.stream = d.outputActive; this.onOutputEvent('stream', d.outputState); this.emit('changed') })
    this.ws.on('VirtualcamStateChanged', (d) => { this.active.virtualcam = d.outputActive; this.onOutputEvent('virtualcam', d.outputState); this.emit('changed') })
    this.ws.on('RecordStateChanged', (d) => { this.active.record = d.outputActive; this.onOutputEvent('record', d.outputState); this.emit('changed') })
  }

  /**
   * What went wrong with an output, worked out from OBS's own state events (OBS does not send the error text):
   * reconnecting = OBS lost the server and is retrying; failed = it never got connected after a start;
   * dropped = it was live and stopped without Cue Card asking. Cleared when it is live again, or by dismiss().
   */
  private trouble: Record<string, { what: 'reconnecting' | 'failed' | 'dropped'; since: number }> = {}
  private starting: Record<string, boolean> = {}
  private wasLive: Record<string, boolean> = {}
  private stopAsked: Record<string, number> = {}

  private onOutputEvent(key: string, state: string | undefined) {
    const set = (what: 'reconnecting' | 'failed' | 'dropped') => {
      if (this.trouble[key]?.what !== what) this.log(`obs: ${key} ${what}`)
      this.trouble[key] = { what, since: this.trouble[key]?.since ?? Date.now() }
    }
    switch (state) {
      case 'OBS_WEBSOCKET_OUTPUT_STARTING': this.starting[key] = true; delete this.trouble[key]; break
      case 'OBS_WEBSOCKET_OUTPUT_STARTED': case 'OBS_WEBSOCKET_OUTPUT_RECONNECTED': case 'OBS_WEBSOCKET_OUTPUT_RESUMED':
        this.starting[key] = false; this.wasLive[key] = true; delete this.trouble[key]; break
      case 'OBS_WEBSOCKET_OUTPUT_RECONNECTING': set('reconnecting'); break
      case 'OBS_WEBSOCKET_OUTPUT_STOPPED': {
        const asked = Date.now() - (this.stopAsked[key] ?? 0) < 30000
        if (asked) delete this.trouble[key]
        else if (this.starting[key]) set('failed')
        else if (this.wasLive[key] || this.trouble[key]) set('dropped')
        this.starting[key] = false; this.wasLive[key] = false
        break
      }
    }
  }

  /** '' when fine; otherwise what is wrong with this output. */
  outputTrouble(o: OutputDef): '' | 'reconnecting' | 'failed' | 'dropped' {
    if (this.status !== 'connected') return ''
    const key = o.kind === 'manual' ? this.nameFor(o) : o.kind
    return (key && this.trouble[key]?.what) || ''
  }

  /** The operator has seen it: forget a failed or dropped output (a reconnecting one clears itself). */
  dismissTrouble(o: OutputDef) {
    const key = o.kind === 'manual' ? this.nameFor(o) : o.kind
    if (key && this.trouble[key]?.what !== 'reconnecting') { delete this.trouble[key]; this.emit('changed') }
  }

  async connect(): Promise<void> {
    if (this.stopped || this.status !== 'disconnected') return
    this.setStatus('connecting')
    try {
      const r = await this.ws.connect(this.url, this.password || undefined, { rpcVersion: 1 })
      this.version = r.obsWebSocketVersion
      try { const v = await this.ws.call('GetVersion'); this.obsVersion = String(v.obsVersion ?? ''); this.simulated = /fake|sim/i.test(this.obsVersion + ' ' + String(v.platform ?? '')) } catch { /* keep what we know */ }
      this.lastError = ''
      await this.refresh()
      this.setStatus('connected')
      this.log(`obs: connected ${this.url} (obs-websocket ${this.version})`)
    } catch (e) {
      const msg = (e as Error).message || String(e)
      if (msg !== this.lastError) this.log(`obs: can't connect to ${this.url}: ${msg}`)
      this.lastError = msg
      this.setStatus('disconnected')
      this.scheduleRetry()
    }
  }

  private scheduleRetry() {
    if (this.stopped || this.retry) return
    this.retry = setTimeout(() => { this.retry = null; void this.connect() }, 3000)
  }

  private setStatus(s: ObsStatus) {
    if (this.status === s) return
    this.status = s
    this.emit('status', s)
  }

  private async refreshScenes() {
    const l = await this.ws.call('GetSceneList')
    this.scenes = (l.scenes as Array<{ sceneName: string; sceneIndex: number }>).sort((a, b) => b.sceneIndex - a.sceneIndex).map((s) => s.sceneName)
    this.program = l.currentProgramSceneName
    this.preview = l.currentPreviewSceneName ?? ''
    try { this.studio = (await this.ws.call('GetStudioModeEnabled')).studioModeEnabled } catch { /* keep what we know */ }
    this.emit('changed')
  }

  private async refresh() {
    await this.refreshScenes()
    const [st, vc, rec] = await Promise.allSettled([this.ws.call('GetStreamStatus'), this.ws.call('GetVirtualCamStatus'), this.ws.call('GetRecordStatus')])
    if (st.status === 'fulfilled') this.active.stream = st.value.outputActive
    if (vc.status === 'fulfilled') this.active.virtualcam = vc.value.outputActive
    if (rec.status === 'fulfilled') this.active.record = rec.value.outputActive
    await this.resolveManual()
  }

  /** Tell it which outputs are manual, so their OBS output (e.g. "NDI Main Output") can be found and watched. */
  setManual(defs: OutputDef[]) { this.manualDefs = defs.filter((d) => d.kind === 'manual') }

  private async resolveManual() {
    const want = this.manualDefs.filter((d) => !d.obsOutput)
    this.resolved = {}
    if (want.length) {
      try {
        const l = (await (this.ws as unknown as { call(r: string): Promise<{ outputs: Array<{ outputName: string; outputKind: string }> }> }).call('GetOutputList')).outputs
        for (const d of want) {
          const key = d.label.trim().toLowerCase()
          const hit = l.filter((x) => x.outputName.toLowerCase().includes(key) || x.outputKind.toLowerCase().includes(key))
          if (hit.length) { this.resolved[d.id] = hit[0].outputName; this.log(`obs: ${d.label} is OBS output "${hit[0].outputName}"`) }
        }
      } catch { /* older OBS or no plugin outputs: stays manual */ }
    }
    this.watch([...this.explicitNames, ...Object.values(this.resolved)])
    await this.pollNamed()
  }

  /** The OBS output name watched for a manual output, if any. */
  nameFor(o: OutputDef): string | undefined { return o.obsOutput || this.resolved[o.id] }

  /** Watch plugin outputs by OBS output name (polled every 3 s while connected). */
  watch(names: string[], explicit = false) {
    this.watchNames = names
    if (explicit) this.explicitNames = names
    if (this.poll || !names.length) return
    this.poll = setInterval(() => void this.pollNamed(), 3000)
    this.poll.unref?.()
  }

  private async pollNamed() {
    if (this.status !== 'connected') return
    let changed = false
    for (const n of this.watchNames) {
      try {
        const r = (await (this.ws as unknown as { call(r: string, d: object): Promise<{ outputActive: boolean }> }).call('GetOutputStatus', { outputName: n })).outputActive
        if (this.named[n] !== r) {
          if (this.named[n] === true && !r && Date.now() - (this.stopAsked[n] ?? 0) > 30000) { this.trouble[n] = { what: 'dropped', since: Date.now() }; this.log(`obs: ${n} dropped`) }
          if (r) delete this.trouble[n]
          this.named[n] = r; changed = true
        }
      } catch { if (n in this.named) { delete this.named[n]; changed = true } }
    }
    if (changed) this.emit('changed')
  }

  outputState(o: OutputDef): 'live' | 'off' | 'unknown' {
    const nm = o.kind === 'manual' ? this.nameFor(o) : undefined
    if (nm && this.status === 'connected') {
      const v = this.named[nm]
      return v === undefined ? 'unknown' : v ? 'live' : 'off'
    }
    if (o.kind === 'manual' || this.status !== 'connected') return 'unknown'
    return this.active[o.kind] ? 'live' : 'off'
  }

  async setOutput(o: OutputDef, on: boolean): Promise<{ ok: boolean; reason?: string }> {
    if (this.status !== 'connected') return { ok: false, reason: 'OBS not connected' }
    if (o.kind === 'manual') {
      const nm = this.nameFor(o)
      if (!nm) return { ok: false, reason: `${o.label} isn't controlled from here: OBS has no output by that name` }
      try {
        if (!on) this.stopAsked[nm] = Date.now(); else delete this.trouble[nm]
        await (this.ws as unknown as { call(r: string, d: object): Promise<unknown> }).call(on ? 'StartOutput' : 'StopOutput', { outputName: nm })
        this.log(`obs: ${o.label} ${on ? 'start' : 'stop'}`)
        return { ok: true }
      } catch (e) { return { ok: false, reason: (e as Error).message } }
    }
    const req = { stream: ['StartStream', 'StopStream'], virtualcam: ['StartVirtualCam', 'StopVirtualCam'], record: ['StartRecord', 'StopRecord'] }[o.kind]
    try {
      if (!on) this.stopAsked[o.kind] = Date.now(); else delete this.trouble[o.kind]
      await this.ws.call((on ? req[0] : req[1]) as 'StartStream')
      this.log(`obs: ${o.label} ${on ? 'start' : 'stop'}`)
      return { ok: true }
    } catch (e) {
      return { ok: false, reason: (e as Error).message }
    }
  }

  /** Names of all inputs (sources) in OBS. */
  async inputNames(): Promise<string[]> {
    if (this.status !== 'connected') return []
    try { return ((await this.ws.call('GetInputList')).inputs as Array<{ inputName: string }>).map((i) => i.inputName) } catch { return [] }
  }

  /** Screen and window capture sources (the kinds a Zoom or Teams window would be). */
  async captureNames(): Promise<string[]> {
    if (this.status !== 'connected') return []
    try { return ((await this.ws.call('GetInputList')).inputs as Array<{ inputName: string; inputKind: string }>).filter((i) => /window_capture|game_capture|monitor_capture|display_capture|screen_capture|xcomposite|pipewire/i.test(i.inputKind)).map((i) => i.inputName) } catch { return [] }
  }

  /** True if the scene shows the named source, looking inside nested scenes and groups. */
  async sceneContains(scene: string, source: string, depth = 0): Promise<boolean> {
    if (this.status !== 'connected' || depth > 4) return false
    try {
      const items = (await this.ws.call('GetSceneItemList', { sceneName: scene })).sceneItems as Array<{ sourceName: string; isGroup?: boolean | null }>
      for (const it of items) {
        if (it.sourceName === source) return true
        if (this.scenes.includes(it.sourceName) && await this.sceneContains(it.sourceName, source, depth + 1)) return true
      }
    } catch { /* scene gone or request unsupported */ }
    return false
  }

  /** OBS's "Desktop Audio" inputs (the computer's own sounds: error beeps, notifications) and whether each is muted. */
  async desktopAudio(): Promise<Array<{ name: string; muted: boolean }>> {
    if (this.status !== 'connected') return []
    const call = this.ws as unknown as { call(r: string, d?: object): Promise<any> }
    try {
      const sp = await call.call('GetSpecialInputs')
      const out: Array<{ name: string; muted: boolean }> = []
      for (const k of ['desktop1', 'desktop2']) {
        const name = sp[k]
        if (typeof name === 'string' && name) out.push({ name, muted: !!(await call.call('GetInputMute', { inputName: name })).inputMuted })
      }
      return out
    } catch { return [] }
  }

  /** Mute OBS's Desktop Audio so the computer's own sounds cannot go out with the show. Undo it in OBS's mixer. */
  async muteDesktopAudio(): Promise<{ ok: boolean; reason?: string }> {
    if (this.status !== 'connected') return { ok: false, reason: 'OBS not connected' }
    try {
      for (const d of await this.desktopAudio()) await (this.ws as unknown as { call(r: string, d: object): Promise<unknown> }).call('SetInputMute', { inputName: d.name, inputMuted: true })
      this.log('obs: desktop audio muted')
      return { ok: true }
    } catch (e) { return { ok: false, reason: (e as Error).message } }
  }

  /** What the show needs in OBS, and whether it is there. Read-only. */
  async setupCheck(needScenes: string[], cameraSource: string, countdownName: string): Promise<{ scenes: Array<{ name: string; ok: boolean }>; camera: { name: string; ok: boolean }; countdown: { name: string; ok: boolean } }> {
    if (this.status !== 'connected') throw new Error('OBS not connected')
    await this.refreshScenes()
    const inputs = ((await this.ws.call('GetInputList')).inputs as Array<{ inputName: string }>).map((i) => i.inputName)
    return {
      scenes: needScenes.map((name) => ({ name, ok: this.scenes.includes(name) })),
      camera: { name: cameraSource, ok: inputs.includes(cameraSource) },
      countdown: { name: countdownName, ok: inputs.includes(countdownName) },
    }
  }

  /** Create what is missing: scenes, and a browser source for the viewer countdown (added to the first scene given). Never changes or deletes anything that exists. */
  async setupFix(needScenes: string[], countdownName: string, countdownUrl: string, countdownScene: string): Promise<{ ok: boolean; created: string[]; failed: string[] }> {
    const c = await this.setupCheck(needScenes, '', countdownName)
    const created: string[] = [], failed: string[] = []
    const call = this.ws as unknown as { call(r: string, d: object): Promise<unknown> }
    for (const s of c.scenes.filter((x) => !x.ok)) {
      try { await call.call('CreateScene', { sceneName: s.name }); created.push(`scene ${s.name}`) } catch (e) { failed.push(`scene ${s.name}: ${(e as Error).message}`) }
    }
    if (!c.countdown.ok) {
      try {
        await call.call('CreateInput', { sceneName: countdownScene, inputName: countdownName, inputKind: 'browser_source', inputSettings: { url: countdownUrl, width: 1920, height: 1080 }, sceneItemEnabled: true })
        created.push(`browser source ${countdownName} (in ${countdownScene})`)
      } catch (e) { failed.push(`browser source ${countdownName}: ${(e as Error).message}`) }
    }
    await this.refreshScenes()
    if (created.length) this.log(`obs: setup created ${created.join(', ')}`)
    return { ok: !failed.length, created, failed }
  }

  /** The presentation helper: one scene and one source Cue Card owns, pointed at slides, a screen, NDI or a capture card. */
  async presentationState(): Promise<{ ok: boolean; reason?: string; scene: string; source: string; sceneOk: boolean; kind: string; available: Record<PresType, boolean> }> {
    const base = { scene: PRES_SCENE, source: PRES_INPUT, sceneOk: false, kind: '', available: { slides: false, screen: false, ndi: false, device: false } }
    if (this.status !== 'connected') return { ok: false, reason: 'OBS not connected', ...base }
    try {
      await this.refreshScenes()
      const have = new Set(((await this.ws.call('GetInputKindList')).inputKinds as string[]) ?? [])
      const inputs = (await this.ws.call('GetInputList')).inputs as Array<{ inputName: string; inputKind: string }>
      return { ok: true, ...base, sceneOk: this.scenes.includes(PRES_SCENE), kind: inputs.find((i) => i.inputName === PRES_INPUT)?.inputKind ?? '',
        available: Object.fromEntries((Object.keys(PRES) as PresType[]).map((t) => [t, have.has(PRES[t].kind)])) as Record<PresType, boolean> }
    } catch (e) { return { ok: false, reason: (e as Error).message, ...base } }
  }

  /** Make the scene and the source (of the right kind) if needed, and list what can be chosen: windows, screens, NDI senders or devices. */
  async presentationPrepare(type: PresType): Promise<{ ok: boolean; reason?: string; items?: Array<{ name: string; value: string }> }> {
    const def = PRES[type]
    if (!def) return { ok: false, reason: 'unknown source type' }
    const st = await this.presentationState()
    if (!st.ok) return { ok: false, reason: st.reason }
    if (!st.available[type]) return { ok: false, reason: `This OBS has no "${def.label}" source${type === 'ndi' ? ' (NDI needs the DistroAV plugin)' : ''}` }
    const call = this.ws as unknown as { call(r: string, d?: object): Promise<any> }
    try {
      if (!st.sceneOk) await call.call('CreateScene', { sceneName: PRES_SCENE })
      if (st.kind && st.kind !== def.kind) await call.call('RemoveInput', { inputName: PRES_INPUT })
      if (st.kind !== def.kind) await call.call('CreateInput', { sceneName: PRES_SCENE, inputName: PRES_INPUT, inputKind: def.kind, sceneItemEnabled: true })
      await this.refreshScenes()
      let items: Array<{ itemName: string; itemValue: unknown }> = []
      let prop = ''
      for (const pn of def.props) { try { items = (await call.call('GetInputPropertiesListPropertyItems', { inputName: PRES_INPUT, propertyName: pn })).propertyItems; prop = pn; break } catch { /* try the next name */ } }
      if (!prop) return { ok: false, reason: 'OBS did not list the choices for this source' }
      return { ok: true, items: items.map((i) => ({ name: String(i.itemName), value: String(i.itemValue) })) }
    } catch (e) { return { ok: false, reason: (e as Error).message } }
  }

  /** Point the presentation source at the chosen window, screen, NDI sender or device. */
  async presentationUse(type: PresType, value: string): Promise<{ ok: boolean; reason?: string }> {
    const def = PRES[type]
    if (!def || !value) return { ok: false, reason: 'nothing chosen' }
    if (this.status !== 'connected') return { ok: false, reason: 'OBS not connected' }
    const call = this.ws as unknown as { call(r: string, d?: object): Promise<any> }
    try {
      let prop = def.props[0]
      for (const pn of def.props) { try { await call.call('GetInputPropertiesListPropertyItems', { inputName: PRES_INPUT, propertyName: pn }); prop = pn; break } catch { /* next */ } }
      await call.call('SetInputSettings', { inputName: PRES_INPUT, inputSettings: { [prop]: prop === 'monitor' ? Number(value) : value, ...(type === 'slides' && !/:(POWERPNT|PPTVIEW)\.EXE$/i.test(value) ? {} : def.extra) }, overlay: true })
      this.log(`obs: presentation source set (${type})`)
      return { ok: true }
    } catch (e) { return { ok: false, reason: (e as Error).message } }
  }

  /** A small picture of what the presentation source shows right now, so the operator can see it is capturing. */
  async presentationShot(): Promise<{ image: string | null; error: string }> {
    const image = await this.screenshot(PRES_INPUT, 480)
    return { image, error: image ? '' : this.lastScreenshotError || 'no picture yet' }
  }

  /** Point OBS's stream at a custom server and key. The key goes straight to OBS and is not kept here. */
  async setStreamCustom(server: string, key: string): Promise<{ ok: boolean; reason?: string }> {
    if (this.status !== 'connected') return { ok: false, reason: 'OBS not connected' }
    if (this.active.stream) return { ok: false, reason: 'the stream is live: stop it first' }
    try {
      await (this.ws as unknown as { call(r: string, d: object): Promise<unknown> }).call('SetStreamServiceSettings', { streamServiceType: 'rtmp_custom', streamServiceSettings: { server, key, use_auth: false } })
      this.log('obs: stream destination changed')
      return { ok: true }
    } catch (e) { return { ok: false, reason: (e as Error).message } }
  }

  async setScene(sceneName: string): Promise<{ ok: boolean; reason?: string }> {
    if (this.status !== 'connected') return { ok: false, reason: 'OBS not connected' }
    if (!this.scenes.includes(sceneName)) return { ok: false, reason: `no OBS scene "${sceneName}"` }
    try {
      await this.ws.call('SetCurrentProgramScene', { sceneName })
      this.log(`obs: program scene ${sceneName}`)
      return { ok: true }
    } catch (e) {
      return { ok: false, reason: (e as Error).message }
    }
  }

  /** Switch a filter on a source on or off (e.g. the face-tracking filter on the camera). */
  async setFilterEnabled(source: string, filter: string, enabled: boolean): Promise<{ ok: boolean; reason?: string }> {
    if (this.status !== 'connected') return { ok: false, reason: 'OBS not connected' }
    try {
      await (this.ws as unknown as { call(r: string, d: object): Promise<unknown> }).call('SetSourceFilterEnabled', { sourceName: source, filterName: filter, filterEnabled: enabled })
      this.log(`obs: filter ${filter} on ${source} ${enabled ? 'on' : 'off'}`)
      return { ok: true }
    } catch (e) { return { ok: false, reason: `no filter "${filter}" on OBS source "${source}" (${(e as Error).message})` } }
  }

  private async ensureStudio(): Promise<void> {
    if (this.studio) return
    await this.ws.call('SetStudioModeEnabled', { studioModeEnabled: true })
    this.studio = true
  }

  /** Studio Mode: put a scene in preview without touching program. */
  async stageScene(sceneName: string): Promise<{ ok: boolean; reason?: string }> {
    if (this.status !== 'connected') return { ok: false, reason: 'OBS not connected' }
    if (!this.scenes.includes(sceneName)) return { ok: false, reason: `no OBS scene "${sceneName}"` }
    try {
      await this.ensureStudio()
      if (this.preview !== sceneName) await this.ws.call('SetCurrentPreviewScene', { sceneName })
      this.preview = sceneName
      this.log(`obs: preview scene ${sceneName}`)
      return { ok: true }
    } catch (e) { return { ok: false, reason: (e as Error).message } }
  }

  /** Studio Mode: send a scene to program through OBS's transition (stages it first if it isn't in preview). */
  async takeScene(sceneName: string): Promise<{ ok: boolean; reason?: string }> {
    if (this.program === sceneName && this.status === 'connected') return { ok: true }
    const s = await this.stageScene(sceneName)
    if (!s.ok) return s
    try {
      await this.ws.call('TriggerStudioModeTransition')
      this.log(`obs: took ${sceneName} to program`)
      return { ok: true }
    } catch (e) { return { ok: false, reason: (e as Error).message } }
  }

  /** Monitors OBS can open a projector on (index is what the projector requests want). */
  async monitors(): Promise<Monitor[]> {
    if (this.status !== 'connected') return []
    try {
      const l = (await (this.ws as unknown as { call(r: string): Promise<{ monitors: Array<{ monitorIndex: number; monitorName: string; monitorWidth: number; monitorHeight: number; monitorPositionX?: number; monitorPositionY?: number }> }> }).call('GetMonitorList')).monitors
      return l.map((m) => {
        const name = m.monitorName || `Display ${m.monitorIndex + 1}`
        return { index: m.monitorIndex, name, width: m.monitorWidth, height: m.monitorHeight, x: m.monitorPositionX ?? 0, y: m.monitorPositionY ?? 0, label: `${name} (${m.monitorWidth}x${m.monitorHeight})` }
      })
    } catch { return [] }
  }

  /**
   * The "Room screens" scene: holds the idle picture (browser source "Room image", shown when the
   * scene is live) and one hidden "Identify N" text source per monitor (projected on its screen to tell them apart;
   * a text source draws with no network or page load, unlike a hidden browser source).
   * Only adds or updates these; touches nothing else.
   */
  async ensureRoomScene(imageUrl: string | null, identify: Array<{ name: string; text: string }>): Promise<{ ok: boolean; reason?: string }> {
    if (this.status !== 'connected') return { ok: false, reason: 'OBS not connected' }
    const call = this.ws as unknown as { call(r: string, d?: object): Promise<any> }
    try {
      if (!this.scenes.includes(ROOM_SCENE)) { await call.call('CreateScene', { sceneName: ROOM_SCENE }); await this.refreshScenes() }
      const have = new Map<string, string>(((await call.call('GetInputList')).inputs as Array<{ inputName: string; inputKind: string }>).map((i) => [i.inputName, i.inputKind]))
      if (imageUrl) {
        const settings = { url: imageUrl, width: 1920, height: 1080 }
        if (have.has(ROOM_IMAGE)) await call.call('SetInputSettings', { inputName: ROOM_IMAGE, inputSettings: settings })
        else await call.call('CreateInput', { sceneName: ROOM_SCENE, inputName: ROOM_IMAGE, inputKind: 'browser_source', inputSettings: settings, sceneItemEnabled: true })
      }
      if (identify.length) {
        const kinds: string[] = (await call.call('GetInputKindList')).inputKinds
        const kind = ['text_gdiplus_v3', 'text_gdiplus_v2', 'text_ft2_source_v2'].find((k) => kinds.includes(k)) ?? kinds.find((k) => /^text_/.test(k))
        if (!kind) return { ok: false, reason: 'this OBS has no text source to draw the numbers with' }
        for (const i of identify) {
          const settings = { text: i.text, font: { face: kind.startsWith('text_gdiplus') ? 'Arial' : 'Sans Serif', size: 400, style: 'Bold', flags: 1 } }
          // an earlier version made these as browser sources, which draw nothing while hidden: replace those
          if (have.has(i.name) && have.get(i.name) !== kind) { await call.call('RemoveInput', { inputName: i.name }); have.delete(i.name) }
          if (have.has(i.name)) await call.call('SetInputSettings', { inputName: i.name, inputSettings: settings })
          else await call.call('CreateInput', { sceneName: ROOM_SCENE, inputName: i.name, inputKind: kind, inputSettings: settings, sceneItemEnabled: false })
        }
      }
      return { ok: true }
    } catch (e) { return { ok: false, reason: (e as Error).message } }
  }

  private mark(i: number, k: 'program' | 'identify' | 'timer', on: boolean) {
    const p = this.projectors.get(i) ?? { program: false, identify: false, timer: false }
    p[k] = on
    if (p.program || p.identify || p.timer) this.projectors.set(i, p); else this.projectors.delete(i)
    this.emit('changed')
  }

  /** The operator closed projectors in OBS (Esc): forget them. No monitors given means all. */
  markReleased(monitors?: number[]) {
    if (monitors) for (const i of monitors) this.projectors.delete(i); else this.projectors.clear()
    this.emit('changed')
  }

  /** Fullscreen projector of one OBS source (or scene) on a monitor. */
  async openSourceProjector(sourceName: string, monitorIndex: number): Promise<{ ok: boolean; reason?: string; already?: boolean }> {
    if (this.status !== 'connected') return { ok: false, reason: 'OBS not connected' }
    if (this.projectors.get(monitorIndex)?.identify) return { ok: true, already: true }
    try {
      await (this.ws as unknown as { call(r: string, d: object): Promise<unknown> }).call('OpenSourceProjector', { sourceName, monitorIndex })
      this.mark(monitorIndex, 'identify', true)
      return { ok: true }
    } catch (e) { return { ok: false, reason: (e as Error).message } }
  }

  /** Fullscreen presenter timer page (a Browser source in its own scene) projected on a monitor. */
  async openPresenterTimer(url: string, monitorIndex: number): Promise<{ ok: boolean; reason?: string; already?: boolean }> {
    if (this.status !== 'connected') return { ok: false, reason: 'OBS not connected' }
    const call = this.ws as unknown as { call(r: string, d?: object): Promise<any> }
    if (this.projectors.get(monitorIndex)?.timer) return { ok: true, already: true }
    try {
      if (!this.scenes.includes(PRESENTER_SCENE)) { await call.call('CreateScene', { sceneName: PRESENTER_SCENE }); await this.refreshScenes() }
      const have = new Set<string>(((await call.call('GetInputList')).inputs as Array<{ inputName: string }>).map((i) => i.inputName))
      const settings = { url, width: 1920, height: 1080 }
      if (have.has(PRESENTER_INPUT)) await call.call('SetInputSettings', { inputName: PRESENTER_INPUT, inputSettings: settings })
      else await call.call('CreateInput', { sceneName: PRESENTER_SCENE, inputName: PRESENTER_INPUT, inputKind: 'browser_source', inputSettings: settings, sceneItemEnabled: true })
      await call.call('OpenSourceProjector', { sourceName: PRESENTER_SCENE, monitorIndex })
      this.mark(monitorIndex, 'timer', true)
      this.log(`obs: presenter timer opened on monitor ${monitorIndex}`)
      return { ok: true }
    } catch (e) { return { ok: false, reason: (e as Error).message } }
  }

  /** Open a fullscreen projector of OBS's program output on a monitor (the room screens). */
  async openProjector(monitorIndex: number): Promise<{ ok: boolean; reason?: string; already?: boolean }> {
    if (this.status !== 'connected') return { ok: false, reason: 'OBS not connected' }
    if (this.projectors.get(monitorIndex)?.program) return { ok: true, already: true }
    try {
      await (this.ws as unknown as { call(r: string, d: object): Promise<unknown> }).call('OpenVideoMixProjector', { videoMixType: 'OBS_WEBSOCKET_VIDEO_MIX_TYPE_PROGRAM', monitorIndex })
      this.mark(monitorIndex, 'program', true)
      this.log(`obs: program projector opened on monitor ${monitorIndex}`)
      return { ok: true }
    } catch (e) { return { ok: false, reason: (e as Error).message } }
  }

  async sourceActive(sourceName: string): Promise<boolean | null> {
    if (this.status !== 'connected') return null
    try {
      return (await this.ws.call('GetSourceActive', { sourceName })).videoActive
    } catch {
      return null
    }
  }

  /** Small JPEG of a scene for the previews, as a data URL. */
  lastScreenshotError = ''

  async screenshot(sourceName: string, width = 480, quality = 60): Promise<string | null> {
    this.lastScreenshotError = ''
    if (this.status !== 'connected') { this.lastScreenshotError = 'OBS is not connected'; return null }
    if (!sourceName) return null
    try {
      const r = await this.ws.call('GetSourceScreenshot', { sourceName, imageFormat: 'jpg', imageWidth: width, imageCompressionQuality: quality })
      return r.imageData
    } catch (e) {
      this.lastScreenshotError = (e as Error).message
      return null
    }
  }

  close() {
    this.stopped = true
    if (this.retry) clearTimeout(this.retry)
    void this.ws.disconnect().catch(() => {})
  }
}
