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

import { ShowHistory } from '../src/show/history.js'
import { validateShow } from '../src/show/show.js'
import { SettingsBackup } from '../src/room/backup.js'
import { writeFileSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'

const mkShow = (name: string, titles: string[]) => validateShow({ name, steps: titles.map((t, i) => ({ id: `s${i}`, title: t })) })

test('show history: newest first, restores the exact show, collapses quick edits, shares snapshots', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hist-'))
  const h = new ShowHistory(dir)
  const t0 = Date.parse('2026-12-20T10:00:00Z')
  h.record('saved', mkShow('Gala', ['Open', 'Talk']), t0)
  h.record('edited', mkShow('Gala', ['Open', 'Talk', 'Q&A']), t0 + 60_000)
  h.record('edited', mkShow('Gala', ['Open', 'Talk', 'Q&A', 'Close']), t0 + 120_000)
  h.record('started', mkShow('Gala', ['Open', 'Talk', 'Q&A', 'Close']), t0 + 3_600_000)
  assert.deepEqual(h.list().map((e) => e.event), ['started', 'edited', 'saved'], 'two quick edits became one entry')
  assert.equal(h.list()[1].steps, 4)
  assert.equal(h.list()[0].hash, h.list()[1].hash, 'same content, one snapshot')
  assert.equal(readdirSync(dir).filter((f) => f.endsWith('.json') && f !== 'index.json').length, 2)
  assert.deepEqual(h.get(h.list()[2].id)!.steps.map((s) => s.title), ['Open', 'Talk'])
  assert.equal(h.get('nope'), null)
  const again = new ShowHistory(dir)
  assert.equal(again.list().length, 3, 'survives a reload')
})

test('show history: only keeps snapshots that an entry still points at', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hist-'))
  const h = new ShowHistory(dir)
  for (let i = 0; i < 305; i++) h.record('saved', mkShow('S' + i, ['a']), 1_000_000 + i * 1_000_000)
  assert.equal(h.list().length, 300)
  assert.equal(readdirSync(dir).filter((f) => f !== 'index.json').length, 300)
})

test('settings backup carries saved screen layouts and pictures, and restores them', () => {
  const root = mkdtempSync(join(tmpdir(), 'bk-'))
  const state = join(root, 'state')
  const mk = () => new SettingsBackup({ roomPath: join(root, 'room.json'), profilesDir: join(root, 'profiles'), presentersDir: join(root, 'presenters'), stateDir: state })
  writeFileSync(join(root, 'room.json'), '{}')
  const sl = new ScreenLayouts(state)
  const img = 'data:image/png;base64,iVBORw0KGgo='
  sl.save('Lunchroom', [fingerprintOf(B)], img)
  const file = mk().export('t')
  assert.equal(file.screenLayouts?.layouts.length, 1)
  assert.equal(file.screenLayouts?.images['lunchroom'], img)
  assert.ok(mk().describe(file).summary?.some((s) => /screen layout/.test(s)))
  const root2 = mkdtempSync(join(tmpdir(), 'bk-'))
  const r = new SettingsBackup({ roomPath: join(root2, 'room.json'), profilesDir: join(root2, 'p'), presentersDir: join(root2, 'q'), stateDir: join(root2, 'state') }).restore(JSON.parse(JSON.stringify(file)))
  assert.ok(r.ok && r.restored.some((s) => /screen layout/.test(s)))
  const back = new ScreenLayouts(join(root2, 'state'))
  assert.equal(back.layouts[0].name, 'Lunchroom')
  assert.equal(back.image('lunchroom'), img)
})
