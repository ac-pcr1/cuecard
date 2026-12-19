import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadRoom } from '../src/room/config.js'
import { validateShow } from '../src/show/show.js'

test('KGO room config points at the simulators and lists the four outputs', () => {
  const c = loadRoom(join(process.cwd(), 'room.kgo.json'))
  assert.equal(c.room, 'KGO Event Presentation')
  assert.equal(c.dlz.host, '127.0.0.1')
  assert.equal(c.dlz.port, 8089)
  assert.equal(c.obs.url, 'ws://127.0.0.1:4455')
  assert.deepEqual(c.outputs.map((o) => o.id), ['zoom', 'screens', 'public', 'inhouse'])
  assert.equal(c.panic.obsScene, 'Safe')
})

test('KGO show template is valid, uses the five scenes, and presses only page 1', () => {
  const show = validateShow(JSON.parse(readFileSync(join(process.cwd(), 'shows', 'templates', 'kgo-presentation.json'), 'utf8')))
  assert.deepEqual(show.steps.map((s) => s.id), ['pre', 'welcome', 'talk', 'slides', 'qa', 'close'])
  for (const s of show.steps) {
    assert.ok(['Holding', 'Presenter', 'Slides', 'Wide', 'Safe'].includes(s.scene ?? ''), `${s.id} scene ${s.scene}`)
    for (const p of s.companion ?? []) assert.equal(p.page, 1)
  }
})

test('KGO config addresses the simulated camera; steps recall presets through the camera field, all within 16', () => {
  const c = loadRoom(join(process.cwd(), 'room.kgo.json'))
  assert.equal(c.camera.host, '127.0.0.1')
  assert.equal(c.camera.port, 8081)
  assert.equal(c.camera.driver, 'bolin-http')
  const show = validateShow(JSON.parse(readFileSync(join(process.cwd(), 'shows', 'templates', 'kgo-presentation.json'), 'utf8')))
  assert.deepEqual(show.steps.map((s) => [s.id, s.camera]), [['pre', 1], ['welcome', 2], ['talk', 3], ['slides', undefined], ['qa', 1], ['close', undefined]])
  for (const st of show.steps) assert.equal(st.cues, undefined, 'presets use the camera field, not cue lines')
})

test('KGO config lists two simulated Shure receivers, dry run on', () => {
  const c = loadRoom(join(process.cwd(), 'room.kgo.json'))
  assert.equal(c.wireless.driver, 'shure-cmd')
  assert.equal(c.wireless.dryRun, true)
  assert.deepEqual(c.wireless.receivers.map((r) => [r.id, r.host, r.port, r.channels]), [['rx1', '127.0.0.1', 2202, 2], ['rx2', '127.0.0.1', 2203, 2]])
})

test('KGO config records the Dante network note and starts with no routes', () => {
  const c = loadRoom(join(process.cwd(), 'room.kgo.json'))
  assert.match(c.dante.note, /Same VLAN/)
  assert.deepEqual(c.dante.routes, [])
})
