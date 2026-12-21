import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_ROOM, saveReceivers, loadRoom } from '../src/room/config.js'
import { createWirelessDrivers, WIRELESS_MAKES } from '../src/wireless/wireless.js'

const good = { id: 'rack-a', label: 'Rack A', host: '10.0.0.5', port: 2202, channels: 4, driver: 'shure-cmd' }
const known = WIRELESS_MAKES.map((m) => m.id)

test('saveReceivers writes the list and keeps other settings', () => {
  const d = mkdtempSync(join(tmpdir(), 'rx-')); const p = join(d, 'room.json')
  writeFileSync(p, JSON.stringify({ obs: { url: 'ws://x:4455' }, wireless: { dryRun: false } }))
  assert.deepEqual(saveReceivers(p, [good], known), { ok: true })
  const j = JSON.parse(readFileSync(p, 'utf8'))
  assert.equal(j.obs.url, 'ws://x:4455'); assert.equal(j.wireless.dryRun, false); assert.equal(j.wireless.receivers[0].id, 'rack-a')
  assert.equal(loadRoom(p).wireless.receivers[0].driver, 'shure-cmd')
})

test('saveReceivers refuses bad input', () => {
  const d = mkdtempSync(join(tmpdir(), 'rx-')); const p = join(d, 'room.json')
  for (const bad of [{ ...good, id: 'a b' }, { ...good, host: 'a/b' }, { ...good, port: 0 }, { ...good, channels: 9 }, { ...good, driver: 'sennheiser' }])
    assert.equal(saveReceivers(p, [bad], known).ok, false)
  assert.equal(saveReceivers(p, [good, { ...good, id: 'RACK-A' }], known).ok, false, 'duplicate names')
  assert.equal(saveReceivers(p, 'x', known).ok, false)
})

test('each receiver gets the driver of its own make; unknown makes are skipped and logged', () => {
  const logs: string[] = []
  const cfg = { ...DEFAULT_ROOM.wireless, receivers: [good, { ...good, id: 'odd', driver: 'nope' }, { ...good, id: 'nohost', host: '' }] }
  const ds = createWirelessDrivers(cfg, (m) => logs.push(m))
  assert.deepEqual(ds.map((d) => d.id), ['rack-a'])
  assert.ok(logs.some((l) => l.includes('"odd"')))
})
