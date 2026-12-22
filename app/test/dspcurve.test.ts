import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { decodeVu } from '../src/dlz/meters.js'

const src = readFileSync(join(process.cwd(), 'public', 'dspcurve.js'), 'utf8')
const m: { exports: any } = { exports: {} }
new Function('module', src)(m)
const C = m.exports

test('a peaking band gives its gain at its centre and ~0 dB far away; Q sets the width', () => {
  const b = { freq: 1000, gain: 6, q: 1 }
  assert.ok(Math.abs(C.bandDb(b, 1000) - 6) < 0.05)
  assert.ok(Math.abs(C.bandDb(b, 20)) < 0.2 && Math.abs(C.bandDb(b, 20000)) < 1.5)
  const narrow = C.bandDb({ ...b, q: 8 }, 1500), wide = C.bandDb({ ...b, q: 0.5 }, 1500)
  assert.ok(wide > narrow, 'a wider band is still raised further from the centre')
  assert.ok(C.bandDb({ freq: 1000, gain: -5, q: 2 }, 1000) < -4.9)
})

test('the high-pass is -3 dB at its corner and falls away below it', () => {
  assert.ok(Math.abs(C.hpDb(100, 100) + 3) < 0.2)
  assert.ok(C.hpDb(100, 50) < -10 && C.hpDb(100, 1000) > -0.1)
})

test("Mic 1's captured EQ (HP 69 Hz; 218 Hz +4.9 Q1.89; 1.05 kHz -5.1 Q3.12; 11.83 kHz +1.5 Q11.7) has the DLZ picture's shape", () => {
  const eq = { hp: { freq: 69, on: true }, bands: [{ freq: 218, gain: 4.9, q: 1.89, on: true }, { freq: 1050, gain: -5.1, q: 3.12, on: true }, { freq: 11830, gain: 1.5, q: 11.68, on: true }] }
  assert.ok(C.eqDb(eq, 218) > 3.5, 'bump at 218 Hz')
  assert.ok(C.eqDb(eq, 1050) < -4, 'dip at 1.05 kHz')
  assert.ok(C.eqDb(eq, 20) < -10, 'rolled off at 20 Hz')
  assert.ok(Math.abs(C.eqDb(eq, 4000)) < 1.5, 'flat in between')
  eq.bands[0].on = false
  assert.ok(C.eqDb(eq, 218) < 1, 'a bypassed band is left out')
})

test('compressor and gate curves', () => {
  assert.equal(C.compOut(-40, -20, 4, 0, 0), -40)
  assert.equal(C.compOut(0, -20, 4, 0, 0), -15)
  assert.equal(C.compOut(-40, -20, 4, 0, 6), -34, 'make-up gain adds')
  const soft = C.compOut(-20, -20, 4, 1, 0), hard = C.compOut(-20, -20, 4, 0, 0)
  assert.ok(soft < hard && soft > -23, 'a soft knee eases in around the threshold')
  assert.equal(C.gateOut(-10, -30, -40, 0), -10)
  assert.equal(C.gateOut(-50, -30, -40, 0), -90)
  assert.ok(Math.abs(C.compOut(0, -20, C.ratioFor(-15, -20, 0), 0, 0) + 15) < 0.2, 'ratioFor inverts the curve')
  assert.equal(C.ratioFor(-30, -20, 0), 20, 'a point on or under the 1:1 line means the top ratio')
})

test('meter frames carry the compressor and gate taps (254 = no gain change)', () => {
  const b64 = (a: number[]) => Buffer.from(a).toString('base64')
  const f = decodeVu({ cmd: 'VU', args: {}, data: { 'in.dynin': b64([135, 28, 0, 0]), 'in.dynout': b64([135, 0, 0, 0]), 'in.comp': b64([254, 254, 254, 254]), 'in.gate': b64([254, 194, 194, 194]) } })!
  assert.ok(Math.abs(f.levels['i.0'].dynin! - 80 * (135 / 254 - 1)) < 0.01)
  assert.ok(Math.abs(f.levels['i.0'].comp!) < 0.5)
  assert.ok(f.levels['i.1'].gate! < -15)
})

test('the console page uses the graph script and writes through the guarded keys', () => {
  const html = readFileSync(join(process.cwd(), 'public', 'console.html'), 'utf8')
  assert.ok(html.includes('<script src="/dspcurve.js"></script>'))
  for (const k of ['eq.hp.freq', 'comp.thresh', 'comp.ratio', 'comp.gain', 'gate.thresh', 'gate.depth']) assert.ok(html.includes(k), k)
})

test('de-esser notch: gain at its frequency, nothing far away', () => {
  assert.ok(C.bandDb({ freq: 6400, gain: -12, q: 4.5 }, 6400) < -11.9)
  assert.ok(Math.abs(C.bandDb({ freq: 6400, gain: -12, q: 4.5 }, 200)) < 0.2)
})

test('the page draws a de-esser graph, on/off switches and the attack/release envelope', () => {
  const html = readFileSync(join(process.cwd(), 'public', 'console.html'), 'utf8')
  for (const s of ['function dsGraph', "swBtn('ds.bypass'", "swBtn('eq.bypass'", "swBtn('eq.hp.bypass'", 'envPoly', 'ds.thresh', 'ds.range', 'ds.freq']) assert.ok(html.includes(s), s)
})
