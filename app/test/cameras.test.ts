import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadRoom, saveCameras, saveAddresses } from '../src/room/config.js'
import { parseCue, describeCue } from '../src/room/cues.js'
import { CAMERA_MAKES } from '../src/camera/camera.js'

const known = CAMERA_MAKES.map((m) => m.id)
const tmp = (j: unknown) => { const d = mkdtempSync(join(tmpdir(), 'cams-')); const p = join(d, 'room.json'); writeFileSync(p, JSON.stringify(j)); return p }

test('old single "camera" setting becomes camera 1; "cameras" list is read as is', () => {
  const a = loadRoom(tmp({ camera: { host: '10.0.0.5', driver: 'bolin-http' } }))
  assert.equal(a.cameras.length, 1); assert.equal(a.cameras[0].id, 'cam1'); assert.equal(a.camera, a.cameras[0]); assert.equal(a.camera.host, '10.0.0.5')
  const b = loadRoom(tmp({ cameras: [{ id: 'stage', label: 'Stage', host: '10.0.0.6' }, { id: 'stage', host: '10.0.0.7' }, { host: '10.0.0.8' }] }))
  assert.deepEqual(b.cameras.map((c) => c.id), ['stage', 'cam2', 'cam3'], 'duplicate or missing names are replaced')
  assert.equal(b.camera.id, 'stage'); assert.equal(b.cameras[1].label, 'Camera 2'); assert.equal(b.cameras[1].obsSource, 'Camera 2')
})

test('cues can name a camera', () => {
  assert.deepEqual(parseCue('cam preset 3'), { kind: 'cam', action: 'preset', n: 3 })
  assert.deepEqual(parseCue('cam stage preset 2'), { kind: 'cam', action: 'preset', n: 2, cam: 'stage' })
  assert.deepEqual(parseCue('cam stage home'), { kind: 'cam', action: 'home', cam: 'stage' })
  assert.equal(describeCue(parseCue('cam stage preset 2') as any), 'Camera stage preset 2')
  assert.equal(typeof parseCue('cam stage preset x'), 'string')
})

test('saveCameras validates, keeps a blank password, and later address edits go to the first camera', () => {
  const p = tmp({ camera: { host: '1.1.1.1', password: 'secret' }, obs: { url: 'ws://x:4455' } })
  const c1 = { id: 'cam1', label: 'Front', obsSource: 'Front', driver: 'bolin-http', host: '1.1.1.1', port: 80, username: 'admin', password: '', presets: 16 }
  const c2 = { id: 'rear', label: 'Rear', obsSource: 'Rear', driver: 'visca-ip', host: '1.1.1.2', port: 5678, username: '', password: '', presets: 8 }
  assert.deepEqual(saveCameras(p, [c1, c2], known), { ok: true })
  let j = JSON.parse(readFileSync(p, 'utf8'))
  assert.equal(j.camera, undefined); assert.equal(j.cameras.length, 2); assert.equal(j.cameras[0].password, 'secret'); assert.equal(j.obs.url, 'ws://x:4455')
  assert.deepEqual(saveAddresses(p, { cameraHost: '9.9.9.9' }), { ok: true })
  j = JSON.parse(readFileSync(p, 'utf8')); assert.equal(j.cameras[0].host, '9.9.9.9'); assert.equal(j.cameras[1].host, '1.1.1.2')
  for (const bad of [[], [{ ...c1, driver: 'x' }], [{ ...c1, id: 'a b' }], [c1, c1], [{ ...c1, presets: 0 }], [{ ...c1, port: 70000 }]]) assert.equal(saveCameras(p, bad, known).ok, false)
})
