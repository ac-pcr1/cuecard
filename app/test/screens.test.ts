import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { matchScreens, fingerprintOf, ScreenLayouts, type Monitor } from '../src/room/screens.js'

const mon = (index: number, name: string, width: number, height: number, x: number, y = 0): Monitor => ({ index, name, width, height, x, y, label: `${name} ${width}x${height}` })
const A = mon(0, 'Control', 1920, 1080, 0), B = mon(1, 'Left TV', 1920, 1080, 1920), C = mon(2, 'Right TV', 1920, 1080, 3840)

test('matchScreens finds screens by fingerprint even when the numbering changes', () => {
  const saved = [fingerprintOf(B), fingerprintOf(C)]
  const renumbered = [mon(2, 'Control', 1920, 1080, 0), mon(0, 'Left TV', 1920, 1080, 1920), mon(1, 'Right TV', 1920, 1080, 3840)]
  const r = matchScreens(saved, renumbered)
  assert.deepEqual(r.indices, [0, 1])
  assert.equal(r.missing.length, 0)
})

test('matchScreens falls back to name+size when a screen moved, and reports ones that are gone', () => {
  const saved = [fingerprintOf(B), fingerprintOf(C)]
  const r = matchScreens(saved, [A, mon(1, 'Left TV', 1920, 1080, 0, 1080)])
  assert.deepEqual(r.indices, [1])
  assert.equal(r.missing[0].name, 'Right TV')
})

test('matchScreens never uses one monitor for two saved screens', () => {
  const twin = (i: number, x: number) => mon(i, 'Generic PnP Monitor', 1920, 1080, x)
  const r = matchScreens([fingerprintOf(twin(0, 0)), fingerprintOf(twin(1, 1920))], [twin(0, 0), twin(1, 1920)])
  assert.deepEqual(r.indices, [0, 1])
})

test('layouts save, replace by name, keep or drop the image, survive a reload', () => {
  const dir = mkdtempSync(join(tmpdir(), 'screens-'))
  const s = new ScreenLayouts(dir)
  const img = 'data:image/png;base64,iVBORw0KGgo='
  const a = s.save('Lunchroom', [fingerprintOf(B), fingerprintOf(C)], img)
  assert.ok(a.ok && a.layout.image && a.layout.id === 'lunchroom')
  assert.equal(s.image('lunchroom'), img)
  const b = s.save('lunchroom', [fingerprintOf(B)])
  assert.ok(b.ok && b.layout.image && b.layout.rev === 2, 'same name replaces, image kept')
  assert.equal(s.layouts.length, 1)
  assert.equal(new ScreenLayouts(dir).layouts[0].screens.length, 1)
  const c = s.save('Lunchroom', [fingerprintOf(B)], null)
  assert.ok(c.ok && !c.layout.image && s.image('lunchroom') === null)
  assert.equal(s.save('', [fingerprintOf(B)]).ok, false)
  assert.equal(s.save('x', []).ok, false)
  assert.equal(s.save('x', [fingerprintOf(B)], 'data:text/html;base64,AAAA').ok, false)
  assert.ok(s.remove('lunchroom'))
  assert.equal(s.layouts.length, 0)
})
