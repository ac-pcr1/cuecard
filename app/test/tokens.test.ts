import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { Access, routeScope, bodyProblem } from '../src/server/access.js'
import { App } from '../src/app.js'
import { Room } from '../src/room/room.js'
import { DEFAULT_ROOM, loadRoom } from '../src/room/config.js'
import { startHttp } from '../src/server/http.js'

const READ = 'r'.repeat(32), STEP = 's'.repeat(32), TRIM = 't'.repeat(32), EDIT = 'e'.repeat(32), CAM = 'c'.repeat(32)
const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const tokens = [{ name: 'claude-read', sha256: sha(READ), scope: ['read' as const] }, { name: 'claude-step', sha256: sha(STEP), scope: ['show.step' as const] }, { name: 'claude-trim', sha256: sha(TRIM), scope: ['mixer.trim' as const] }, { name: 'claude-edit', sha256: sha(EDIT), scope: ['show.edit' as const] }, { name: 'claude-cam', sha256: sha(CAM), scope: ['camera.ptz' as const] }]
const req = (auth?: string, addr = '203.0.113.7') => ({ socket: { remoteAddress: addr }, headers: auth ? { authorization: auth } : {} }) as any

test('routeScope: each route needs one named scope, and the dangerous ones need none a token can have', () => {
  assert.equal(routeScope('GET', '/api/room'), 'read')
  for (const p of ['/api/show/next', '/api/show/back', '/api/show/goto/3']) assert.equal(routeScope('POST', p), 'show.step', p)
  for (const p of ['/api/mute/i.0/on', '/api/mute/i.3/off', '/api/set']) assert.equal(routeScope('POST', p), 'mixer.trim', p)
  for (const p of ['/api/show/save', '/api/show/saveas', '/api/show/import', '/api/show/rehearsal/on']) assert.equal(routeScope('POST', p), 'show.edit', p)
  for (const p of ['/api/safe', '/api/panic', '/api/safe/resume', '/api/outputs/stop-all', '/api/output/zoom/start', '/api/output/public/stop', '/api/cmd', '/api/profile/default', '/api/snapshot/x', '/api/release/i.1', '/api/auto/on',
    '/api/backup/restore', '/api/devices/save', '/api/mixer', '/api/cameras', '/api/camera/goto', '/api/camera/move', '/api/camera/zoom', '/api/camera/focus', '/api/camera/autofocus/on', '/api/camera/preset/1/save', '/api/camera/preset/1/delete', '/api/camera/preset/1/name', '/api/camera/preset/1/snapshot', '/api/camera/group/exposure', '/api/camera/nudge/x', '/api/camera/home/x', '/api/camera/preset/1/recall/x', '/api/camera/preset/1234/recall', '/api/obs/setup/fix', '/api/obs/stream', '/api/mode', '/api/unlock-ish',
    '/api/show/rehearsal/off', '/api/show/saved/x', '/api/show/history/restore', '/api/show/mark', '/api/mute/i.4/on', '/api/mute/p.0/on', '/api/mute/i.0/toggle',
    '/api/show/goto/x', '/api/show/goto/1/../safe', '/api/show/next/x', '/api/demo/reset']) assert.equal(routeScope('POST', p), null, p)
  for (const p of ['/api/camera/preset/1/recall', '/api/camera/preset/255/recall', '/api/camera/home', '/api/camera/nudge']) assert.equal(routeScope('POST', p), 'camera.ptz', p)
  assert.equal(routeScope('DELETE', '/api/show/next'), null)
})

test('bodyProblem: a camera nudge takes only pan, tilt and zoom, each a small number', () => {
  for (const b of [{ pan: 5 }, { tilt: -20 }, { zoom: 3000 }, { pan: 1.5, tilt: -2, zoom: -100 }]) assert.equal(bodyProblem('/api/camera/nudge', b), null, JSON.stringify(b))
  for (const b of [{}, { pan: 21 }, { tilt: -21 }, { zoom: 3001 }, { pan: '5' }, { pan: NaN }, { pan: Infinity }, { focus: 1 }, { pan: 1, speed: 5 }, { goto: 1 }, null, []]) assert.ok(bodyProblem('/api/camera/nudge', b), JSON.stringify(b))
})

test('bodyProblem: a token may set only a mic fader within range, and save only a show that cannot fire things by itself', () => {
  assert.equal(bodyProblem('/api/set', { key: 'i.1.mix', value: -3 }), null)
  assert.equal(bodyProblem('/api/set', { key: 'i.3.mix', value: 6 }), null)
  for (const b of [{ key: 'm.mix', value: 0 }, { key: 'i.1.gain', value: 10 }, { key: 'i.1.phantom', value: 1 }, { key: 'i.1.mix', value: 7 }, { key: 'i.1.mix', value: -61 }, { key: 'i.1.mix', value: '-3' }, { key: 'i.1.mix', value: NaN }, { key: 'i.4.mix', value: 0 }, { key: 'i.1.mix ', value: 0 }, {}]) assert.ok(bodyProblem('/api/set', b), JSON.stringify(b))
  const ok = { name: 'x', steps: [{ title: 'a', scene: 'Holding', camera: 1, notes: 'n' }] }
  assert.equal(bodyProblem('/api/show/save', ok), null)
  assert.equal(bodyProblem('/api/show/saveas', { name: 'x', show: ok }), null)
  assert.equal(bodyProblem('/api/show/import', { format: 'cue-card-show', show: ok }), null)
  const bad = [{ ...ok, autoStart: true }, { ...ok, steps: [{ title: 'a', cues: ['record start'] }] }, { ...ok, steps: [{ title: 'a', companion: [{ page: 1, row: 0, col: 0 }] }] }, { ...ok, steps: [{ title: 'a', stopAfter: true }] }]
  for (const s of bad) {
    assert.ok(bodyProblem('/api/show/save', s), 'save')
    assert.ok(bodyProblem('/api/show/saveas', { name: 'x', show: s }), 'saveas')
    assert.ok(bodyProblem('/api/show/import', { shows: [ok, s] }), 'import bundle')
    assert.ok(bodyProblem('/api/show/import', s), 'import bare')
  }
  // the clean decoy beside a dirty body is not what the handler uses
  assert.ok(bodyProblem('/api/show/save', { ...bad[1], show: ok }), 'save uses the body itself')
  assert.ok(bodyProblem('/api/show/saveas', { name: 'x' }), 'no show')
  assert.ok(bodyProblem('/api/show/save', { name: 'no steps' }), 'no steps')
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
    for (const path of ['/api/safe', '/api/panic', '/api/mute/i.0/on', '/api/show/rehearsal/on', '/api/outputs/stop-all', '/api/show/save', '/api/set', '/api/cmd']) {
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

test('http: mixer.trim and show.edit tokens do their one job and cannot be talked into more', async () => {
  const s = boot(18152)
  const P = 18152
  const post = async (path: string, token: string, b: unknown) => { const r = await fetch(`http://127.0.0.1:${P}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(b) }); return { status: r.status, j: await r.json() as any } }
  try {
    // trim token: mute and fader on a mic, dry-run mixer
    const mute = await post('/api/mute/i.0/on', TRIM, {})
    assert.equal(mute.status, 200); assert.equal(mute.j.dryRun, true, 'the request reached the mixer layer, which is in dry-run')
    assert.equal((await post('/api/mute/i.0/off', TRIM, {})).status, 200)
    assert.equal((await post('/api/set', TRIM, { key: 'i.1.mix', value: -3 })).status, 200)
    for (const b of [{ key: 'm.mix', value: 0 }, { key: 'i.1.phantom', value: 1 }, { key: 'i.1.mix', value: 20 }, { key: 'settings.reset', value: 1 }]) assert.equal((await post('/api/set', TRIM, b)).status, 403, JSON.stringify(b))
    for (const path of ['/api/show/next', '/api/safe', '/api/show/save', '/api/show/rehearsal/on', '/api/cmd']) assert.equal((await post(path, TRIM, {})).status, 403, path)
    // edit token: save-as a show, and rehearsal on; nothing that fires things itself
    const show = { name: 'Token test', steps: [{ title: 'Doors', scene: 'Holding', durationMin: 5 }, { title: 'Talk', notes: 'n' }] }
    const saved = await post('/api/show/saveas', EDIT, { name: 'Token test', show })
    assert.equal(saved.status, 200); assert.equal(saved.j.ok, true)
    assert.equal(s.room.show.show.name, 'Token test')
    assert.equal(s.room.show.show.steps.length, 2)
    const dirty = { name: 'Dirty', steps: [{ title: 'a', cues: ['rec start'] }] }
    assert.equal((await post('/api/show/saveas', EDIT, { name: 'Dirty', show: dirty })).status, 403)
    assert.equal((await post('/api/show/save', EDIT, { ...dirty, show })).status, 403, 'a clean decoy beside a dirty body does not pass')
    assert.equal((await post('/api/show/import', EDIT, { shows: [show, { ...show, name: 'Auto', autoStart: true }] })).status, 403)
    assert.equal(s.room.show.show.name, 'Token test', 'refused requests changed nothing')
    assert.equal((await post('/api/show/rehearsal/on', EDIT, {})).status, 200)
    assert.equal(s.room.show.rehearsal, true)
    assert.equal((await post('/api/show/rehearsal/off', EDIT, {})).status, 403, 'a token cannot turn rehearsal off')
    assert.equal(s.room.show.rehearsal, true)
    for (const path of ['/api/show/next', '/api/set', '/api/mute/i.0/on', '/api/show/saved/x', '/api/show/history/restore']) assert.equal((await post(path, EDIT, {})).status, 403, path)
    // body that is not JSON
    const junk = await fetch(`http://127.0.0.1:${P}/api/set`, { method: 'POST', headers: { authorization: `Bearer ${TRIM}` }, body: '{nope' })
    assert.equal(junk.status, 400)
  } finally { s.close() }
})

test('http: a camera.ptz token recalls, homes and nudges, and cannot save presets, move freely or change settings', async () => {
  const s = boot(18153)
  const P = 18153
  const post = async (path: string, token: string, b: unknown) => { const r = await fetch(`http://127.0.0.1:${P}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(b) }); return { status: r.status, j: await r.json() as any } }
  try {
    // these reach the camera layer (none is configured in this room, which says so with a 200)
    for (const path of ['/api/camera/preset/3/recall', '/api/camera/home']) { const r = await post(path, CAM, {}); assert.equal(r.status, 200, path); assert.match(r.j.reason, /camera not configured/) }
    const n = await post('/api/camera/nudge', CAM, { pan: 5, tilt: -2 })
    assert.equal(n.status, 200); assert.match(n.j.reason, /cannot be nudged|no position control/)
    // too big, or not a nudge, never gets there
    for (const b of [{ pan: 90 }, { zoom: 10000 }, {}, { pan: 1, speed: 9 }, { focus: 1 }]) assert.equal((await post('/api/camera/nudge', CAM, b)).status, 403, JSON.stringify(b))
    for (const path of ['/api/camera/preset/3/save', '/api/camera/preset/3/delete', '/api/camera/goto', '/api/camera/move', '/api/camera/zoom', '/api/camera/focus', '/api/camera/group/exposure', '/api/safe', '/api/show/next', '/api/mute/i.0/on']) assert.equal((await post(path, CAM, {})).status, 403, path)
    // and the other tokens cannot touch the camera
    for (const t of [READ, STEP, TRIM, EDIT]) for (const path of ['/api/camera/preset/3/recall', '/api/camera/home', '/api/camera/nudge']) assert.equal((await post(path, t, { pan: 1 })).status, 403, `${t[0]} ${path}`)
    const who = await (await fetch(`http://127.0.0.1:${P}/api/whoami`, { headers: { authorization: `Bearer ${CAM}` } })).json() as any
    assert.deepEqual(who.token, { name: 'claude-cam', scope: ['read', 'camera.ptz'] })
  } finally { s.close() }
})
