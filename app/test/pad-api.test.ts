import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { App } from '../src/app.js'
import { Room } from '../src/room/room.js'
import { Access } from '../src/server/access.js'
import { DEFAULT_ROOM } from '../src/room/config.js'
import { startHttp } from '../src/server/http.js'

function boot(port: number) {
  const dir = mkdtempSync(join(tmpdir(), 'pad-'))
  writeFileSync(join(dir, 'room.json'), '{"room":"T"}')
  mkdirSync(join(dir, 'shows'))
  const app = new App({ host: '', port: 80, dryRun: true, profilesDir: join(process.cwd(), 'profiles') })
  const room = new Room(app, { ...DEFAULT_ROOM }, join(process.cwd(), 'profiles'), join(dir, 'shows'), () => {})
  const server = startHttp(app, room, new Access(DEFAULT_ROOM.control), port, '127.0.0.1', join(process.cwd(), 'public'), join(dir, 'room.json'))
  return { app, close: () => { server.close(); server.closeAllConnections?.(); room.stop(); app.stop() } }
}
const post = (port: number, path: string) => fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', body: '{}' }).then(async (r) => ({ status: r.status, json: await r.json() as any }))

test('POST /api/pad/:bank/:pad selects the bank, then presses and releases (dry run: logged, not sent)', async () => {
  const s = boot(18151)
  try {
    ;(s.app.mixer as any).receive({ cmd: 'INIT', id: 1, data: { 'i.0.mix': -10, bank: 0 } })
    const seen: unknown[][] = []
    s.app.mixer.on('command', (...a: unknown[]) => seen.push(a))
    const r = await post(18151, '/api/pad/2/4')
    assert.equal(r.status, 200)
    assert.equal(r.json.ok, true)
    assert.equal(r.json.dryRun, true)
    assert.deepEqual(seen.map((a) => [a[0], a[1]]), [['PADPRSD', { idx: 4, val: 1 }], ['PADPRSD', { idx: 4, val: 0 }]])
  } finally { s.close() }
})

test('POST /api/pad: a bank or pad out of range is not a route, and nothing is pressed', async () => {
  const s = boot(18152)
  try {
    ;(s.app.mixer as any).receive({ cmd: 'INIT', id: 1, data: { 'i.0.mix': -10 } })
    const seen: unknown[] = []
    s.app.mixer.on('command', (...a: unknown[]) => seen.push(a))
    for (const p of ['/api/pad/8/0', '/api/pad/0/6', '/api/pad/-1/0', '/api/pad/0/x']) assert.notEqual((await post(18152, p)).status, 200, p)
    assert.deepEqual(seen, [])
  } finally { s.close() }
})

test('snapshot load needs an explicit confirm, on both routes; other refused commands stay refused', async () => {
  const s = boot(18153)
  try {
    ;(s.app.mixer as any).receive({ cmd: 'INIT', id: 1, data: { 'i.0.mix': -10 } })
    const seen: unknown[][] = []
    s.app.mixer.on('command', (...a: unknown[]) => seen.push(a))
    const post2 = (path: string, body: unknown) => fetch(`http://127.0.0.1:18153${path}`, { method: 'POST', body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, json: await r.json() as any }))
    let r = await post2('/api/snapshot/Lunch', {})
    assert.equal(r.status, 409); assert.equal(r.json.needsConfirm, true)
    r = await post2('/api/cmd', { cmd: 'SNAP_LOAD', args: { name: 'Lunch' } })
    assert.equal(r.status, 409)
    r = await post2('/api/cmd', { cmd: 'SNAP_LOAD', args: { name: 'Lunch' }, confirm: 'yes' })
    assert.equal(r.status, 409, 'only true counts')
    assert.deepEqual(seen, [], 'nothing reached the mixer')
    r = await post2('/api/snapshot/Lunch?confirm=1', {})
    assert.equal(r.status, 200); assert.equal(r.json.ok, true)
    r = await post2('/api/cmd', { cmd: 'SNAP_LOAD', args: { name: 'Dinner' }, confirm: true })
    assert.equal(r.status, 200); assert.equal(r.json.ok, true)
    assert.deepEqual(seen.map((a) => [a[0], a[1]]), [['SNAP_LOAD', { name: 'Lunch' }], ['SNAP_LOAD', { name: 'Dinner' }]])
    for (const c of ['FORMAT_SD', 'FORMAT_USB', 'FACTORY_RESET', 'FIRMWARE_UPDATE', 'BT_PAIR', 'SNAP_DELETE'])
      assert.equal((await post2('/api/cmd', { cmd: c, confirm: true })).json.ok, false, c)
  } finally { s.close() }
})