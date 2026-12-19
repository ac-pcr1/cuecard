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
