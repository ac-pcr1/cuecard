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
import { withSource, currentSource, cleanLabel, requestSource, sourcesFor } from '../src/writesource.js'

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

function boot(port?: number) {
  const dir = mkdtempSync(join(tmpdir(), 'src-'))
  writeFileSync(join(dir, 'room.json'), '{"room":"T"}'); mkdirSync(join(dir, 'shows'))
  const app = new App({ host: '', port: 80, dryRun: true, profilesDir: join(process.cwd(), 'profiles') })
  const lines: string[] = []
  ;(app as any).log = (m: string) => lines.push(m)
  ;(app.mixer as any).receive({ cmd: 'INIT', id: 1, data: { 'i.0.mix': -10, 'i.0.aux.0.value': -20, 'p.0.mix': -96, amix: 0, 'i.0.amix': 0, 'i.1.amix': 0, 'i.2.amix': 0, 'i.3.amix': 0, bank: 0 } })
  const room = new Room(app, { ...DEFAULT_ROOM }, join(process.cwd(), 'profiles'), join(dir, 'shows'), () => {})
  const server = port ? startHttp(app, room, new Access(DEFAULT_ROOM.control), port, '127.0.0.1', join(process.cwd(), 'public'), join(dir, 'room.json')) : null
  return { app, lines, close: () => { server?.close(); server?.closeAllConnections?.(); room.stop(); app.stop() } }
}

test('helpers: nesting, cleaning, request labels, batch tags', () => {
  assert.equal(currentSource(), undefined)
  withSource('startup', () => withSource('profile:default', () => assert.equal(currentSource(), 'startup > profile:default')))
  assert.equal(cleanLabel('cue:[x]\nfade\u0007 mic1'), 'cue:x fade  mic1')
  assert.equal(cleanLabel('a'.repeat(500)).length, 160)
  const req = (h: Record<string, string>) => ({ headers: h, socket: { remoteAddress: '::ffff:10.0.0.7' } })
  assert.equal(requestSource(req({ host: 'a:8080', referer: 'http://a:8080/console' }), '/api/set'), 'page:/console ip=10.0.0.7 route=/api/set')
  assert.equal(requestSource(req({ host: 'a:8080', referer: 'http://evil:1/x' }), '/api/set'), 'api ip=10.0.0.7 route=/api/set', 'a foreign referer is not one of our pages')
  assert.equal(requestSource(req({ host: 'a:8080' }), '/api/auto/on'), 'api ip=10.0.0.7 route=/api/auto/on')
  assert.equal(sourcesFor(['a', 'b', 'c'], new Map([['a', 'x'], ['b', 'x']])), 'x | internal')
})

test('app writes log their source: caller context, profile load, engine tick, startup', async () => {
  const s = boot()
  try {
    s.app.manualSet('i.0.mute', 1)
    await wait(300)
    withSource('page:/mix ip=1.2.3.4 route=/api/set', () => s.app.manualSet('i.0.aux.0.value', -30))
    await wait(300)
    await withSource('startup', () => s.app.loadProfile('default'))
    await wait(400)
    let seenInTick = ''
    ;(s.app.engine as any).tick = () => { seenInTick = currentSource() ?? ''; return [] }
    s.app.tick()
    assert.equal(seenInTick, 'engine')
    const w = s.lines.filter((l) => l.includes('would write'))
    assert.ok(w.some((l) => l.includes('[source=internal] {"i.0.mute":1}')), w.join('\n'))
    assert.ok(w.some((l) => l.includes('[source=page:/mix ip=1.2.3.4 route=/api/set] {"i.0.aux.0.value":-30}')), w.join('\n'))
    assert.ok(w.some((l) => l.includes('[source=startup > profile:default]') && l.includes('"amix":1')), w.join('\n'))
    assert.ok(w.every((l) => /\[source=[^\]]+\]/.test(l)), 'every write line carries a source')
  } finally { s.close() }
})

test('HTTP writes and commands: a page request says page, anything else says api, with the address and route', async () => {
  const s = boot(18161)
  try {
    const post = (path: string, body: unknown, referer?: string) => fetch(`http://127.0.0.1:18161${path}`, { method: 'POST', body: JSON.stringify(body), headers: referer ? { referer } : {} }).then((r) => r.json() as Promise<any>)
    await post('/api/set', { key: 'i.0.mix', value: -12 }, 'http://127.0.0.1:18161/console')
    await wait(250) // a batch holds several keys, so keep the requests apart

    await post('/api/mute/i.0/on', {})
    await wait(250)
    await post('/api/pad/1/2', {}, 'http://127.0.0.1:18161/console')
    await wait(500)
    const l = s.lines
    assert.ok(l.some((x) => x.includes('[source=page:/console ip=127.0.0.1 route=/api/set] {"i.0.mix":-12}')), l.join('\n'))
    assert.ok(l.some((x) => x.includes('[source=api ip=127.0.0.1 route=/api/mute/i.0/on] {"i.0.mute":1}')), l.join('\n'))
    assert.ok(l.some((x) => x.includes('would send [source=page:/console ip=127.0.0.1 route=/api/pad/1/2] PADPRSD')), l.join('\n'))
  } finally { s.close() }
})
