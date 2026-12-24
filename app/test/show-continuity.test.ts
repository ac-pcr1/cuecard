/** The show keeps its place across a restart, and a second screen cannot skip a step. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ShowRunner, type ShowDeps } from '../src/show/show.js'
import { App } from '../src/app.js'
import { Room } from '../src/room/room.js'
import { Access } from '../src/server/access.js'
import { DEFAULT_ROOM } from '../src/room/config.js'
import { startHttp } from '../src/server/http.js'

const steps = [{ id: 'a', title: 'Walk-in', scene: 'Holding' }, { id: 'b', title: 'Welcome', scene: 'Wide' }, { id: 'c', title: 'Thanks', scene: 'Holding', durationMin: 0.001, stopAfter: true }]

function dirWithShow() {
  const dir = mkdtempSync(join(tmpdir(), 'cue-run-'))
  mkdirSync(join(dir, 'templates'), { recursive: true })
  writeFileSync(join(dir, 'templates', 't.json'), JSON.stringify({ name: 'T', steps }))
  return dir
}
const sent: string[] = []
const deps = () => ({ room: { ...DEFAULT_ROOM, outputs: [] }, log() {}, setScene: async (n: string) => { sent.push(n); return { ok: true } }, stopOutputs: async () => { sent.push('stop all'); return { ok: true } }, outputLive: () => false, stopFades() {}, autoMixOff() {}, muteMic: () => ({ ok: true }) }) as unknown as ShowDeps

test('a restart comes back on the same step and sends nothing', async () => {
  const dir = dirWithShow()
  const first = new ShowRunner(deps(), dir)
  await first.next()
  await first.next()
  sent.length = 0
  const again = new ShowRunner(deps(), dir)
  assert.equal(again.index, 1)
  assert.equal(again.started, true)
  assert.equal(again.resumed, true)
  assert.deepEqual(sent, [])
  again.reset()
  assert.equal(again.started, false)
  assert.equal(new ShowRunner(deps(), dir).started, false)
})

test('a restart never stops live outputs on its own', async () => {
  const dir = dirWithShow()
  const first = new ShowRunner(deps(), dir)
  await first.goTo(2)
  const again = new ShowRunner(deps(), dir)
  assert.equal(again.index, 2)
  assert.equal(again.stopAt(), null)
})

test('SAFE and rehearsal are kept too', async () => {
  const dir = dirWithShow()
  const first = new ShowRunner(deps(), dir)
  await first.next()
  await first.safe()
  assert.ok(new ShowRunner(deps(), dir).safeAt)
  first.setRehearsal(true)
  assert.equal(new ShowRunner(deps(), dir).rehearsal, true)
})

test('a run from long ago starts at the top', async () => {
  const dir = dirWithShow()
  await new ShowRunner(deps(), dir).next()
  const run = JSON.parse(readFileSync(join(dir, 'run.json'), 'utf8'))
  writeFileSync(join(dir, 'run.json'), JSON.stringify({ ...run, at: Date.now() - 7 * 3600_000 }))
  assert.equal(new ShowRunner(deps(), dir).started, false)
})

test('over the network: a stale Next is refused, and Simple or Advanced is per screen', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cue-web-'))
  const app = new App({ host: '', port: 80, dryRun: true, profilesDir: join(dir, 'profiles') })
  const showsDir = join(dir, 'shows')
  mkdirSync(join(showsDir, 'templates'), { recursive: true })
  writeFileSync(join(showsDir, 'templates', 't.json'), JSON.stringify({ name: 'T', steps }))
  const room = new Room(app, structuredClone(DEFAULT_ROOM), join(dir, 'presenters'), showsDir, () => {})
  const publicDir = join(process.cwd(), 'public')
  const server = startHttp(app, room, new Access(DEFAULT_ROOM.control), 0, '127.0.0.1', publicDir)
  await new Promise((r) => (server.listening ? r(null) : server.once('listening', r)))
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  const next = (body?: unknown) => fetch(base + '/api/show/next', { method: 'POST', body: body ? JSON.stringify(body) : undefined }).then((r) => r.json() as Promise<{ ok: boolean; reason?: string }>)
  try {
    assert.equal((await next({ from: 0, started: false })).ok, true)
    assert.equal((await next({ from: 0, started: false })).ok, false, 'a second screen that had not caught up')
    assert.equal(room.show.index, 0)
    assert.equal((await next()).ok, true, 'Companion sends nothing and is not checked')
    assert.equal(room.show.index, 1)
    const bar = await fetch(base + '/api/showbar').then((r) => r.json() as Promise<{ title: string; nextTitle: string }>)
    assert.deepEqual([bar.title, bar.nextTitle], ['Welcome', 'Thanks'])
    const console_ = (cookie?: string) => fetch(base + '/console', { redirect: 'manual', headers: cookie ? { cookie } : {} }).then((r) => r.status)
    assert.equal(await console_(), 302)
    assert.equal(await console_('cc_view=advanced'), 200)
    room.mode.set('advanced')
    assert.equal(await console_('cc_view=simple'), 302)
    assert.equal(await console_(), 200)
  } finally {
    server.close()
    server.closeAllConnections?.()
    room.stop()
    app.stop()
  }
})
