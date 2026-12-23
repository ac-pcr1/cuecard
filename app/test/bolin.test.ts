import { test } from 'node:test'
import assert from 'node:assert/strict'
import { startFakeBolinHttp } from './fake-bolin-http.js'
import { BolinHttpCamera, loginSign, moveBody, analogMoveBody, nudgeBody, zoomBody, focusBody, autoFocusBody, presetBody, homeBody } from '../src/camera/bolin.js'
import { createDriver } from '../src/camera/camera.js'
import { DEFAULT_ROOM } from '../src/room/config.js'

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const until = async (f: () => boolean, ms = 2000) => { const t = Date.now(); while (!f() && Date.now() - t < ms) await wait(10) }

test('bolin bodies match the documented shapes', () => {
  assert.deepEqual(moveBody(-1, 1, 6), { PTZFMoveInfo: { Mode: 1, SuperfineSpeed: 126, Direction: 'LeftUp' } })
  assert.equal(moveBody(0, 0, 1).PTZFMoveInfo.Direction, 'Stop')
  assert.equal(moveBody(1, 0, 99).PTZFMoveInfo.SuperfineSpeed, 255)
  assert.deepEqual(zoomBody(1, 20), { PTZFZoomInfo: { Speed: 8, Direction: 'Tele' } })
  assert.equal(zoomBody(-1, 3).PTZFZoomInfo.Direction, 'Wide')
  assert.equal(focusBody(-1).PTZFFocusInfo.Direction, 'Near')
  assert.equal(autoFocusBody(true).PTZFFocusInfo.Direction, 'Auto')
  assert.deepEqual(presetBody('recall', 3), { PresetInfo: { Action: 'Call', Name: 'preset3', Number: 3 } })
  assert.equal(presetBody('save', 300).PresetInfo.Number, 255)
  assert.equal(presetBody('save', 2).PresetInfo.Action, 'Set')
  assert.deepEqual(homeBody(), { GoHomeInfo: { Action: 'GoHome' } })
  assert.match(loginSign('pw', 'abc'), /^[0-9a-f]{32}$/)
})

test('bolin-http: logs in, sends commands, refuses before connect', async () => {
  const fake = await startFakeBolinHttp()
  const cam = new BolinHttpCamera('127.0.0.1', fake.port, 'admin', 'secret', () => {}, 100)
  assert.equal(cam.recallPreset(1).ok, false, 'refused before login')
  cam.connect()
  await until(() => cam.status === 'connected')
  assert.equal(cam.status, 'connected')
  assert.equal(cam.recallPreset(2).ok, true)
  cam.move(1, 0, 4)
  await until(() => fake.calls.some((c) => c.cmd === 'ReqSetPTZFMove'))
  assert.deepEqual(fake.calls.find((c) => c.cmd === 'ReqSetPTZFPreset').content.PresetInfo, { Action: 'Call', Name: 'preset2', Number: 2 })
  assert.equal(fake.calls.find((c) => c.cmd === 'ReqSetPTZFMove').content.PTZFMoveInfo.Direction, 'Right')
  cam.close(); fake.close()
})

test('bolin-http: wrong password stays down; stale token logs in again; dead camera goes down', async () => {
  const fake = await startFakeBolinHttp()
  const bad = new BolinHttpCamera('127.0.0.1', fake.port, 'admin', 'nope', () => {}, 100)
  bad.connect()
  await until(() => bad.status === 'down' && fake.logins === 0, 500)
  await wait(50)
  assert.equal(bad.status, 'down')
  bad.close()

  const cam = new BolinHttpCamera('127.0.0.1', fake.port, 'admin', 'secret', () => {}, 60000)
  cam.connect()
  await until(() => cam.status === 'connected')
  fake.expireToken()
  cam.home()
  await until(() => fake.calls.some((c) => c.cmd === 'ReqGoHome'))
  assert.ok(fake.calls.some((c) => c.cmd === 'ReqGoHome'), 'retried after re-login')
  assert.equal(fake.logins, 2)
  fake.close()
  cam.home()
  await until(() => cam.status === 'down')
  assert.equal(cam.status, 'down')
  cam.close()
})

test('createDriver picks bolin-http', () => {
  const d = createDriver({ ...DEFAULT_ROOM.camera, host: '127.0.0.1', driver: 'bolin-http' }, () => {})
  assert.ok(d instanceof BolinHttpCamera)
})

test('bolin-http advanced: groups, capability-driven fields, writes, position, preset names', async () => {
  const fake = await startFakeBolinHttp()
  const cam = new BolinHttpCamera('127.0.0.1', fake.port, 'admin', 'secret', () => {}, 100)
  cam.connect()
  await until(() => cam.status === 'connected')
  try {
  const a = cam.advanced
  assert.ok(a.groups().some((g) => g.id === 'exposure') && a.groups().some((g) => g.id === 'srt' && g.list))
  const ex = await a.read('exposure')
  const mode = ex.fields.find((f) => f.key === 'Mode')!
  assert.equal(mode.type, 'enum')
  assert.deepEqual(mode.options, [{ value: 0, label: 'Auto' }, { value: 1, label: 'Manual' }])
  const comp = ex.fields.find((f) => f.key === 'ExCompLevel')!
  assert.deepEqual([comp.type, comp.min, comp.max], ['range', -50, 50])
  assert.equal(ex.fields.find((f) => f.key === 'Gain')!.readonly, true)
  assert.equal(ex.fields.find((f) => f.key === 'SmartExposure')!.type, 'bool', 'no capability entry: inferred from the value')
  assert.deepEqual(await a.write('exposure', { Mode: 1 }), { ok: true })
  assert.equal(((await a.read('exposure')).values as any).Mode, 1)
  const srt = await a.read('srt')
  assert.equal((srt.values as any[]).length, 2)
  await a.write('srt', { Channel: 1, Enable: true, Port: 9000 })
  assert.deepEqual(((await a.read('srt')).values as any[])[1], { Channel: 1, Enable: true, Port: 9000, Passphrase: '' })
  assert.deepEqual((await a.write('srt', { Enable: true })), { ok: false, reason: 'say which channel' })
  assert.deepEqual(await a.position(), { pan: 0, tilt: 0, zoom: 0 })
  await a.goto({ pan: 10, tilt: 5, zoom: 100 })
  assert.deepEqual(fake.calls.find((c) => c.cmd === 'ReqSetPTZFPosition').content.PTZFPosition.PanPosition, 10)
  assert.deepEqual(await a.position(), { pan: 10, tilt: 5, zoom: 100 }, 'tilt round-trips: what goto sets is what position reads')
  await a.goto({ pan: -4.25, tilt: -16.83, zoom: 521 })
  assert.deepEqual(await a.position(), { pan: -4.25, tilt: -16.83, zoom: 521 })
  assert.deepEqual(await a.presets(), [{ number: 2, name: 'Wide' }])
  cam.savePreset(4, 'Host close')
  await until(() => fake.calls.some((c) => c.cmd === 'ReqSetPTZFPreset'))
  assert.equal(fake.calls.find((c) => c.cmd === 'ReqSetPTZFPreset').content.PresetInfo.Name, 'Host close')
  } finally { cam.close(); fake.close() }
})

test('bolin analog move: nearest of 8 directions, speed follows the push, Mode 1', () => {
  assert.deepEqual(analogMoveBody(1, 0, 6), { PTZFMoveInfo: { Mode: 1, SuperfineSpeed: 126, Direction: 'Right' } })
  assert.equal(analogMoveBody(-0.5, 0.05, 6).PTZFMoveInfo.Direction, 'Left')
  assert.equal(analogMoveBody(-0.5, 0.5, 6).PTZFMoveInfo.Direction, 'LeftUp')
  assert.equal(analogMoveBody(0.1, -0.6, 6).PTZFMoveInfo.Direction, 'Down')
  assert.equal(analogMoveBody(0.3, 0, 6).PTZFMoveInfo.SuperfineSpeed, 38)
  assert.equal(analogMoveBody(0, 0, 6).PTZFMoveInfo.Direction, 'Stop')
  assert.equal(analogMoveBody(9, 9, 99).PTZFMoveInfo.SuperfineSpeed, 255)
})
test('bolin-http: a burst of moves goes out in order, one at a time, and the stop is always last', async () => {
  const fake = await startFakeBolinHttp()
  const cam = new BolinHttpCamera('127.0.0.1', fake.port, 'admin', 'secret', () => {}, 100)
  cam.connect()
  await until(() => cam.status === 'connected')
  fake.calls.length = 0
  for (let i = 1; i <= 20; i++) cam.moveAnalog(i / 20, 0, 6)
  cam.moveAnalog(0, 0, 6)
  await until(() => fake.calls.at(-1)?.content?.PTZFMoveInfo?.Direction === 'Stop')
  const all = fake.calls.filter((c) => c.cmd === 'ReqSetPTZFMove').map((c) => c.content.PTZFMoveInfo)
  assert.equal(all.at(-1).Direction, 'Stop', 'stop is last')
  const moves = all.filter((m) => m.Direction !== 'Stop').map((m) => m.SuperfineSpeed)
  assert.deepEqual(moves, [...moves].sort((x, y) => x - y), 'never out of order')
  assert.ok(moves.length < 21, 'queued moves were merged, not all sent')
  cam.close(); fake.close()
})


test('bolin nudge body is a relative move in degrees, clamped to what the camera accepts', () => {
  assert.deepEqual(nudgeBody(2, -1), { PTZFRelPosition: { PanPosition: 2, TiltPosition: -1, PanTiltSpeed: 60 } })
  assert.equal(nudgeBody(500, -500).PTZFRelPosition.PanPosition, 100)
  assert.equal(nudgeBody(500, -500).PTZFRelPosition.TiltPosition, -100)
})

test('bolin-http: preset recall with speed sets the speed first, keeps zoom speed, and reports an empty preset', async () => {
  const fake = await startFakeBolinHttp({ refusePreset: 6 })
  const logs: string[] = []
  const cam = new BolinHttpCamera('127.0.0.1', fake.port, 'admin', 'secret', (m) => logs.push(m), 100)
  cam.connect()
  await until(() => cam.status === 'connected')
  const [a, b] = await Promise.all([cam.recallPresetAsync(2, 1), cam.recallPresetAsync(3, 1)])
  assert.equal(a.ok && b.ok, true)
  const names = fake.calls.map((c) => c.cmd).filter((c) => /Preset/.test(c))
  assert.deepEqual(names, ['ReqGetPTZFPresetSpeed', 'ReqSetPTZFPresetSpeed', 'ReqSetPTZFPreset', 'ReqSetPTZFPreset'], 'speed set once, then both recalls in order')
  assert.deepEqual(fake.calls.find((c) => c.cmd === 'ReqSetPTZFPresetSpeed').content.PTZFPresetSpeed, { PresetSpeed: 1, PresetZoomSpeed: 4 })
  const bad = await cam.recallPresetAsync(6, 2)
  assert.equal(bad.ok, false)
  assert.match(bad.reason ?? '', /refused/)
  assert.ok(logs.some((l) => /preset 6 at speed 2 FAILED/.test(l)))
  assert.equal(cam.status, 'connected', 'a refused preset does not take the camera down')
  cam.close(); fake.close()
})
