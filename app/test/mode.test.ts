import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ModeStore } from '../src/room/mode.js'
import { App } from '../src/app.js'
import { Room } from '../src/room/room.js'
import { Access } from '../src/server/access.js'
import { DEFAULT_ROOM } from '../src/room/config.js'
import { startHttp } from '../src/server/http.js'

const tmp = () => mkdtempSync(join(tmpdir(), 'mode-'))

test('ModeStore defaults to simple and persists advanced', () => {
  const p = join(tmp(), 'state', 'mode.json')
  assert.equal(new ModeStore(p).get(), 'simple')
  new ModeStore(p).set('advanced')
  assert.equal(new ModeStore(p).get(), 'advanced')
})

test('ModeStore falls back to simple on a corrupt or unknown file', () => {
  const d = tmp()
  writeFileSync(join(d, 'a.json'), 'not json')
  writeFileSync(join(d, 'b.json'), '{"mode":"x"}')
  assert.equal(new ModeStore(join(d, 'a.json')).get(), 'simple')
  assert.equal(new ModeStore(join(d, 'b.json')).get(), 'simple')
})

function boot(port: number, canControl = true, mixerHost = '') {
  const dir = tmp()
  mkdirSync(join(dir, 'shows'))
  const app = new App({ host: '', port: 80, dryRun: true, profilesDir: join(process.cwd(), 'profiles') })
  const room = new Room(app, { ...DEFAULT_ROOM, dlz: { host: mixerHost, port: 80, driver: 'mackie-dlz' } }, join(process.cwd(), 'profiles'), join(dir, 'shows'), () => {})
  const access = new Access(DEFAULT_ROOM.control)
  if (!canControl) access.canControl = () => false
  const server = startHttp(app, room, access, port, '127.0.0.1', join(process.cwd(), 'public'), join(dir, 'room.json'))
  return { room, close: () => { server.close(); server.closeAllConnections?.(); room.stop(); app.stop() } }
}
const get = (port: number, path: string) => fetch(`http://127.0.0.1:${port}${path}`, { redirect: 'manual' })
const post = (port: number, path: string) => fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', body: '{}' })

test('simple mode redirects /console to /; advanced serves it', async () => {
  const s = boot(18111)
  try {
    const r = await get(18111, '/console')
    assert.equal(r.status, 302)
    assert.equal(r.headers.get('location'), '/')
    assert.equal((await post(18111, '/api/mode/advanced')).status, 200)
    assert.equal((await get(18111, '/console')).status, 200)
    assert.equal(((await (await get(18111, '/api/mode')).json()) as any).mode, 'advanced')
  } finally { s.close() }
})

test('a device without control cannot switch mode', async () => {
  const s = boot(18112, false)
  try {
    assert.equal((await post(18112, '/api/mode/advanced')).status, 403)
    assert.equal(s.room.mode.get(), 'simple')
  } finally { s.close() }
})

test('switching mode leaves the show step and the device list unchanged', async () => {
  const s = boot(18113)
  try {
    const before = JSON.stringify([s.room.show.index, (await (await get(18113, '/api/devices')).json())])
    await post(18113, '/api/mode/advanced')
    await post(18113, '/api/mode/simple')
    const after = JSON.stringify([s.room.show.index, (await (await get(18113, '/api/devices')).json())])
    assert.equal(after, before)
  } finally { s.close() }
})

test('first run: / goes to /devices when no mixer address is set, unless ?operator=1', async () => {
  const s = boot(18114)
  try {
    const r = await get(18114, '/')
    assert.equal(r.status, 302)
    assert.equal(r.headers.get('location'), '/devices')
    assert.equal((await get(18114, '/?operator=1')).status, 200)
  } finally { s.close() }
})

test('with a mixer address / is the operator page; /devices is served in both modes', async () => {
  const s = boot(18115, true, '10.0.0.5')
  try {
    assert.equal((await get(18115, '/')).status, 200)
    assert.equal((await get(18115, '/devices')).status, 200)
    await post(18115, '/api/mode/advanced')
    assert.equal((await get(18115, '/devices')).status, 200)
  } finally { s.close() }
})

test('/camera is Advanced-only; /api/camera is served in both modes', async () => {
  const s = boot(18116)
  try {
    const r = await get(18116, '/camera')
    assert.equal(r.status, 302)
    assert.equal(r.headers.get('location'), '/')
    assert.equal((await get(18116, '/api/camera')).status, 200)
    await post(18116, '/api/mode/advanced')
    assert.equal((await get(18116, '/camera')).status, 200)
    assert.equal((await get(18116, '/api/camera')).status, 200)
  } finally { s.close() }
})

test('/wireless is Advanced-only; /api/wireless is served in both modes', async () => {
  const s = boot(18117)
  try {
    const r = await get(18117, '/wireless')
    assert.equal(r.status, 302)
    assert.equal(r.headers.get('location'), '/')
    assert.equal((await get(18117, '/api/wireless')).status, 200)
    await post(18117, '/api/mode/advanced')
    assert.equal((await get(18117, '/wireless')).status, 200)
    assert.equal((await get(18117, '/api/wireless')).status, 200)
  } finally { s.close() }
})

test('unlock tokens survive a restart, and expire', async () => {
  const { Access } = await import('../src/server/access.js')
  const file = join(mkdtempSync(join(tmpdir(), 'acc-')), 'unlock.json')
  const cfg = { remote: true, pin: '4321', allowFrom: [] } as any
  const req = (cookie = '') => ({ socket: { remoteAddress: '172.17.0.1' }, headers: { cookie } }) as any
  const a = new Access(cfg, file)
  const r = a.unlock(req(), '4321')
  assert.ok(r.ok)
  const cookie = `dlz_ctl=${(r as any).token}`
  assert.equal(a.canControl(req(cookie)), true)
  assert.equal(new Access(cfg, file).canControl(req(cookie)), true, 'a new process still knows the token')
  const f2 = join(mkdtempSync(join(tmpdir(), 'acc-')), 'unlock.json')
  const c = `dlz_ctl=${((new Access(cfg, f2, 1)).unlock(req(), '4321') as any).token}`
  await new Promise((r) => setTimeout(r, 5))
  assert.equal(new Access(cfg, f2).canControl(req(c)), false, 'expired tokens are dropped on load')
  const short = new Access(cfg, undefined, 1)
  const t = (short.unlock(req(), '4321') as any).token
  await new Promise((r) => setTimeout(r, 5))
  assert.equal(short.canControl(req(`dlz_ctl=${t}`)), false)
})
