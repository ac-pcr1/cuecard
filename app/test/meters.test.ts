import { test } from 'node:test'
import assert from 'node:assert/strict'
import { byteToDb, decodeVu } from '../src/dlz/meters.js'

test('byte scale: 254 = 0 dBFS, 1/80 per dB', () => {
  assert.equal(byteToDb(254), 0)
  assert.ok(Math.abs(byteToDb(Math.round(254 * (1 - 6 / 80))) - -6) < 0.2)
  assert.equal(byteToDb(0), -80)
})

test('decodes VU envelope, stereo strips take the louder side', () => {
  const b = (xs: number[]) => Buffer.from(xs).toString('base64')
  const f = decodeVu({ cmd: 'VU', args: { 'i.gain': b([254, 127, 0, 0]), 'p.post': b([100, 200, 0, 0, 0, 0]), 'm.post': b([254, 254]) } }, 1)!
  assert.equal(f.levels['i.0'].gain, 0)
  assert.equal(f.levels['i.1'].gain, byteToDb(127))
  assert.equal(f.levels['p.0'].post, byteToDb(200))
  assert.equal(f.levels['m'].post, 0)
})

test('ignores junk', () => {
  assert.equal(decodeVu({ cmd: 'VU', args: { foo: 'bar' } }), null)
  assert.equal(decodeVu(null), null)
})
