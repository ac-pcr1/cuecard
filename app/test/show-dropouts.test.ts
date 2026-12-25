/** A mixer drop-out, or a press that lands while a step is still being sent. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ShowRunner, type ShowDeps } from '../src/show/show.js'
import { App } from '../src/app.js'
import { Room } from '../src/room/room.js'
import { Access } from '../src/server/access.js'
import { DEFAULT_ROOM } from '../src/room/config.js'
import { startHttp } from '../src/server/http.js'
import { DlzConnection } from '../src/dlz/connection.js'
import { AutoMixEngine } from '../src/engine/automix.js'
import { DEFAULT_PROFILE, mergeProfile } from '../src/engine/profile.js'
import { FadeRunner } from '../src/engine/fade.js'
import { startFakeDlz } from './fake-dlz.js'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function dirWith(steps: unknown[], extra: Record<string, unknown> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'cue-drop-'))
  mkdirSync(join(dir, 'templates'), { recursive: true })
  writeFileSync(join(dir, 'templates', 't.json'), JSON.stringify({ name: 'T', steps, ...extra }))
  return dir
}

/** A mixer the test can drop, with a camera recall that waits until the test lets it finish. */
function rig() {
  const r = { up: true, auto: true, muted: new Set<string>(), sent: [] as string[], release: () => {}, hold: false }
  const gate = () => (r.hold ? new Promise<void>((done) => { r.release = done }) : Promise.resolve())
  const deps = {
    room: { ...DEFAULT_ROOM, outputs: [], safe: { obsScene: 'Safe', muteMics: ['i.0', 'i.1'], autoMixOff: true, companion: [] } },
    log() {},
    mixerReady: () => r.up,
    metersArriving: () => r.up, obsConnected: () => true, obsScenes: () => ['Wide', 'Safe'], outputLive: () => false,
    profileExists: () => true, presenterExists: () => true, companionConfigured: () => false, cameraStatus: () => 'connected', cameraPresets: () => 9,
    runCue: async (c: { kind: string; key?: string; value?: unknown }) => {
      if (c.kind === 'cam') { await gate(); r.sent.push('camera') } else r.sent.push(`${c.key}=${c.value}`)
      return { ok: true }
    },
    setScene: async (n: string) => { await gate(); r.sent.push(`scene ${n}`); return { ok: true } },
    stopFades() {},
    autoMixOff: () => { r.auto = false },
    autoMixOn: () => { if (!r.up) return { ok: false, reason: 'mixer not synchronized' }; r.auto = true; return { ok: true } },
    autoMixIsOn: () => r.auto,
    micMuted: (ch: string) => (r.up ? r.muted.has(ch) : null),
    muteMic: (ch: string) => { if (!r.up) return { ok: false, reason: 'mixer not synchronized' }; r.muted.add(ch); r.sent.push(`mute ${ch}`); return { ok: true } },
    unmuteMic: (ch: string) => { if (!r.up) return { ok: false, reason: 'mixer not synchronized' }; r.muted.delete(ch); r.sent.push(`unmute ${ch}`); return { ok: true } },
  } as unknown as ShowDeps
  return { r, deps }
}
const slowSteps = [{ id: 'a', title: 'One', camera: 1, cues: ['unmute mic1'] }, { id: 'b', title: 'Two', cues: ['unmute mic2'] }]

test('SAFE while a step is still being sent stops the rest of that step', async () => {
  const { r, deps } = rig()
  const run = new ShowRunner(deps, dirWith(slowSteps))
  r.hold = true
  const step = run.next()
  await sleep(5)
  const releaseCamera = r.release
  r.hold = false
  await run.safe()
  releaseCamera()
  await step
  assert.ok(!r.sent.includes('i.0.mute=0'), `the step unmuted a mic after SAFE: ${r.sent}`)
  assert.deepEqual([...r.muted].sort(), ['i.0', 'i.1'])
  assert.ok(run.lastFired.some((f) => f.what === 'Mute i.0'), 'SAFE stays the thing shown')
})

test('SAFE during a slow scene change leaves the safe scene showing', async () => {
  const { r, deps } = rig()
  const run = new ShowRunner(deps, dirWith([{ id: 'a', title: 'One', scene: 'Wide' }]))
  r.hold = true
  const step = run.next()
  await sleep(5)
  const releaseScene = r.release
  r.hold = false
  await run.safe()
  releaseScene()
  await step
  assert.equal(r.sent.filter((s) => s.startsWith('scene')).at(-1), 'scene Safe')
})

test('Next while a step is still being sent is refused, then allowed once it is done', async () => {
  const { r, deps } = rig()
  const run = new ShowRunner(deps, dirWith(slowSteps))
  r.hold = true
  const step = run.next()
  await sleep(5)
  const second = await run.next()
  assert.equal(second.ok, false)
  assert.equal(run.index, 0)
  r.hold = false
  r.release()
  await step
  assert.equal((await run.next()).ok, true)
  assert.equal(run.index, 1)
})

test('a step stuck for too long can be taken over, and its leftover cues are not sent', async () => {
  const { r, deps } = rig()
  const run = new ShowRunner(deps, dirWith(slowSteps))
  run.takeOverMs = 10
  r.hold = true
  const step = run.next()
  await sleep(30)
  const releaseCamera = r.release
  r.hold = false
  assert.equal((await run.next()).ok, true)
  releaseCamera()
  await step
  assert.ok(r.sent.includes('i.1.mute=0'))
  assert.ok(!r.sent.includes('i.0.mute=0'), 'the old step must not carry on over the new one')
})

test('pressing SAFE twice still lets Resume put auto-mix and the mics back', async () => {
  const { r, deps } = rig()
  const run = new ShowRunner(deps, dirWith(slowSteps))
  await run.next()
  await run.safe()
  await run.safe()
  await run.resume()
  assert.equal(r.auto, true)
  assert.deepEqual([...r.muted], [])
})

test('Resume leaves a mic muted that was already muted before SAFE', async () => {
  const { r, deps } = rig()
  const run = new ShowRunner(deps, dirWith(slowSteps))
  await run.next()
  r.muted.add('i.1')
  await run.safe()
  await run.resume()
  assert.deepEqual([...r.muted], ['i.1'])
})

test('SAFE, Next, SAFE again: Resume still unmutes what the first SAFE muted', async () => {
  const { r, deps } = rig()
  const run = new ShowRunner(deps, dirWith([{ id: 'a', title: 'One' }, { id: 'b', title: 'Two' }]))
  await run.next()
  await run.safe()
  await run.next()
  await run.safe()
  await run.resume()
  assert.deepEqual([...r.muted], [])
})

test('SAFE with the mixer down mutes the mics when it comes back, and survives a restart', async () => {
  const { r, deps } = rig()
  const dir = dirWith(slowSteps)
  const run = new ShowRunner(deps, dir)
  await run.next()
  r.up = false
  const fired = await run.safe()
  assert.ok(fired.some((f) => !f.ok), 'the failed mutes are reported')
  const again = new ShowRunner(deps, dir)
  r.up = true
  again.mixerBack()
  assert.deepEqual([...r.muted].sort(), ['i.0', 'i.1'])
  assert.ok(again.lastFired.some((f) => /Mute i\.0/.test(f.what) && f.ok))
})

test('mixer back with SAFE off sends nothing', async () => {
  const { r, deps } = rig()
  const run = new ShowRunner(deps, dirWith(slowSteps))
  await run.next()
  r.sent.length = 0
  run.mixerBack()
  assert.deepEqual(r.sent, [])
})

test('Resume with the mixer down stays in SAFE so it can be pressed again', async () => {
  const { r, deps } = rig()
  const run = new ShowRunner(deps, dirWith(slowSteps))
  await run.next()
  await run.safe()
  r.up = false
  r.sent.length = 0
  const fired = await run.resume()
  assert.equal(fired[0]?.ok, false)
  assert.ok(run.safeAt, 'still in SAFE')
  assert.deepEqual(r.sent, [])
  r.up = true
  await run.resume()
  assert.equal(run.safeAt, null)
  assert.deepEqual([...r.muted], [])
  assert.equal(r.auto, true)
})

test('SAFE pressed while Resume is still running stays in SAFE', async () => {
  const { r, deps } = rig()
  const run = new ShowRunner(deps, dirWith([{ id: 'a', title: 'One', scene: 'Wide' }]))
  await run.next()
  await run.safe()
  r.hold = true
  const resuming = run.resume()
  await sleep(5)
  const releaseScene = r.release
  r.hold = false
  await run.safe()
  releaseScene()
  await resuming
  assert.ok(run.safeAt)
  assert.equal(r.sent.filter((s) => s.startsWith('scene')).at(-1), 'scene Safe')
})

test('a write still waiting when the mixer drops is not sent after it comes back', async () => {
  const sim = startFakeDlz(0 + 8613)
  const mixer = new DlzConnection({ host: '127.0.0.1', port: 8613, dryRun: false })
  try {
    const ready = () => new Promise<void>((done) => mixer.once('ready', () => done()))
    const first = ready()
    mixer.connect()
    await first
    const second = ready()
    mixer.set('i.0.mute', 1)
    ;(mixer as unknown as { socket: { io: { engine: { close(): void } } } }).socket.io.engine.close() // the link drops before the write goes out
    await second
    await sleep(200)
    assert.deepEqual(sim.writes.filter((w) => 'i.0.mute' in w), [])
  } finally {
    mixer.close()
    sim.close()
  }
})

test('after a drop-out, ducking starts from the fader as it is now', () => {
  const profile = mergeProfile(DEFAULT_PROFILE, { beds: [{ ch: 'p.0', baseDb: -10 }] })
  const e = new AutoMixEngine(profile)
  e.duckOn = true
  const faders: Record<string, number> = { 'p.0.mix': -10 }
  const fader = (k: string) => faders[k] ?? 0
  const talk = (at: number) => e.onMeters({ at, levels: { 'i.0': { gain: -10, pre: -10, post: -10 } } } as never)
  let now = 1000
  for (let i = 0; i < 5; i++, now += 250) { talk(now); for (const a of e.tick(now, fader)) faders[a.key] = a.value }
  assert.ok(faders['p.0.mix']! < -10, 'ducking is under way')
  e.forgetMixer()
  faders['p.0.mix'] = -40 // moved on the desk while the app could not see it
  talk(now)
  for (const a of e.tick(now, fader)) assert.ok(a.value <= -15, `jumped the music back to ${a.value} dB`)
})

test('a fade cut off by a drop-out says so', async () => {
  let up = true
  const failed: string[] = []
  const fades = new FadeRunner({ get: () => (up ? 0 : null), set: () => (up ? { ok: true } : { ok: false, reason: 'mixer not synchronized' }), dryRun: () => false, log() {}, failed: (k, why) => failed.push(`${k}: ${why}`) }, { stepMs: 5 })
  fades.start('p.0.mix', -40, 500)
  up = false
  await sleep(30)
  assert.deepEqual(failed, ['p.0.mix: mixer not synchronized'])
})

test('End show cancels cues that were still waiting', async () => {
  const dir = dirWith([{ id: 'a', title: 'One', cues: ['after 0.15s unmute mic1'] }])
  const app = new App({ host: '', port: 80, dryRun: true, profilesDir: join(dir, 'templates') })
  const room = new Room(app, { ...DEFAULT_ROOM, outputs: [] }, join(dir, 'templates'), dir, () => {})
  const server = startHttp(app, room, new Access(DEFAULT_ROOM.control, join(dir, 'unlock.json')), 0, '127.0.0.1', join(dir, 'templates'), join(dir, 'room.json'))
  await new Promise<void>((done) => server.once('listening', () => done()))
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  try {
    const sent: string[] = []
    ;(room.show as unknown as { deps: ShowDeps }).deps.runCue = async (c) => { sent.push(c.kind); return { ok: true } }
    await fetch(`${url}/api/show/next`, { method: 'POST' })
    await fetch(`${url}/api/outputs/stop-all`, { method: 'POST' })
    await sleep(250)
    assert.deepEqual(sent, [])
  } finally {
    server.closeAllConnections()
    server.close()
    room.stop()
    app.stop()
  }
})

const two = [{ id: 'a', title: 'One', cues: ['unmute mic1', 'unmute mic2'] }, { id: 'b', title: 'Two' }]

test('what a step could not send is sent again only when asked, and only that', async () => {
  const { r, deps } = rig()
  let down = true
  deps.runCue = async (c) => { const key = (c as { key: string }).key; if (down && key === 'i.1.mute') return { ok: false, reason: 'mixer not connected' }; r.sent.push(key); return { ok: true } }
  const run = new ShowRunner(deps, dirWith(two))
  await run.next()
  assert.deepEqual(run.state().failed, ['Cue: i.1.mute = 0'])
  down = false
  r.sent.length = 0
  run.mixerBack()
  assert.deepEqual(r.sent, [], 'nothing goes out on its own')
  assert.equal((await run.sendFailed()).ok, true)
  assert.deepEqual(r.sent, ['i.1.mute'])
  assert.deepEqual(run.state().failed, [])
  assert.equal((await run.sendFailed()).ok, false)
})

test('failed cues are not sent during SAFE, and are forgotten on the next step', async () => {
  const { r, deps } = rig()
  deps.runCue = async () => ({ ok: false, reason: 'mixer not connected' })
  const run = new ShowRunner(deps, dirWith(two))
  await run.next()
  await run.safe()
  r.sent.length = 0
  assert.equal((await run.sendFailed()).ok, false)
  assert.equal(run.state().failed.length, 2)
  await run.resume()
  await run.next()
  assert.deepEqual(run.state().failed, [])
})

test('cues cut off by SAFE can be sent after Resume', async () => {
  const { r, deps } = rig()
  const run = new ShowRunner(deps, dirWith(slowSteps))
  r.hold = true
  const step = run.next()
  await sleep(5)
  const releaseCamera = r.release
  r.hold = false
  await run.safe()
  releaseCamera()
  await step
  assert.deepEqual(run.state().failed, ['Cue: i.0.mute = 0'])
  await run.resume()
  await run.sendFailed()
  assert.ok(r.sent.includes('i.0.mute=0'))
})

test('Next after SAFE keeps the mics muted and says so; Unmute puts them and auto-mix back', async () => {
  const { r, deps } = rig()
  const run = new ShowRunner(deps, dirWith([{ id: 'a', title: 'One' }, { id: 'b', title: 'Two' }]))
  await run.next()
  await run.safe()
  assert.deepEqual(run.state().safeLeft, [], 'Resume covers it while SAFE is on')
  assert.equal(run.unmuteSafe().ok, false)
  await run.next()
  assert.deepEqual([...r.muted].sort(), ['i.0', 'i.1'])
  assert.deepEqual(run.state().safeLeft, ['i.0', 'i.1'])
  assert.equal(run.unmuteSafe().ok, true)
  assert.deepEqual([...r.muted], [])
  assert.equal(r.auto, true)
  assert.deepEqual(run.state().safeLeft, [])
})

test('a mic someone unmutes is no longer offered, and reset keeps the rest', async () => {
  const { r, deps } = rig()
  const run = new ShowRunner(deps, dirWith([{ id: 'a', title: 'One' }, { id: 'b', title: 'Two' }]))
  await run.next()
  await run.safe()
  await run.next()
  r.muted.delete('i.0')
  run.micOpened('i.0')
  run.reset()
  assert.deepEqual(run.state().safeLeft, ['i.1'])
})

test('a fade cut short can be run again', async () => {
  const { deps } = rig()
  const run = new ShowRunner(deps, dirWith([{ id: 'a', title: 'One', cues: ['fade player1 -20 over 3s'] }]))
  await run.next()
  run.fadeStopped('p.0.mix', 'mixer not synchronized')
  assert.equal(run.state().failed.length, 1)
  assert.equal(run.lastFired.at(-1)?.ok, false)
})
