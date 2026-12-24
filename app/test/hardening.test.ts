import { test } from 'node:test'
import assert from 'node:assert/strict'
import { connect } from 'node:net'
import { createServer } from 'node:http'
import { mkdtempSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { App } from '../src/app.js'
import { Room } from '../src/room/room.js'
import { Access } from '../src/server/access.js'
import { DEFAULT_ROOM, loadRoom, saveAddresses } from '../src/room/config.js'
import { startHttp } from '../src/server/http.js'
import { AutoMixEngine } from '../src/engine/automix.js'
import { DEFAULT_PROFILE, mergeProfile } from '../src/engine/profile.js'
import { portBusyMessage } from '../src/portbusy.js'

const profiles = join(process.cwd(), 'profiles')

function boot(port: number) {
  const dir = mkdtempSync(join(tmpdir(), 'hard-'))
  const app = new App({ host: '', port: 80, dryRun: true, profilesDir: profiles })
  const room = new Room(app, { ...DEFAULT_ROOM }, profiles, join(dir, 'shows'), () => {})
  const server = startHttp(app, room, new Access(DEFAULT_ROOM.control), port, '127.0.0.1', join(process.cwd(), 'public'))
  return { close: () => { server.close(); server.closeAllConnections?.(); room.stop(); app.stop() } }
}
const raw = (port: number, request: string) => new Promise<string>((resolve) => {
  let out = ''
  const s = connect(port, '127.0.0.1', () => s.write(request))
  s.on('data', (d) => (out += d))
  s.on('close', () => resolve(out))
  s.on('error', () => resolve(out))
  setTimeout(() => s.destroy(), 700)
})

test('a malformed request path is refused and the server stays up', async () => {
  const h = boot(18711)
  try {
    for (const path of ['//', '//[', '//a%20b:x']) {
      const r = await raw(18711, `GET ${path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n`)
      assert.match(r, /^HTTP\/1\.1 (400|404)/, path)
    }
    assert.equal((await fetch('http://127.0.0.1:18711/api/whoami')).status, 200)
  } finally { h.close() }
})

test('a POST sent by another web site is refused; our own pages and non-browser clients are not', async () => {
  const h = boot(18712)
  const post = (headers: Record<string, string>) => fetch('http://127.0.0.1:18712/api/loudness/reset', { method: 'POST', headers }).then((r) => r.status)
  try {
    assert.equal(await post({ origin: 'https://example.com' }), 403)
    assert.equal(await post({ origin: 'null' }), 403)
    assert.equal(await post({ origin: 'http://127.0.0.1:18712' }), 200, 'our own page')
    assert.equal(await post({ origin: 'https://demo.example', 'x-forwarded-host': 'demo.example' }), 200, 'behind a proxy that rewrites Host')
    assert.equal(await post({}), 200, 'Companion, curl and the MCP server send no Origin')
  } finally { h.close() }
})

function rig(faders: Record<string, number>, patch = {}) {
  const e = new AutoMixEngine(mergeProfile(DEFAULT_PROFILE, patch))
  e.enabled = true
  const writes: string[] = []
  const run = (from: number, to: number, levels: Record<string, number>) => {
    for (let t = from; t < to; t += 100) {
      e.onMeters({ at: t, levels: Object.fromEntries(Object.entries(levels).map(([ch, db]) => [ch, { gain: db, pre: db, post: db }])) })
      for (const a of e.tick(t, (k) => faders[k] ?? 0)) { writes.push(a.key); faders[a.key] = a.value; e.onStateChange(a.key, a.value, t) }
    }
  }
  return { e, faders, writes, run }
}

test('auto-mix leaves a music bed that was turned off where it is', () => {
  const r = rig({ 'p.0.mix': -200, 'i.0.mix': 0 })
  r.run(0, 3000, { 'i.0': -20 })
  r.run(3000, 90_000, { 'i.0': -70 })
  assert.equal(r.faders['p.0.mix'], -200)
  assert.ok(!r.writes.includes('p.0.mix'))
})

test('auto-mix does not fade a turned-off mic, far end or master back up', () => {
  const r = rig({ 'i.0.mix': -200, 'p.1.mix': -96, 'm.mix': -200, 'p.0.mix': -200 },
    { voiceBalance: { enabled: true, minSpeechSec: 0 }, loudness: { enabled: true } })
  r.e.farEndOn = true
  r.run(0, 20_000, { 'i.0': -30, 'p.1': -30, m: -30 })
  assert.deepEqual(r.writes.filter((k) => k.endsWith('.mix')), [])
})

test('room.json saved with a byte-order mark (Windows PowerShell) is still read and saved', () => {
  const p = join(mkdtempSync(join(tmpdir(), 'bom-')), 'room.json')
  writeFileSync(p, '\ufeff{"room":"Lunchroom","dlz":{"host":"10.0.0.9"}}')
  assert.equal(loadRoom(p).dlz.host, '10.0.0.9')
  assert.deepEqual(saveAddresses(p, { dlzPort: 81 }), { ok: true })
  assert.equal(loadRoom(p).room, 'Lunchroom')
})

test('a damaged current show is set aside and the app still starts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'show-'))
  mkdirSync(join(dir, 'shows'), { recursive: true })
  writeFileSync(join(dir, 'shows', 'current.json'), '{"name": "Half wr')
  const app = new App({ host: '', port: 80, dryRun: true, profilesDir: profiles })
  const room = new Room(app, { ...DEFAULT_ROOM }, profiles, join(dir, 'shows'), () => {})
  room.stop(); app.stop()
  assert.ok(readdirSync(join(dir, 'shows')).some((f) => f.startsWith('current.json.damaged')))
})

test('a busy port says who has it: another Cue Card, or another program', async () => {
  const fake = createServer((req, res) => res.end(req.url === '/api/about' ? '{"name":"Cue Card","version":"0.8.2"}' : ''))
  await new Promise<void>((r) => fake.listen(18713, '127.0.0.1', r))
  try {
    const m = await portBusyMessage(18713, 'EADDRINUSE')
    assert.equal(m.running, '0.8.2')
    assert.match(m.text, /already running/)
    assert.match(m.text, /http:\/\/localhost:18713\//)
  } finally { fake.closeAllConnections(); fake.close() }
  const other = createServer((_q, res) => { res.statusCode = 404; res.end('nope') })
  await new Promise<void>((r) => other.listen(18714, '127.0.0.1', r))
  try {
    const m = await portBusyMessage(18714, 'EADDRINUSE')
    assert.equal(m.running, null)
    assert.match(m.text, /HTTP_PORT/)
    assert.match(m.text, /\$env:HTTP_PORT/)
  } finally { other.closeAllConnections(); other.close() }
  assert.match((await portBusyMessage(18715, 'EACCES')).text, /reserved|not allowed/)
})
