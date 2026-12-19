import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DeviceRegistry, isSimulatedAddress, testConnect } from '../src/room/devices.js'
import { App } from '../src/app.js'
import { Room } from '../src/room/room.js'
import { Access } from '../src/server/access.js'
import { DEFAULT_ROOM } from '../src/room/config.js'
import { startHttp } from '../src/server/http.js'

test('isSimulatedAddress knows loopback addresses only', () => {
  assert.equal(isSimulatedAddress('127.0.0.1:8089'), true)
  assert.equal(isSimulatedAddress('ws://localhost:4455'), true)
  assert.equal(isSimulatedAddress('192.168.1.5'), false)
  assert.equal(isSimulatedAddress(''), false)
})

test('registry lists a source with computed simulated flag and status', () => {
  const r = new DeviceRegistry()
  r.register({ id: 'x', kind: 'camera', label: 'Cam', address: () => '127.0.0.1:5678', status: () => 'connected', dryRun: () => true })
  const [d] = r.list()
  assert.equal(d.id, 'x')
  assert.equal(d.status, 'connected')
  assert.equal(d.simulated, true)
  assert.equal(d.dryRun, true)
})

test('a source with an empty address is not-configured whatever it reports', () => {
  const r = new DeviceRegistry()
  r.register({ id: 'x', kind: 'wireless', label: 'W', address: () => '', status: () => 'down' })
  assert.equal(r.list()[0].status, 'not-configured')
})

test('testConnect: open port ok, closed port and bad input refused, blackhole bounded', async () => {
  const srv = createServer().listen(0, '127.0.0.1')
  await new Promise((r) => srv.once('listening', r))
  const port = (srv.address() as any).port
  assert.equal((await testConnect('127.0.0.1', port)).ok, true)
  srv.close()
  const closed = await testConnect('127.0.0.1', port)
  assert.equal(closed.ok, false)
  assert.ok(closed.reason)
  for (const [h, p] of [['', 80], ['http://x', 80], ['127.0.0.1', 0], ['127.0.0.1', 70000], ['127.0.0.1', NaN]] as const)
    assert.equal((await testConnect(h, p)).ok, false, `${h}:${p}`)
  const t = Date.now()
  assert.equal((await testConnect('192.0.2.1', 80, 800)).ok, false)
  assert.ok(Date.now() - t < 3000)
})

function boot(port: number, canControl: boolean) {
  const dir = mkdtempSync(join(tmpdir(), 'dev-'))
  const roomPath = join(dir, 'room.json')
  writeFileSync(roomPath, '{"room":"T"}')
  mkdirSync(join(dir, 'shows'))
  const app = new App({ host: '', port: 80, dryRun: true, profilesDir: join(process.cwd(), 'profiles') })
  const room = new Room(app, { ...DEFAULT_ROOM }, join(process.cwd(), 'profiles'), join(dir, 'shows'), () => {})
  const access = new Access(DEFAULT_ROOM.control)
  if (!canControl) access.canControl = () => false
  const server = startHttp(app, room, access, port, '127.0.0.1', join(process.cwd(), 'public'), roomPath)
  return { roomPath, close: () => { server.close(); server.closeAllConnections?.(); room.stop(); app.stop() } }
}
const post = (port: number, path: string, body: unknown) =>
  fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, json: await r.json() as any }))

test('GET /api/devices lists mixer, obs, companion, camera, wireless, dante', async () => {
  const s = boot(18101, true)
  try {
    const j = await (await fetch('http://127.0.0.1:18101/api/devices')).json() as any
    assert.deepEqual(j.devices.map((d: any) => d.id), ['mixer', 'obs', 'companion', 'camera', 'wireless', 'dante'])
    assert.equal(j.devices[0].status, 'not-configured')
  } finally { s.close() }
})

test('save without control is 403 and leaves room.json alone; with control it saves', async () => {
  const w = boot(18102, false)
  try {
    const r = await post(18102, '/api/devices/save', { obsUrl: 'ws://10.0.0.6:4455' })
    assert.equal(r.status, 403)
    assert.equal(readFileSync(w.roomPath, 'utf8'), '{"room":"T"}')
  } finally { w.close() }
  const c = boot(18103, true)
  try {
    const r = await post(18103, '/api/devices/save', { obsUrl: 'ws://10.0.0.6:4455' })
    assert.deepEqual(r.json, { ok: true, restartNeeded: true })
    assert.equal(JSON.parse(readFileSync(c.roomPath, 'utf8')).obs.url, 'ws://10.0.0.6:4455')
    assert.equal((await post(18103, '/api/devices/test', { host: '', port: 80 })).json.ok, false)
  } finally { c.close() }
})

// ---- Dante: routing is recorded, not controlled
import { loadRoom } from '../src/room/config.js'

test('dante config: defaults empty; bad routes dropped; text trimmed and capped', () => {
  const p = join(mkdtempSync(join(tmpdir(), 'dante-')), 'room.json')
  writeFileSync(p, '{}')
  assert.deepEqual(loadRoom(p).dante, { note: '', routes: [] })
  writeFileSync(p, JSON.stringify({ dante: { note: ' same VLAN ', routes: [{ from: 'SLXD4-1 ch1', to: 'USB bridge 1', note: 'lav' }, { from: '', to: 'x' }, { to: 'y' }, 'junk', { from: 'a'.repeat(200), to: 'b' }] } }))
  const d = loadRoom(p).dante
  assert.equal(d.note, 'same VLAN')
  assert.equal(d.routes.length, 2)
  assert.deepEqual(d.routes[0], { from: 'SLXD4-1 ch1', to: 'USB bridge 1', note: 'lav' })
  assert.equal(d.routes[1].from.length, 80)
})

test('registry: a manual device with no address is manual, not not-configured', () => {
  const r = new DeviceRegistry()
  r.register({ id: 'd', kind: 'dante', label: 'D', manual: true, address: () => '', status: () => 'manual', info: () => '2 routes recorded' })
  const [d] = r.list()
  assert.equal(d.status, 'manual')
  assert.equal(d.info, '2 routes recorded')
})

function bootDante(port: number, routes: { from: string; to: string; note?: string }[]) {
  const dir = mkdtempSync(join(tmpdir(), 'dantehttp-'))
  mkdirSync(join(dir, 'shows'))
  const app = new App({ host: '', port: 80, dryRun: true, profilesDir: join(process.cwd(), 'profiles') })
  const room = new Room(app, { ...DEFAULT_ROOM, dante: { note: 'same VLAN', routes: routes.map((r) => ({ note: '', ...r })) } }, join(process.cwd(), 'profiles'), join(dir, 'shows'), () => {})
  const server = startHttp(app, room, new Access(DEFAULT_ROOM.control), port, '127.0.0.1', join(process.cwd(), 'public'), join(dir, 'room.json'))
  return { close: () => { server.close(); server.closeAllConnections?.(); room.stop(); app.stop() } }
}

test('/api/devices carries the Dante routes; the row is not-configured with none, manual with some', async () => {
  const a = bootDante(18141, [])
  try {
    const j = await (await fetch('http://127.0.0.1:18141/api/devices')).json() as any
    assert.deepEqual(j.dante, { note: 'same VLAN', routes: [] })
    assert.equal(j.devices.find((d: any) => d.id === 'dante').status, 'not-configured')
  } finally { a.close() }
  const b = bootDante(18142, [{ from: 'SLXD4-1 ch1', to: 'USB bridge 1' }])
  try {
    const j = await (await fetch('http://127.0.0.1:18142/api/devices')).json() as any
    const d = j.devices.find((x: any) => x.id === 'dante')
    assert.equal(d.status, 'manual')
    assert.match(d.info, /1 route/)
    assert.equal(j.dante.routes[0].to, 'USB bridge 1')
  } finally { b.close() }
})
