import { test } from 'node:test'
import assert from 'node:assert/strict'
import { YamahaDm3, parseChannel, tokens, toDb, fromDb } from '../src/mixer/yamaha-dm3.js'
import { MIXER_MAKES, createMixer } from '../src/mixer/mixer.js'
import { FakeDm3 } from './fake-dm3.js'

const until = async (f: () => boolean, ms = 3000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)) } }

async function rig(dry = true) {
  const dm = new FakeDm3()
  dm.params.set('InCh/Fader/Level 0 0', -1000); dm.params.set('InCh/Fader/On 0 0', 1)
  dm.params.set('InCh/Fader/Level 1 0', -32768); dm.params.set('InCh/Fader/On 1 0', 0)
  const port = await dm.listen()
  const logs: string[] = []
  const m = new YamahaDm3({ host: '127.0.0.1', port, dryRun: dry, map: { 'i.0': 'InCh 1', 'i.1': 'InCh 2', 'i.2': 'InCh 3' }, log: (l) => logs.push(l) })
  m.connect()
  await until(() => m.status === 'ready')
  return { dm, m, logs, done: () => { m.close(); dm.stop() } }
}

test('values and words: dB conversion, silence, channel names, quoted tokens', () => {
  assert.equal(toDb(-1000), -10); assert.equal(toDb(-32768), -96); assert.equal(toDb(0), 0)
  assert.equal(fromDb(-10), -1000); assert.equal(fromDb(-96), -32768); assert.equal(fromDb(40), 600)
  assert.deepEqual(parseChannel('InCh 3'), { section: 'InCh', index: 2 })
  assert.deepEqual(parseChannel('FxRtnCh 4'), { section: 'FxRtnCh', index: 3 }); assert.equal(parseChannel('InCh 17'), null); assert.equal(parseChannel('Mtx 1'), null); assert.equal(parseChannel('InCh 0'), null); assert.equal(parseChannel('Delete 1'), null); assert.equal(parseChannel('nope'), null)
  assert.deepEqual(tokens('OK devinfo productname "DM 3 \\"x\\""'), ['OK', 'devinfo', 'productname', 'DM 3 "x"'])
  assert.ok(MIXER_MAKES.some((m) => m.id === 'yamaha-dm3'))
  const m = createMixer('yamaha-dm3', { host: '' }); assert.ok(m instanceof YamahaDm3); m.close()
})

test('syncs levels and mutes (On is the opposite of mute), reads the model, tolerates a missing channel', async () => {
  const r = await rig()
  try {
    assert.equal(r.m.model, 'DM3')
    assert.equal(r.m.num('i.0.mix'), -10); assert.equal(r.m.num('i.0.mute'), 0)
    assert.equal(r.m.num('i.1.mix'), -96); assert.equal(r.m.num('i.1.mute'), 1)
    assert.equal(r.m.state.has('i.2.mix'), false, 'channel 3 does not exist on the fake: ERROR is fine')
  } finally { r.done() }
})

test('dry run: reads go out, writes are logged as the exact RCP line and never sent', async () => {
  const r = await rig(true)
  try {
    const seen: any[] = []; r.m.on('write', (b, dry) => seen.push([b, dry]))
    assert.deepEqual(r.m.set('i.0.mix', -20), { ok: true })
    assert.deepEqual(r.m.set('i.0.mute', 1), { ok: true })
    await until(() => seen.length >= 1)
    await new Promise((x) => setTimeout(x, 200))
    assert.ok(r.logs.some((l) => l.includes('set MIXER:Current/InCh/Fader/Level 0 0 -2000')))
    assert.ok(r.logs.some((l) => l.includes('set MIXER:Current/InCh/Fader/On 0 0 0')))
    assert.ok(!r.dm.received.some((l) => l.startsWith('set ')), 'nothing reached the console')
    assert.equal(seen[0][1], true)
  } finally { r.done() }
})

test('live: writes reach the console, desk moves come back as changes, -inf is real', async () => {
  const r = await rig(false)
  try {
    const ch: Array<[string, any]> = []; r.m.on('change', (k, v) => ch.push([k, v]))
    r.m.set('i.0.mix', -96); r.m.set('i.1.mute', 0)
    await until(() => r.dm.received.some((l) => l === 'set MIXER:Current/InCh/Fader/On 1 0 1'))
    assert.ok(r.dm.received.includes('set MIXER:Current/InCh/Fader/Level 0 0 -32768'))
    await until(() => r.m.num('i.0.mix') === -96)
    r.dm.desk('InCh/Fader/Level', 0, 0, -600) // somebody pushes the fader
    await until(() => r.m.num('i.0.mix') === -6)
    assert.ok(ch.some(([k, v]) => k === 'i.0.mix' && v === -6))
    // out-of-range and unknown things are refused
    assert.equal(r.m.set('i.0.mix', 'x' as any).ok, false)
    assert.equal(r.m.set('i.0.gain', 30).ok, false)
    assert.equal(r.m.set('p.0.mix', 0).ok, false)
    r.m.set('i.0.mix', 40); await until(() => r.dm.received.includes('set MIXER:Current/InCh/Fader/Level 0 0 600'))
  } finally { r.done() }
})

test('scenes: names are read, recall by label or short name, a desk recall shows up', async () => {
  const r = await rig(false)
  try {
    await until(() => r.m.snapshots.length === 3, 5000)
    assert.deepEqual(r.m.snapshots, ['A1 Intro', 'A2 Panel', 'A4 Close'])
    assert.deepEqual(r.m.command('SNAP_LOAD', { name: 'A2 Panel' }), { ok: true })
    assert.deepEqual(r.m.command('SNAP_LOAD', { name: 'a4' }), { ok: true })
    await until(() => r.dm.recalled.length === 2)
    assert.deepEqual(r.dm.recalled, ['scene_a 1', 'scene_a 3'])
    await until(() => r.m.state.get('snapshot') === 'A4 Close')
    assert.equal(r.m.command('SNAP_LOAD', { name: 'Nope' }).ok, false)
    assert.equal(r.m.command('FORMAT_SD').ok, false)
  } finally { r.done() }
})

test('scene recall in dry run is only logged', async () => {
  const r = await rig(true)
  try {
    await until(() => r.m.snapshots.length === 3, 5000)
    assert.deepEqual(r.m.command('SNAP_LOAD', { name: 'A1' }), { ok: true, dryRun: true })
    assert.ok(r.logs.some((l) => l.includes('ssrecall_ex scene_a 0')))
    assert.equal(r.dm.recalled.length, 0)
  } finally { r.done() }
})

test('a console that skips replies still becomes ready; losing the link clears state and reconnects', async () => {
  const dm = new FakeDm3(); dm.silent = true
  const port = await dm.listen()
  const m = new YamahaDm3({ host: '127.0.0.1', port, dryRun: true })
  m.connect()
  try {
    await until(() => m.status === 'ready', 6000)
    assert.equal(m.state.size, 0)
    for (const c of dm.clients) c.destroy()
    await until(() => m.status === 'disconnected')
    await until(() => m.status === 'ready', 9000)
  } finally { m.close(); dm.stop() }
})

test('Setup saves the mixer make, address and channel map, and refuses nonsense', async () => {
  const { mkdtempSync, writeFileSync, readFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { saveMixer } = await import('../src/room/config.js')
  const p = join(mkdtempSync(join(tmpdir(), 'mx-')), 'room.json')
  writeFileSync(p, JSON.stringify({ dlz: { host: '', port: 80, driver: 'mackie-dlz' }, keep: 1 }))
  const ok = saveMixer(p, { driver: 'yamaha-dm3', host: ' 10.0.0.5 ', port: 49280, map: { 'i.0': 'InCh 1', 'p.0': 'InCh 5', 'p.1': '', m: 'St 1' } }, MIXER_MAKES)
  assert.deepEqual(ok, { ok: true })
  const j = JSON.parse(readFileSync(p, 'utf8'))
  assert.deepEqual(j.dlz, { host: '10.0.0.5', port: 49280, driver: 'yamaha-dm3', map: { 'i.0': 'InCh 1', 'p.0': 'InCh 5', m: 'St 1' } })
  assert.equal(j.keep, 1)
  const bad = (e: any) => (saveMixer(p, { driver: 'yamaha-dm3', host: 'x', port: 49280, map: { 'i.0': 'InCh 1' }, ...e }, MIXER_MAKES) as any).reason
  assert.match(bad({ map: { 'i.0': 'InCh 99' } }), /not a channel/)
  assert.match(bad({ map: { 'i.0': 'InCh 1', 'i.1': 'InCh 1' } }), /two things/)
  assert.match(bad({ map: { x: 'InCh 1' } }), /not a channel of ours/)
  assert.match(bad({ driver: 'nope' }), /unknown mixer make/)
  assert.match(bad({ port: 0 }), /port/)
  // switching back to a make with no map drops the map
  assert.deepEqual(saveMixer(p, { driver: 'mackie-dlz', host: '1.2.3.4', port: 80 }, MIXER_MAKES), { ok: true })
  assert.equal(JSON.parse(readFileSync(p, 'utf8')).dlz.map, undefined)
})
