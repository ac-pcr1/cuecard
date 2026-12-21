import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { Access, routeScope } from '../src/server/access.js'
import { App } from '../src/app.js'
import { Room } from '../src/room/room.js'
import { DEFAULT_ROOM, loadRoom } from '../src/room/config.js'
import { startHttp } from '../src/server/http.js'

const READ = 'r'.repeat(32), STEP = 's'.repeat(32)
const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const tokens = [{ name: 'claude-read', sha256: sha(READ), scope: ['read' as const] }, { name: 'claude-step', sha256: sha(STEP), scope: ['show.step' as const] }]
const req = (auth?: string, addr = '203.0.113.7') => ({ socket: { remoteAddress: addr }, headers: auth ? { authorization: auth } : {} }) as any

test('routeScope: GETs are read, only next/back/goto are show.step, nothing else is covered', () => {
  assert.equal(routeScope('GET', '/api/room'), 'read')
  assert.equal(routeScope('POST', '/api/show/next'), 'show.step')
  assert.equal(routeScope('POST', '/api/show/back'), 'show.step')
  assert.equal(routeScope('POST', '/api/show/goto/3'), 'show.step')
  for (const p of ['/api/safe', '/api/panic', '/api/set', '/api/mute/i.0/on', '/api/output/zoom/start', '/api/show/save', '/api/show/import', '/api/show/rehearsal/on', '/api/backup/restore', '/api/show/goto/x', '/api/show/goto/1/../safe', '/api/show/next/x']) assert.equal(routeScope('POST', p), null, p)
  assert.equal(routeScope('DELETE', '/api/show/next'), null)
})

test('a token resolves to its scopes (read always included); unknown or malformed bearers are invalid', () => {
  const a = new Access({ ...DEFAULT_ROOM.control, tokens })
  assert.deepEqual(a.token(req(`Bearer ${READ}`)), { name: 'claude-read', scope: ['read'] })
  assert.deepEqual(a.token(req(`bearer ${STEP}`)), { name: 'claude-step', scope: ['read', 'show.step'] })
  assert.equal(a.token(req('Bearer ' + 'x'.repeat(32))), 'invalid')
  assert.equal(a.token(req('Bearer ' + READ.slice(0, -1))), 'invalid')
  assert.equal(a.token(req()), undefined)
  assert.equal(a.token(req('Basic abc')), undefined)
})

test('a token grants no control by itself and does not depend on the address', () => {
  const a = new Access({ ...DEFAULT_ROOM.control, tokens })
  assert.equal(a.canControl(req(`Bearer ${STEP}`)), false)
  assert.deepEqual(a.token(req(`Bearer ${STEP}`, '127.0.0.1')), a.token(req(`Bearer ${STEP}`, '192.168.9.9')))
})

test('config keeps only well-formed tokens, and never a plaintext one', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tok-'))
  const p = join(dir, 'room.json')
  const good = sha(READ)
  writeFileSync(p, JSON.stringify({ control: { tokens: [{ name: 'ok', sha256: good.toUpperCase(), scope: ['read', 'show.step', 'admin'] }, { name: 'short', sha256: 'abc', scope: ['read'] }, { name: 'plain', token: 'b'.repeat(30), scope: ['read'] }, { name: 'noscope', sha256: good, scope: ['admin'] }, { sha256: good, scope: ['read'] }, 'junk'] } }))
  assert.deepEqual(loadRoom(p).control.tokens, [{ name: 'ok', sha256: good, scope: ['read', 'show.step'] }])
  writeFileSync(p, JSON.stringify({}))
  assert.deepEqual(loadRoom(p).control.tokens, [])
})

function boot(port: number) {
  const dir = mkdtempSync(join(tmpdir(), 'tokhttp-'))
  mkdirSync(join(dir, 'shows'))
  const app = new App({ host: '', port: 80, dryRun: true, profilesDir: join(process.cwd(), 'profiles') })
  const room = new Room(app, { ...DEFAULT_ROOM, control: { ...DEFAULT_ROOM.control, tokens } }, join(process.cwd(), 'profiles'), join(dir, 'shows'), () => {})
  const server = startHttp(app, room, new Access({ ...DEFAULT_ROOM.control, tokens }), port, '127.0.0.1', join(process.cwd(), 'public'), join(dir, 'room.json'))
  return { room, close: () => { server.close(); server.closeAllConnections?.(); room.stop(); app.stop() } }
}
const call = (port: number, path: string, auth?: string, post = true) => fetch(`http://127.0.0.1:${port}${path}`, { method: post ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(auth ? { authorization: auth } : {}) }, body: post ? '{}' : undefined })

test('http: a token holds even a request from this machine to its scopes', async () => {
  const s = boot(18151)
  try {
    const P = 18151
    // no token: this machine controls, as before
    assert.equal((await call(P, '/api/show/rehearsal/on')).status, 200)
    assert.equal((await call(P, '/api/show/rehearsal/off')).status, 200)
    // read token: reads, cannot step or do anything else
    assert.equal((await call(P, '/api/room', `Bearer ${READ}`, false)).status, 200)
    assert.equal((await call(P, '/api/show/next', `Bearer ${READ}`)).status, 403)
    // step token: may step, nothing more
    const next = await call(P, '/api/show/next', `Bearer ${STEP}`)
    assert.equal(next.status, 200)
    assert.equal((await call(P, '/api/show/goto/0', `Bearer ${STEP}`)).status, 200)
    for (const path of ['/api/safe', '/api/panic', '/api/mute/i.0/on', '/api/show/rehearsal/on', '/api/outputs/stop-all', '/api/show/save']) {
      const r = await call(P, path, `Bearer ${STEP}`)
      assert.equal(r.status, 403, path)
      assert.match(((await r.json()) as any).reason, /claude-step.*may not do that/)
    }
    assert.equal(s.room.show.rehearsal, false, 'the refused rehearsal call changed nothing')
    // an unknown token is refused outright, even from this machine
    assert.equal((await call(P, '/api/show/next', 'Bearer ' + 'z'.repeat(32))).status, 401)
    // whoami tells the MCP server what the token may do, and never echoes the token
    const who = await (await call(P, '/api/whoami', `Bearer ${STEP}`, false)).json() as any
    assert.deepEqual(who.token, { name: 'claude-step', scope: ['read', 'show.step'] })
    assert.ok(!JSON.stringify(who).includes(STEP))
    const none = await (await call(P, '/api/whoami', undefined, false)).json() as any
    assert.equal(none.token, undefined)
  } finally { s.close() }
})
