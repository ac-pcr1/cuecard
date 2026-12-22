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

test('decodes a real DLZ Creator frame: empty args, levels in data, in/pl/smp strip names', () => {
  // Captured from a DLZ Creator (4 mic, build 1240): args is an empty object and the levels are in data.
  const frame = {
    cmd: 'VU', id: 0, args: {},
    data: {
      'in.pre': 'AAAAAA==', 'in.gain': 'AAAAAA==', 'in.post': 'AAAAAA==', 'in.gate': 'wsLCwg==', 'in.comp': '/v7+/g==',
      'pl.pre': 'AAAAAAAA', 'pl.post': 'AAAAAAAA', 'smp.pre': 'AAA=', 'smp.post': 'AAA=', 'm.pre': 'AAA=', 'm.post': 'AAA=',
    },
  }
  const f = decodeVu(frame, 1)!
  assert.ok(f)
  assert.deepEqual(Object.keys(f.levels).sort(), ['i.0', 'i.1', 'i.2', 'i.3', 'm', 'p.0', 'p.1', 'p.2', 's'])
  assert.equal(f.levels['i.3'].post, -80)
  const loud = decodeVu({ cmd: 'VU', args: {}, data: { 'in.post': Buffer.from([254, 0, 0, 0]).toString('base64') } }, 1)!
  assert.equal(loud.levels['i.0'].post, 0)
})

test('ignores junk', () => {
  assert.equal(decodeVu({ cmd: 'VU', args: { foo: 'bar' } }), null)
  assert.equal(decodeVu(null), null)
})
