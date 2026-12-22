import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkWrite, WriteQueue, ALLOWED_COMMANDS } from '../src/dlz/guard.js'

test('allow-list: faders, mutes, gain, AutoMix only', () => {
  assert.deepEqual(checkWrite('i.0.mix', -3), { ok: true, value: -3 })
  assert.deepEqual(checkWrite('m.mix', 20), { ok: true, value: 6 }, 'clamped to +6')
  assert.deepEqual(checkWrite('i.0.mix', -200), { ok: true, value: -200 }, 'exactly -200 is the console\'s off')
  assert.deepEqual(checkWrite('i.0.mix', -150), { ok: true, value: -96 }, 'other very low values stay clamped to -96')
  assert.deepEqual(checkWrite('i.0.mix', -201), { ok: true, value: -96 })
  assert.deepEqual(checkWrite('i.0.aux.0.value', -200), { ok: true, value: -200 }, 'a send takes the off value too')
  assert.deepEqual(checkWrite('i.0.aux.0.value', -150), { ok: true, value: -96 }, 'but any other very low value is clamped')
  assert.deepEqual(checkWrite('i.0.pan', -200), { ok: true, value: 0 }, 'no other key gets the off value')
  assert.deepEqual(checkWrite('i.1.gain', 90.4), { ok: true, value: 80 })
  assert.equal(checkWrite('settings.ndi.mode', 3).ok, false)
  assert.equal(checkWrite('i.0.eq.b1.type', 'bell').ok, false, 'band type stays read-only')
  assert.equal(checkWrite('i.9.mix', 0).ok, false)
  assert.equal(checkWrite('lock', 1).ok, false)
})

test('dangerous commands are never allowed', () => {
  for (const c of ['FORMAT_SD', 'FORMAT_USB', 'FACTORY_RESET', 'FIRMWARE_UPDATE', 'SNAP_DELETE', 'PRESET_DELETE'])
    assert.equal(ALLOWED_COMMANDS.has(c), false, c)
})

test('queue coalesces and rate-limits per key', () => {
  let t = 1000
  const sent: Array<Record<string, unknown>> = []
  const q = new WriteQueue((b) => sent.push(b), 100, () => t)
  q.enqueue('i.0.mix', -1)
  q.enqueue('i.0.mix', -2)
  q.enqueue('i.1.mix', -5)
  q.flush()
  assert.deepEqual(sent, [{ 'i.0.mix': -2, 'i.1.mix': -5 }])
  q.enqueue('i.0.mix', -3)
  t += 50
  q.flush()
  assert.equal(sent.length, 1, 'too soon')
  t += 60
  q.flush()
  assert.deepEqual(sent[1], { 'i.0.mix': -3 })
  q.stop()
})
