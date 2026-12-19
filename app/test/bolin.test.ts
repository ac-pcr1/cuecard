import { test } from 'node:test'
import assert from 'node:assert/strict'
import { startFakeBolinHttp } from './fake-bolin-http.js'
import { BolinHttpCamera, loginSign, moveBody, zoomBody, focusBody, autoFocusBody, presetBody, homeBody } from '../src/camera/bolin.js'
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
