import { test } from 'node:test'
import assert from 'node:assert/strict'
import { startFakeBolin } from './fake-bolin.js'
import { moveFrame, zoomFrame, focusFrame, autoFocusFrame, homeFrame, presetFrame, ViscaIpCamera } from '../src/camera/visca.js'

const hex = (b: Buffer) => b.toString('hex')
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

test('VISCA frames are byte-exact', () => {
  assert.equal(hex(moveFrame(-1, 1, 8)), '810106010808' + '0101ff')
  assert.equal(hex(moveFrame(1, -1, 8)), '810106010808' + '0202ff')
  assert.equal(hex(moveFrame(0, 0, 8)), '810106010808' + '0303ff')
  assert.equal(hex(moveFrame(1, 0, 99)).slice(0, 12), '810106011814', 'speeds clamp to 24 pan / 20 tilt')
  assert.equal(hex(zoomFrame(1, 5)), '81010407' + '25ff')
  assert.equal(hex(zoomFrame(-1, 5)), '81010407' + '35ff')
  assert.equal(hex(zoomFrame(0, 5)), '81010407' + '00ff')
  assert.equal(hex(homeFrame()), '81010604ff')
  assert.equal(hex(presetFrame('recall', 3)), '8101043f0202ff')
  assert.equal(hex(presetFrame('save', 3)), '8101043f0102ff')
  assert.equal(hex(focusFrame(1)), '8101040802ff')
  assert.equal(hex(focusFrame(-1)), '8101040803ff')
  assert.equal(hex(focusFrame(0)), '8101040800ff')
  assert.equal(hex(autoFocusFrame(true)), '8101043802ff')
  assert.equal(hex(autoFocusFrame(false)), '8101043803ff')
})

test('visca-ip driver: connects, sends frames, refuses before connect, notices a dropped camera', async () => {
  const fake = await startFakeBolin()
  const cam = new ViscaIpCamera('127.0.0.1', fake.port, () => {})
  assert.equal(cam.recallPreset(1).ok, false)
  assert.ok(cam.recallPreset(1).reason)
  cam.connect()
  for (let i = 0; i < 40 && cam.status !== 'connected'; i++) await wait(50)
  assert.equal(cam.status, 'connected')
  assert.equal(cam.recallPreset(2).ok, true)
  await wait(100)
  assert.ok(fake.frames.some((f) => hex(f) === '8101043f0201ff'))
  fake.close()
  for (let i = 0; i < 40 && cam.status === 'connected'; i++) await wait(50)
  assert.notEqual(cam.status, 'connected')
  cam.close()
})

// ---- Task 2: CameraControl and config
import { EventEmitter } from 'node:events'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CameraControl, createDriver, type CameraDriver, type CameraStatus } from '../src/camera/camera.js'
import { loadRoom } from '../src/room/config.js'

function stub(status: CameraStatus = 'connected') {
  const calls: string[] = []
  const d = Object.assign(new EventEmitter(), {
    status,
    connect() {}, close() {},
    move: (p: number, t: number, s: number) => (calls.push(`move ${p} ${t} ${s}`), { ok: true }),
    zoom: (dir: number, s: number) => (calls.push(`zoom ${dir} ${s}`), { ok: true }),
    focus: (dir: number) => (calls.push(`focus ${dir}`), { ok: true }),
    autoFocus: (on: boolean) => (calls.push(`af ${on}`), { ok: true }),
    home: () => (calls.push('home'), { ok: true }),
    recallPreset: (n: number) => (calls.push(`recall ${n}`), { ok: true }),
    savePreset: (n: number) => (calls.push(`save ${n}`), { ok: true }),
  }) as unknown as CameraDriver & { status: CameraStatus }
  return { d, calls }
}
const ctl = (d: CameraDriver | null, over: Partial<ConstructorParameters<typeof CameraControl>[1]> = {}) =>
  new CameraControl(d, { presets: 16, dryRun: false, log: () => {}, ...over })

test('presets outside 1..N or not whole numbers are refused and nothing is sent', () => {
  const { d, calls } = stub()
  const c = ctl(d)
  for (const n of [0, 17, -1, 2.5, NaN]) {
    const r = c.recall(n)
    assert.equal(r.ok, false, String(n))
    assert.ok(r.reason)
  }
  assert.deepEqual(calls, [])
  assert.equal(c.recall(3).ok, true)
  assert.equal(c.lastPreset, 3)
})

test('saving a preset needs confirm', () => {
  const { d, calls } = stub()
  const c = ctl(d)
  assert.equal(c.save(3, false).ok, false)
  assert.deepEqual(calls, [])
  assert.equal(c.save(3, true).ok, true)
  assert.deepEqual(calls, ['save 3'])
})

test('dry run reports ok + dryRun, sends nothing, keeps lastPreset', () => {
  const { d, calls } = stub()
  const c = ctl(d, { dryRun: true })
  assert.deepEqual(c.recall(3), { ok: true, dryRun: true })
  assert.deepEqual(calls, [])
  assert.equal(c.lastPreset, null)
})

test('no driver: not-configured and every command refused; down camera refused with a reason', () => {
  const none = ctl(null)
  assert.equal(none.status, 'not-configured')
  assert.equal(none.recall(1).ok, false)
  assert.equal(none.move(1, 0, 8).ok, false)
  const { d } = stub('down')
  const r = ctl(d).recall(1)
  assert.equal(r.ok, false)
  assert.match(r.reason ?? '', /not connected/)
})

test('bad speeds are refused', () => {
  const { d, calls } = stub()
  const c = ctl(d)
  assert.equal(c.move(1, 0, 0).ok, false)
  assert.equal(c.move(1, 0, NaN).ok, false)
  assert.deepEqual(calls, [])
})

test('dead-man: movement stops by itself unless it keeps being asked for', async () => {
  const { d, calls } = stub()
  const c = ctl(d, { deadmanMs: 50 })
  c.move(1, 0, 8)
  await wait(120)
  assert.ok(calls.includes('move 0 0 1'), 'stopped pan/tilt')
  assert.ok(calls.includes('zoom 0 1'), 'stopped zoom')
  calls.length = 0
  for (let i = 0; i < 4; i++) { c.move(1, 0, 8); await wait(25) }
  assert.ok(!calls.includes('move 0 0 1'), 'kept moving while refreshed')
  c.move(0, 0, 1)
  calls.length = 0
  await wait(120)
  assert.deepEqual(calls, [], 'explicit stop cancels the timer')
  c.stop()
})

test('camera config defaults and CAMERA_DRY_RUN=0', () => {
  const p = join(mkdtempSync(join(tmpdir(), 'cam-')), 'room.json')
  writeFileSync(p, '{}')
  const c = loadRoom(p)
  assert.equal(c.camera.port, 5678)
  assert.equal(c.camera.presets, 16)
  assert.equal(c.camera.dryRun, true)
  assert.equal(c.camera.driver, 'visca-ip')
  process.env.CAMERA_DRY_RUN = '0'
  try { assert.equal(loadRoom(p).camera.dryRun, false) } finally { delete process.env.CAMERA_DRY_RUN }
  assert.equal(createDriver(c.camera, () => {}), null, 'no host: no driver')
  assert.equal(createDriver({ ...c.camera, host: '127.0.0.1', driver: 'nope' }, () => {}), null)
  assert.ok(createDriver({ ...c.camera, host: '127.0.0.1' }, () => {}))
})

import { parseCue, describeCue } from '../src/room/cues.js'

test('cam cues parse and describe', () => {
  assert.deepEqual(parseCue('cam preset 3'), { kind: 'cam', action: 'preset', n: 3 })
  assert.deepEqual(parseCue('cam home'), { kind: 'cam', action: 'home' })
  for (const bad of ['cam preset 0', 'cam preset x', 'cam preset', 'cam fly']) assert.equal(typeof parseCue(bad), 'string', bad)
  assert.equal(describeCue({ kind: 'cam', action: 'preset', n: 3 }), 'Camera preset 3')
})

import { mkdirSync } from 'node:fs'
import { App } from '../src/app.js'
import { Room } from '../src/room/room.js'
import { DEFAULT_ROOM } from '../src/room/config.js'

test('a cam cue goes to the camera even when the mixer is not connected', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'camroom-'))
  mkdirSync(join(dir, 'shows'))
  const app = new App({ host: '', port: 80, dryRun: true, profilesDir: join(process.cwd(), 'profiles') })
  const room = new Room(app, { ...DEFAULT_ROOM }, join(process.cwd(), 'profiles'), join(dir, 'shows'), () => {})
  try {
    room.show.setShow({ name: 'C', steps: [{ id: 'a', title: 'A', cues: ['cam preset 2'] }] })
    const r = await room.show.goTo(0)
    assert.equal(r.fired?.[0].ok, false)
    assert.equal(r.fired?.[0].reason, 'camera not configured')
  } finally { room.stop(); app.stop() }
})

import { readFileSync } from 'node:fs'
import { Access } from '../src/server/access.js'
import { startHttp } from '../src/server/http.js'

function bootHttp(port: number, canControl = true, dryRun = true) {
  const dir = mkdtempSync(join(tmpdir(), 'camhttp-'))
  mkdirSync(join(dir, 'shows'))
  const roomPath = join(dir, 'room.json')
  writeFileSync(roomPath, '{}')
  const app = new App({ host: '', port: 80, dryRun: true, profilesDir: join(process.cwd(), 'profiles') })
  const room = new Room(app, { ...DEFAULT_ROOM }, join(process.cwd(), 'profiles'), join(dir, 'shows'), () => {})
  const s = stub()
  ;(room as any).camera = new CameraControl(s.d, { presets: 16, dryRun, log: () => {} })
  const access = new Access(DEFAULT_ROOM.control)
  if (!canControl) access.canControl = () => false
  const server = startHttp(app, room, access, port, '127.0.0.1', join(process.cwd(), 'public'), roomPath)
  return { roomPath, calls: s.calls, close: () => { server.close(); server.closeAllConnections?.(); room.stop(); app.stop() } }
}
const cpost = (port: number, path: string, body: unknown = {}) =>
  fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, json: await r.json() as any }))

test('GET /api/camera reports status, presets and control', async () => {
  const s = bootHttp(18121)
  try {
    const j = await (await fetch('http://127.0.0.1:18121/api/camera')).json() as any
    assert.equal(j.status, 'connected')
    assert.equal(j.presets, 16)
    assert.equal(j.control, true)
    assert.equal(j.dryRun, true)
  } finally { s.close() }
})

test('camera POSTs: recall ok (dry run), bad preset refused, save needs confirm, live sends', async () => {
  const s = bootHttp(18122)
  try {
    assert.deepEqual((await cpost(18122, '/api/camera/preset/3/recall')).json, { ok: true, dryRun: true })
    assert.equal((await cpost(18122, '/api/camera/preset/99/recall')).json.ok, false)
    assert.equal((await cpost(18122, '/api/camera/preset/3/save')).json.ok, false)
    assert.deepEqual(s.calls, [])
  } finally { s.close() }
  const live = bootHttp(18123, true, false)
  try {
    await cpost(18123, '/api/camera/preset/3/recall')
    await cpost(18123, '/api/camera/preset/3/save', { confirm: true })
    await cpost(18123, '/api/camera/move', { pan: 1, tilt: 0, speed: 8 })
    await cpost(18123, '/api/camera/zoom', { dir: -1, speed: 3 })
    await cpost(18123, '/api/camera/focus', { dir: 1 })
    await cpost(18123, '/api/camera/autofocus/on')
    await cpost(18123, '/api/camera/home')
    assert.deepEqual(live.calls, ['recall 3', 'save 3', 'move 1 0 8', 'zoom -1 3', 'focus 1', 'af true', 'home'])
    assert.equal((await cpost(18123, '/api/camera/move', { pan: 5, tilt: 0, speed: 8 })).json.ok, false)
  } finally { live.close() }
})

test('a watch-only device gets 403 on every camera POST', async () => {
  const s = bootHttp(18124, false, false)
  try {
    for (const p of ['/api/camera/move', '/api/camera/zoom', '/api/camera/focus', '/api/camera/autofocus/on', '/api/camera/home', '/api/camera/preset/1/recall', '/api/camera/preset/1/save'])
      assert.equal((await cpost(18124, p, { pan: 1, tilt: 0, speed: 8, dir: 1, confirm: true })).status, 403, p)
    assert.deepEqual(s.calls, [])
  } finally { s.close() }
})

test('devices/save takes cameraHost and cameraPort; bad port refused', async () => {
  const s = bootHttp(18125)
  try {
    assert.equal((await cpost(18125, '/api/devices/save', { cameraHost: '10.0.0.9', cameraPort: 5678 })).json.ok, true)
    const j = JSON.parse(readFileSync(s.roomPath, 'utf8'))
    assert.equal(j.camera.host, '10.0.0.9')
    assert.equal(j.camera.port, 5678)
    assert.equal((await cpost(18125, '/api/devices/save', { cameraPort: 0 })).json.ok, false)
  } finally { s.close() }
})

test('proportional move eases up to the target and down to a stop, never overshooting', async () => {
  const { slew } = await import('../src/camera/camera.js')
  let v = 0; const up: number[] = []
  for (let i = 0; i < 8 && v !== 1; i++) { v = slew(v, 1); up.push(v) }
  assert.deepEqual(up, [0.2, 0.4, 0.6, 0.8, 1])
  const down: number[] = []
  for (let i = 0; i < 8 && v !== 0; i++) { v = slew(v, 0); down.push(v) }
  assert.deepEqual(down, [0.7, 0.4, 0.1, 0])
  assert.equal(slew(0.05, 0.1), 0.1, 'close enough lands on the target')
  assert.equal(slew(-0.5, 0.5), -0.2, 'reversing passes through zero at the slower-down rate')
})

test('moveAnalog: ramps through the driver, refuses bad numbers, stops on zero, dry run sends nothing', async () => {
  const a: string[] = []
  const d: any = Object.assign(new EventEmitter(), { status: 'connected', connect() {}, close() {}, move: (p: number, t: number, s: number) => (a.push(`move ${p} ${t} ${s}`), { ok: true }), moveAnalog: (x: number, y: number, s: number) => (a.push(`analog ${x} ${y} ${s}`), { ok: true }), zoom: () => ({ ok: true }) })
  const c = ctl(d, { rampMs: 10, deadmanMs: 500 })
  assert.equal(c.moveAnalog(NaN, 0, 6).ok, false)
  assert.equal(c.moveAnalog(0, 0, 0).ok, false)
  assert.equal(c.moveAnalog(5, -5, 6).ok, true, 'out of range is clamped')
  await wait(450)
  assert.equal(a[0], 'analog 0.04 -0.04 6')
  assert.ok(a.includes('analog 1 -1 6'), 'reached full')
  assert.equal(a.filter((x) => x === 'analog 1 -1 6').length, 1, 'not repeated once there')
  c.moveAnalog(0, 0, 6)
  await wait(350)
  assert.equal(a.at(-1), 'analog 0 0 6', 'eased to a full stop')
  c.stop()
  const dry = stub(); const cd = ctl(dry.d, { dryRun: true, rampMs: 10 })
  assert.deepEqual(cd.moveAnalog(1, 1, 6), { ok: true, dryRun: true })
  await wait(40); assert.deepEqual(dry.calls, [])
  cd.stop()
})

test('moveAnalog: the dead-man stops a ramp that is not refreshed', async () => {
  const a: string[] = []
  const d: any = Object.assign(new EventEmitter(), { status: 'connected', connect() {}, close() {}, move: (p: number, t: number) => (a.push(`move ${p} ${t}`), { ok: true }), moveAnalog: (x: number) => (a.push(`analog ${x}`), { ok: true }), zoom: () => ({ ok: true }) })
  const c = ctl(d, { rampMs: 10, deadmanMs: 60 })
  c.moveAnalog(1, 0, 6)
  await wait(200)
  assert.ok(a.includes('move 0 0'), 'told to stop')
  const n = a.length; await wait(60)
  assert.equal(a.length, n, 'ramp is no longer running')
  c.stop()
})

test('nudge: small exact moves only, refuses big, zero and non-numbers, dry run sends nothing', () => {
  const calls: string[] = []
  const d: any = Object.assign(new EventEmitter(), { status: 'connected', connect() {}, close() {}, nudge: (p: number, t: number) => (calls.push(`nudge ${p} ${t}`), { ok: true }) })
  const c = ctl(d)
  assert.equal(c.nudge(2, -1).ok, true)
  assert.deepEqual(calls, ['nudge 2 -1'])
  for (const [p, t] of [[11, 0], [0, -10.5], [0, 0], [NaN, 1]]) assert.equal(c.nudge(p, t).ok, false, `${p},${t}`)
  assert.equal(calls.length, 1)
  assert.deepEqual(ctl(d, { dryRun: true }).nudge(1, 1), { ok: true, dryRun: true })
  assert.equal(calls.length, 1)
  const noNudge: any = Object.assign(new EventEmitter(), { status: 'connected', connect() {}, close() {}, move: () => ({ ok: true }) })
  assert.match(ctl(noNudge).nudge(1, 0).reason ?? '', /cannot nudge/)
})
