import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadRoom, saveAddresses } from '../src/room/config.js'

const tmp = () => join(mkdtempSync(join(tmpdir(), 'cfg-')), 'room.json')

test('loadRoom without a dlz key defaults to empty host, port 80', () => {
  const p = tmp()
  writeFileSync(p, '{"room":"X"}')
  const c = loadRoom(p)
  assert.equal(c.dlz.host, '')
  assert.equal(c.dlz.port, 80)
})

test('saveAddresses trims, writes, and keeps unknown keys', () => {
  const p = tmp()
  writeFileSync(p, '{"room":"X","custom":1}')
  const r = saveAddresses(p, { dlzHost: ' 10.0.0.5 ', obsUrl: 'ws://10.0.0.6:4455' })
  assert.deepEqual(r, { ok: true })
  const j = JSON.parse(readFileSync(p, 'utf8'))
  assert.equal(j.dlz.host, '10.0.0.5')
  assert.equal(j.obs.url, 'ws://10.0.0.6:4455')
  assert.equal(j.room, 'X')
  assert.equal(j.custom, 1)
})

test('saveAddresses refuses an OBS url without ws:// and leaves the file alone', () => {
  const p = tmp()
  writeFileSync(p, '{"room":"X"}')
  const before = readFileSync(p, 'utf8')
  assert.equal(saveAddresses(p, { obsUrl: 'http://x' }).ok, false)
  assert.equal(readFileSync(p, 'utf8'), before)
})

test('saveAddresses creates a missing file, refuses to overwrite invalid JSON', () => {
  const p = tmp()
  assert.equal(saveAddresses(p, { companionUrl: 'http://10.0.0.7:8000' }).ok, true)
  assert.equal(JSON.parse(readFileSync(p, 'utf8')).companion.url, 'http://10.0.0.7:8000')
  const q = tmp()
  writeFileSync(q, 'not json')
  assert.equal(saveAddresses(q, { dlzHost: '1.2.3.4' }).ok, false)
  assert.equal(readFileSync(q, 'utf8'), 'not json')
  assert.equal(existsSync(q + '.tmp'), false)
})

test('saveAddresses refuses out-of-range DLZ ports', () => {
  const p = tmp()
  writeFileSync(p, '{}')
  assert.equal(saveAddresses(p, { dlzPort: 0 }).ok, false)
  assert.equal(saveAddresses(p, { dlzPort: 70000 }).ok, false)
})

test('old seeded output names are shown with the short names; custom ones are left alone', () => {
  const p = tmp()
  writeFileSync(p, JSON.stringify({ outputs: [
    { id: 'screens', label: 'Building screens (NDI)', kind: 'manual', note: 'old' },
    { id: 'inhouse', label: 'In-house platform (SRT)', kind: 'manual', note: 'old' },
    { id: 'public', label: 'Public stream', kind: 'stream' },
    { id: 'x', label: 'My own', kind: 'manual', note: 'keep' },
  ] }))
  const o = loadRoom(p).outputs
  assert.deepEqual(o.map((x) => x.label), ['NDI', 'SRT stream', 'Stream', 'My own'])
  assert.equal(o[0].note, 'OBS NDI output (DistroAV)')
  assert.equal(o[3].note, 'keep')
})
