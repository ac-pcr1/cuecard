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
      { id: 'b', title: 'Talk', scene: 'Presenter', profile: 'default', companion: [{ page: 1, row: 0, col: 2 }], needs: ['zoom'], durationMin: 10 },
      { id: 'c', title: 'Missing scene', scene: 'Nope' },
    ],
  }))
  const calls: string[] = []
  const room = { ...DEFAULT_ROOM, outputs: [{ id: 'zoom', label: 'Zoom', kind: 'virtualcam' as const }], panic: { obsScene: 'Safe', muteMics: ['i.0', 'i.1'], autoMixOff: true, companion: [] } }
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
    cameraPresets: () => 16,
    setScene: async (n) => (calls.push(`scene ${n}`), { ok: true }),
    loadProfile: async (n) => (calls.push(`profile ${n}`), { ok: true }),
    press: async (p) => (calls.push(`press ${p.page}/${p.row}/${p.col}`), { ok: true }),
    muteMic: (ch) => (calls.push(`mute ${ch}`), { ok: true }),
    autoMixOff: () => void calls.push('auto off'),
    log: () => {},
    ...over,
  }
  return { runner: new ShowRunner(deps, dir), calls }
}

test('first template loads, Next fires scene, profile and Companion', async () => {
  const { runner, calls } = setup()
  assert.equal(runner.show.name, 'Basic')
  assert.equal(runner.index, 0)
  await runner.next()
  assert.equal(runner.index, 1)
  assert.deepEqual(calls, ['scene Presenter', 'profile default', 'press 1/0/2'])
})

test('rehearsal walks the steps and fires nothing, panic included', async () => {
  const { runner, calls } = setup()
  runner.setRehearsal(true)
  await runner.next()
  await runner.panic()
  assert.equal(runner.index, 1)
  assert.deepEqual(calls, [])
  assert.ok(runner.lastFired.every((f) => f.reason?.startsWith('rehearsal')))
})

test('panic: auto-mix off, mutes, safe scene', async () => {
  const { runner, calls } = setup()
  await runner.panic()
  assert.deepEqual(calls, ['auto off', 'mute i.0', 'mute i.1', 'scene Safe'])
  assert.ok(runner.panicAt)
})

test('preflight lights: green, amber, red', () => {
  const { runner } = setup({ outputLive: () => false })
  const [a, b, c] = runner.show.steps.map((s) => runner.preflight(s).light)
  assert.equal(a, 'green')
  assert.equal(b, 'amber') // zoom not live
  assert.equal(c, 'red') // scene missing in OBS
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
