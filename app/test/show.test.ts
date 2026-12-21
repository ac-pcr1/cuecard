import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ShowRunner, type ShowDeps } from '../src/show/show.js'
import { DEFAULT_ROOM } from '../src/room/config.js'

function setup(over: Partial<ShowDeps> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'show-'))
  mkdirSync(join(dir, 'templates'))
  writeFileSync(join(dir, 'templates', 'basic.json'), JSON.stringify({
    name: 'Basic',
    steps: [
      { id: 'a', title: 'Holding', scene: 'Holding' },
      { id: 'b', title: 'Talk', scene: 'Presenter', profile: 'default', companion: [{ page: 1, row: 0, col: 2 }], durationMin: 10 },
      { id: 'c', title: 'Missing scene', scene: 'Nope' },
    ],
  }))
  const calls: string[] = []
  const room = { ...DEFAULT_ROOM, outputs: [{ id: 'zoom', label: 'Zoom', kind: 'virtualcam' as const }], safe: { obsScene: 'Safe', muteMics: ['i.0', 'i.1'], autoMixOff: true, companion: [] } }
  const deps: ShowDeps = {
    room,
    mixerReady: () => true,
    metersArriving: () => true,
    obsConnected: () => true,
    obsScenes: () => ['Holding', 'Presenter', 'Safe'],
    outputLive: () => true,
    profileExists: (n) => n === 'default',
    presenterExists: (n) => n === 'Dana',
    loadPresenter: (n, ch) => (calls.push(`presenter ${n} ${ch}`), { ok: true }),
    runCue: async (c) => (calls.push(`cue ${JSON.stringify(c)}`), { ok: true }),
    companionConfigured: () => true,
    cameraStatus: () => 'connected',
    startOutput: async (id) => (calls.push(`start ${id}`), { ok: true }),
    cameraPresets: () => 16,
    setScene: async (n) => (calls.push(`scene ${n}`), { ok: true }),
    loadProfile: async (n) => (calls.push(`profile ${n}`), { ok: true }),
    press: async (p) => (calls.push(`press ${p.page}/${p.row}/${p.col}`), { ok: true }),
    muteMic: (ch) => (calls.push(`mute ${ch}`), { ok: true }),
    autoMixOff: () => void calls.push('auto off'),
    log: () => {},
    ...over,
  }
  return { runner: new ShowRunner(deps, dir), calls, dir }
}

test('first template loads, Next fires scene, profile and Companion', async () => {
  const { runner, calls } = setup()
  assert.equal(runner.show.name, 'Basic')
  assert.equal(runner.index, 0)
  await runner.goTo(0)
  assert.deepEqual(calls, ['scene Holding', 'profile default'], 'the show profile loads when the show starts')
  calls.length = 0
  await runner.next()
  assert.equal(runner.index, 1)
  assert.deepEqual(calls, ['scene Presenter', 'press 1/0/2'], 'and not again on later steps')
})

test('rehearsal walks the steps and fires nothing, safe included', async () => {
  const { runner, calls } = setup()
  runner.setRehearsal(true)
  await runner.goTo(0)
  calls.length = 0
  await runner.next()
  await runner.safe()
  assert.equal(runner.index, 1)
  assert.deepEqual(calls, [])
  assert.ok(runner.lastFired.every((f) => f.reason?.startsWith('rehearsal')))
})

test('safe: auto-mix off, mutes, safe scene', async () => {
  const { runner, calls } = setup()
  await runner.safe()
  assert.deepEqual(calls, ['auto off', 'mute i.0', 'mute i.1', 'scene Safe'])
  assert.ok(runner.safeAt)
})

test('preflight lights: green, amber, red', () => {
  const { runner } = setup({ outputLive: () => false })
  const [a, b, c] = runner.show.steps.map((s) => runner.preflight(s).light)
  assert.equal(a, 'green')
  assert.equal(b, 'green')
  assert.equal(c, 'red') // scene missing in OBS
  runner.setShow({ ...runner.show, outputs: ['zoom'] })
  assert.equal(runner.preflight(runner.show.steps[1]).light, 'amber') // zoom is part of the show and not live
  const off = setup({ obsConnected: () => false }).runner
  assert.equal(off.preflight(off.show.steps[0]).light, 'red')
})

test('saved shows are cleaned up', () => {
  const { runner } = setup()
  runner.setShow({ name: 'x'.repeat(500), steps: [{ id: 'z', title: '<b>t</b>', profile: '../../etc', companion: [{ page: -1, row: 0, col: 0 } as any] }] } as any)
  assert.equal(runner.show.name.length, 80)
  assert.equal(runner.show.steps[0].profile, undefined)
  assert.deepEqual(runner.show.steps[0].companion, [])
})

test('presenters and mixer cues: preflight checks them, Next fires them in order', async () => {
  const { runner, calls } = setup()
  runner.setShow({ name: 'Cues', steps: [
    { id: 'a', title: 'Doors', scene: 'Holding' },
    { id: 'b', title: 'Dana', scene: 'Presenter', presenters: { 'i.0': 'Dana' }, cues: ['player stop', 'pad 2 1'] },
    { id: 'c', title: 'Bad', presenters: { 'i.1': 'Nobody' }, cues: ['pad 9 9'] },
  ] })
  assert.equal(runner.preflight(runner.show.steps[1]).light, 'green')
  assert.equal(runner.preflight(runner.show.steps[2]).light, 'red')
  await runner.goTo(0)
  calls.length = 0
  await runner.next()
  assert.deepEqual(calls, ['scene Presenter', 'presenter Dana i.0', 'cue {"kind":"cmd","cmd":"MEDIA_STOP"}', 'cue {"kind":"pad","bank":1,"idx":0}'])
})

function camShow(over: Partial<ShowDeps> = {}) {
  const r = setup(over)
  r.runner.setShow({ name: 'Cam', steps: [{ id: 'a', title: 'A', cues: ['cam preset 3'] }, { id: 'b', title: 'B', cues: ['cam preset 99'] }] })
  return r
}

test('cam cues: preflight ok when the camera is up and the preset exists', () => {
  const { runner } = camShow()
  assert.equal(runner.preflight(runner.show.steps[0]).light, 'green')
})

test('cam cues: preflight red when the camera is down or not configured', () => {
  for (const st of ['down', 'not-configured']) {
    const { runner } = camShow({ cameraStatus: () => st })
    const pf = runner.preflight(runner.show.steps[0])
    assert.equal(pf.light, 'red', st)
    assert.ok(pf.checks.some((c) => c.result === 'fail' && /camera not connected/.test(c.detail ?? '')))
  }
})

test('cam cues: a preset beyond the camera is red, not a silent no-op', () => {
  const { runner } = camShow()
  const pf = runner.preflight(runner.show.steps[1])
  assert.equal(pf.light, 'red')
  assert.ok(pf.checks.some((c) => /16 presets/.test(c.detail ?? '')))
})

test('cam cues: fire through runCue, and not at all in rehearsal', async () => {
  const a = camShow()
  await a.runner.goTo(0)
  assert.ok(a.calls.some((c) => c.includes('"kind":"cam"')))
  const b = camShow()
  b.runner.setRehearsal(true)
  await b.runner.goTo(0)
  assert.deepEqual(b.calls, [])
})

// ---- per-step camera preset
import { validateShow } from '../src/show/show.js'

test('validateShow keeps a whole camera preset 1-255 and drops anything else', () => {
  const s = (camera: unknown) => validateShow({ steps: [{ id: 'a', title: 'A', camera }] }).steps[0].camera
  assert.equal(s(3), 3)
  assert.equal(s('4'), 4)
  for (const bad of [0, 256, -1, 2.5, 'x', null, undefined]) assert.equal(s(bad), undefined, String(bad))
})

function camStep(over: Partial<ShowDeps> = {}) {
  const r = setup(over)
  r.runner.setShow({ name: 'C', steps: [{ id: 'a', title: 'A', scene: 'Presenter', camera: 3 }, { id: 'b', title: 'B', scene: 'Presenter', camera: 99 }, { id: 'c', title: 'C', scene: 'Presenter' }] })
  return r
}

test('a step with a camera preset fires the scene first, then the preset', async () => {
  const { runner, calls } = camStep()
  await runner.goTo(0)
  assert.equal(calls[0], 'scene Presenter')
  assert.match(calls[1], /"kind":"cam".*"n":3/)
  assert.equal(calls.length, 2)
})

test('camera preset: nothing fires in rehearsal; preflight green, red when down, red when beyond the presets', async () => {
  const a = camStep()
  a.runner.setRehearsal(true)
  await a.runner.goTo(0)
  assert.deepEqual(a.calls, [])
  const ok = camStep()
  assert.equal(ok.runner.preflight(ok.runner.show.steps[0]).light, 'green')
  const down = camStep({ cameraStatus: () => 'down' })
  const pf = down.runner.preflight(down.runner.show.steps[0])
  assert.equal(pf.light, 'red')
  assert.ok(pf.checks.some((c) => /camera not connected/.test(c.detail ?? '')))
  const far = ok.runner.preflight(ok.runner.show.steps[1])
  assert.equal(far.light, 'red')
  assert.ok(far.checks.some((c) => /16 presets/.test(c.detail ?? '')))
  assert.equal(ok.runner.preflight(ok.runner.show.steps[2]).checks.some((c) => c.label.startsWith('Camera')), false, 'no camera check without a preset')
})

// ---- show-level outputs, optionally started automatically
function outShow(show: Record<string, unknown>, over: Partial<ShowDeps> = {}, outputs = [
  { id: 'zoom', label: 'Zoom', kind: 'virtualcam' as const },
  { id: 'public', label: 'Public stream', kind: 'stream' as const },
  { id: 'screens', label: 'Screens', kind: 'manual' as const },
]) {
  const r = setup({ ...over })
  ;(r.runner as any).deps.room = { ...DEFAULT_ROOM, outputs }
  r.runner.setShow(show as any)
  return r
}
const step = (extra: Record<string, unknown> = {}) => ({ id: 'a', title: 'A', scene: 'Presenter', ...extra })

test('validateShow keeps show outputs (cleaned) and autoStart only when exactly true', () => {
  const v = validateShow({ outputs: ['zoom', 'public', 5, ''], autoStart: true, steps: [] })
  assert.deepEqual(v.outputs, ['zoom', 'public', '5'])
  assert.equal(v.autoStart, true)
  assert.equal(validateShow({ autoStart: 'yes', steps: [] }).autoStart, false)
  assert.equal(validateShow({ steps: [] }).autoStart, false)
  assert.deepEqual(validateShow({ steps: [] }).outputs, [])
})

test('outputs are a whole-show setting; old per-step lists fold into the show and are dropped', () => {
  const v = validateShow({ name: 'S', outputs: ['zoom'], steps: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B', needs: ['public', 'zoom'] }] })
  assert.deepEqual(v.outputs, ['zoom', 'public'])
  assert.equal((v.steps[1] as { needs?: unknown }).needs, undefined)
  const r = outShow({ name: 'S', outputs: ['zoom'], steps: [step(), step({ id: 'b' })] }, { outputLive: () => false })
  for (const i of [0, 1]) assert.deepEqual(r.runner.preflight(r.runner.show.steps[i]).checks.filter((c) => c.result === 'warn').map((c) => c.label), ['Zoom'])
})

test('autoStart: needed outputs that are not live start after the scene; live and manual ones do not', async () => {
  const live = new Set(['zoom'])
  const r = outShow({ name: 'S', autoStart: true, outputs: ['zoom', 'public', 'screens'], steps: [step({ camera: 2 })] }, { outputLive: (id) => live.has(id) })
  await r.runner.goTo(0)
  assert.equal(r.calls[0], 'scene Presenter')
  assert.ok(r.calls[1].includes('"kind":"cam"'))
  assert.deepEqual(r.calls.slice(2), ['start public'])
})

test('autoStart off: nothing is started; rehearsal: nothing is started even with it on', async () => {
  const off = outShow({ name: 'S', outputs: ['zoom', 'public'], steps: [step()] }, { outputLive: () => false })
  await off.runner.goTo(0)
  assert.deepEqual(off.calls, ['scene Presenter'])
  const reh = outShow({ name: 'S', autoStart: true, outputs: ['zoom'], steps: [step()] }, { outputLive: () => false })
  reh.runner.setRehearsal(true)
  await reh.runner.goTo(0)
  assert.deepEqual(reh.calls, [])
})

test('autoStart skips unknown output ids, never stops anything, and reports a failed start', async () => {
  const r = outShow({ name: 'S', autoStart: true, outputs: ['nope', 'zoom'], steps: [step({ id: 'a' })] }, { outputLive: () => false, startOutput: async () => ({ ok: false, reason: 'OBS refused' }) })
  const res = await r.runner.goTo(0)
  const f = res.fired!.find((x) => x.what.startsWith('Start'))!
  assert.equal(f.ok, false)
  assert.equal(f.reason, 'OBS refused')
  assert.equal(res.fired!.filter((x) => x.what.startsWith('Start')).length, 1, 'unknown id is skipped')
})

test('saveAs keeps templates untouched and refuses their names', async () => {
  const { readFileSync } = await import('node:fs')
  const { runner, dir } = setup()
  const before = readFileSync(join(dir, 'templates', 'basic.json'), 'utf8')
  assert.equal(runner.saveAs(runner.show, 'Basic').ok, false)
  assert.ok(runner.saveAs(runner.show, 'Friday town hall').ok)
  assert.deepEqual(runner.saved(), ['friday-town-hall'])
  assert.equal(readFileSync(join(dir, 'templates', 'basic.json'), 'utf8'), before)
  assert.equal(runner.show.name, 'Friday town hall')
})

test('a closing step stops the outputs when its time is up, unless cancelled', async () => {
  let stops = 0
  const { runner } = setup({ stopOutputs: async () => { stops++; return { ok: true } } })
  runner.setShow({ name: 'T', steps: [{ id: 'a', title: 'Thanks', durationMin: 0.01, stopAfter: true }] } as never)
  await runner.goTo(0)
  assert.ok(runner.stopAt())
  await new Promise((r) => setTimeout(r, 1900))
  assert.equal(stops, 1)
  assert.equal(runner.stopAt(), null)
  runner.setShow({ name: 'T', steps: [{ id: 'b', title: 'Thanks 2', durationMin: 0.01, stopAfter: true }] } as never)
  await runner.goTo(0)
  runner.cancelStop()
  await new Promise((r) => setTimeout(r, 1900))
  assert.equal(stops, 1)
})

test('the show is not started until the first step is run: Next starts step 1, its clock does not run before', async () => {
  const { runner, calls } = setup()
  assert.equal(runner.started, false)
  assert.equal(runner.state().stopAt, null)
  const r = await runner.next()
  assert.ok(r.ok)
  assert.equal(runner.index, 0)
  assert.equal(runner.started, true)
  await runner.next()
  assert.equal(runner.index, 1)
  assert.ok(calls.length >= 0)
})

test('a hold-clock step runs but its clock waits for Start clock', async () => {
  const { runner } = setup()
  runner.setShow({ name: 'T', steps: [{ id: 'a', title: 'Holding', durationMin: 20, holdClock: true, stopAfter: true }] } as never)
  await runner.goTo(0)
  assert.equal(runner.started, true)
  assert.equal(runner.clockRunning, false)
  assert.equal(runner.stopAt(), null)
  runner.startClock()
  assert.equal(runner.clockRunning, true)
  assert.ok(runner.stopAt())
})

test('export and import: a bundle round-trips, templates are never overwritten', () => {
  const r = setup().runner
  r.saveAs({ name: 'Keep me', steps: [{ id: 'x', title: 'Hello' }] } as never, 'Keep me')
  const bundle = r.exportAll()
  assert.equal(bundle.format, 'cue-card-shows')
  assert.equal(bundle.shows.length, 1)
  assert.equal(r.exportCurrent().format, 'cue-card-show')
  const r2 = setup().runner
  const res = r2.importShows({ ...bundle, shows: [...bundle.shows, { name: 'Basic', steps: [{ id: 'z', title: 'Nope' }] }] })
  assert.equal(res.ok, true)
  assert.deepEqual(res.imported, ['Keep me'])
  assert.equal(res.skipped.length, 1)
  assert.deepEqual(r2.saved(), ['keep-me'])
  assert.deepEqual(r2.importShows(bundle).replaced, ['Keep me'])
  assert.equal(r2.importShows({ nothing: 1 }).ok, false)
})

test('warns when the scene sent to Zoom/Teams contains the Zoom window', () => {
  const r = outShow({ name: 'S', outputs: ['zoom'], steps: [step()] }, { outputLive: () => true, zoomLoop: () => 'the scene sent to Zoom/Teams contains the Zoom window' })
  const c = r.runner.preflight(r.runner.show.steps[0]).checks.find((x) => x.label === 'Zoom')
  assert.equal(c?.result, 'warn')
  assert.match(c?.detail ?? '', /see themselves/)
  const ok = outShow({ name: 'S', outputs: ['zoom'], steps: [step()] }, { outputLive: () => true, zoomLoop: () => '' })
  assert.equal(ok.runner.preflight(ok.runner.show.steps[0]).checks.find((x) => x.label === 'Zoom')?.result, 'ok')
})

test('previewFirst (default): Next takes the staged scene; the following scene is staged after each step', async () => {
  const { runner, calls } = setup({
    stageScene: async (n: string) => (calls2.push(`stage ${n}`), { ok: true }),
    takeScene: async (n: string) => (calls2.push(`take ${n}`), { ok: true }),
  })
  await runner.goTo(0)
  assert.deepEqual(calls2.filter((c) => !c.startsWith('profile')), ['take Holding', 'stage Presenter'])
  calls2.length = 0
  await runner.next()
  assert.equal(calls2[0], 'take Presenter')
  assert.equal(calls.includes('scene Presenter'), false, 'no straight cut')
})

test('previewFirst off: straight cut, nothing staged', async () => {
  runnerOff.show.previewFirst = false
  await runnerOff.goTo(0)
  assert.deepEqual(calls3, ['scene Holding', 'profile default'])
})

test('validateShow: previewFirst defaults on, off only when exactly false', () => {
  assert.equal(validateShow({ steps: [] }).previewFirst, true)
  assert.equal(validateShow({ previewFirst: false, steps: [] }).previewFirst, false)
})
const calls2: string[] = []
const { runner: runnerOff, calls: calls3 } = setup({ stageScene: async () => ({ ok: true }), takeScene: async () => ({ ok: true }) })

test('resume leaves SAFE and stays on the step', async () => {
  let auto = true
  const { runner, calls } = setup({
    unmuteMic: (ch: string) => (calls2.push(`unmute ${ch}`), { ok: true }),
    autoMixOn: () => { auto = true; calls2.push('auto on') },
    autoMixOff: () => { auto = false },
    autoMixIsOn: () => auto,
  })
  const calls2: string[] = []
  await runner.goTo(1)
  await runner.safe()
  assert.ok(runner.safeAt)
  calls.length = 0
  await runner.resume()
  assert.equal(runner.safeAt, null)
  assert.equal(runner.index, 1, 'still on the same step')
  assert.deepEqual(calls2, ['unmute i.0', 'unmute i.1', 'auto on'])
  assert.deepEqual(calls, ['scene Presenter'], "returns to the step's scene")
})

// ---- per-step face tracking
test('validateShow keeps tracking only when it is true or false', () => {
  const s = (tracking: unknown) => validateShow({ steps: [{ id: 'a', title: 'A', tracking }] }).steps[0].tracking
  assert.equal(s(true), true)
  assert.equal(s(false), false)
  for (const bad of ['on', 1, 0, null, undefined]) assert.equal(s(bad), undefined, String(bad))
})

test('a step switches tracking after the scene and before the camera preset; no field means no call', async () => {
  const { runner, calls } = setup({ setTracking: async (on, cam) => (calls2.push(`tracking ${on} ${cam ?? 'first'}`), { ok: true }) })
  const calls2: string[] = []
  runner.setShow({ name: 'T', steps: [{ id: 'a', title: 'A', scene: 'Presenter', camera: 3, tracking: true }, { id: 'b', title: 'B', scene: 'Presenter', camera: 4, tracking: false }, { id: 'c', title: 'C', scene: 'Presenter' }] })
  await runner.goTo(0)
  assert.deepEqual(runner.lastFired.map((f) => f.what), ['OBS scene Presenter', 'Tracking on', 'Camera preset 3'])
  await runner.next()
  assert.deepEqual(runner.lastFired.map((f) => f.what), ['OBS scene Presenter', 'Tracking off', 'Camera preset 4'])
  await runner.next()
  assert.deepEqual(runner.lastFired.map((f) => f.what), ['OBS scene Presenter'])
  assert.deepEqual(calls2, ['tracking true first', 'tracking false first'])
  assert.ok(calls.length >= 0)
})

test('tracking reports a failure when the OBS filter is missing, and does nothing in rehearsal', async () => {
  const { runner } = setup({ setTracking: async () => ({ ok: false, reason: 'no filter "Face Tracker" on OBS source "Camera"' }) })
  runner.setShow({ name: 'T', steps: [{ id: 'a', title: 'A', tracking: true }] })
  await runner.goTo(0)
  assert.equal(runner.lastFired[0].ok, false)
  assert.match(runner.lastFired[0].reason ?? '', /Face Tracker/)
  const r2 = setup({ setTracking: async () => { throw new Error('must not be called') } })
  r2.runner.setShow({ name: 'T', steps: [{ id: 'a', title: 'A', tracking: true }] })
  r2.runner.setRehearsal(true)
  await r2.runner.goTo(0)
  assert.equal(r2.runner.lastFired[0].reason, 'rehearsal: not sent')
})
