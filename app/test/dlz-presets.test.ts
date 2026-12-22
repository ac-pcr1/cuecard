import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkCommand, checkWrite } from '../src/dlz/guard.js'
import { App } from '../src/app.js'
import { Room } from '../src/room/room.js'
import { Access } from '../src/server/access.js'
import { DEFAULT_ROOM } from '../src/room/config.js'
import { startHttp } from '../src/server/http.js'

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

test('guard: preset list and read are reads with plain arguments; the name label is a plain string', () => {
  const l = checkCommand('PRESET_LIST', { type: 'eq' })
  assert.ok(l.ok && l.read)
  assert.ok(!checkCommand('PRESET_LIST', { type: 'ch' }).ok, 'only eq, comp, gate and ds')
  assert.ok(checkCommand('PRESET_READ', { type: 'comp', name: '7B Comp' }).ok)
  assert.ok(!checkCommand('PRESET_READ', { type: 'comp', name: '../x' }).ok)
  assert.ok(!checkCommand('PRESET_WRITE', { type: 'eq', name: 'x', data: {} }).ok, 'saving stays on the console')
  assert.ok(!checkCommand('PRESET_DELETE', { type: 'eq', name: 'x' }).ok)
  assert.ok(!checkCommand('PRESET_RENAME', { type: 'eq', name: 'x', newName: 'y' }).ok)
  assert.ok(checkWrite('i.0.eq.prname', 'EM-99B').ok)
  assert.ok(!checkWrite('i.0.eq.prname', 'a<script>').ok)
  assert.ok(!checkWrite('i.0.eq.prname', 5).ok)
  assert.ok(!checkWrite('i.4.eq.prname', 'x').ok)
})

function boot(port: number) {
  const dir = mkdtempSync(join(tmpdir(), 'pre-'))
  writeFileSync(join(dir, 'room.json'), '{"room":"T"}'); mkdirSync(join(dir, 'shows'))
  const app = new App({ host: '', port: 80, dryRun: true, profilesDir: join(process.cwd(), 'profiles') })
  const lines: string[] = []
  ;(app as any).log = (m: string) => lines.push(m)
  ;(app.mixer as any).receive({ cmd: 'INIT', id: 1, data: { 'i.0.eq.b1.freq': 200, 'i.0.eq.prname': 'Old' } })
  const asked: Array<[string, unknown]> = []
  ;(app.mixer as any).request = async (cmd: string, args: any) => {
    asked.push([cmd, args])
    if (cmd === 'PRESET_LIST') return { ok: true, data: ['EM-99B', 'Flat'] }
    return { ok: true, data: { 'b1.bypass': 0, 'b1.type': 'bell', 'b1.freq': 217.5, 'b1.gain': 3, 'b1.q': 1.89, 'b1.slope': 12, 'hp.freq': 69, 'hp.q': 1.02, 'hp.type': 'hpf' } }
  }
  const room = new Room(app, { ...DEFAULT_ROOM }, join(process.cwd(), 'profiles'), join(dir, 'shows'), () => {})
  const server = startHttp(app, room, new Access(DEFAULT_ROOM.control), port, '127.0.0.1', join(process.cwd(), 'public'), join(dir, 'room.json'))
  return { app, lines, asked, close: () => { server.close(); server.closeAllConnections?.(); room.stop(); app.stop() } }
}

test('presets over HTTP: list is a read, load needs confirm and writes only keys the guard allows', async () => {
  const s = boot(18162)
  try {
    const list = await fetch('http://127.0.0.1:18162/api/presets/eq').then((r) => r.json() as Promise<any>)
    assert.deepEqual(list, { ok: true, names: ['EM-99B', 'Flat'] })
    assert.notEqual((await fetch('http://127.0.0.1:18162/api/presets/ch')).status, 200, 'unknown kinds are not served')
    const post = (b: unknown) => fetch('http://127.0.0.1:18162/api/preset/load', { method: 'POST', body: JSON.stringify(b) })
    const no = await post({ strip: 'i.0', type: 'eq', name: 'EM-99B' })
    assert.equal(no.status, 409)
    assert.equal(s.asked.filter(([c]) => c === 'PRESET_READ').length, 0, 'nothing is read or written without the confirm')
    const ok = await (await post({ strip: 'i.0', type: 'eq', name: 'EM-99B', confirm: true })).json() as any
    assert.ok(ok.ok)
    assert.deepEqual([...ok.applied].sort(), ['b1.bypass', 'b1.freq', 'b1.gain', 'b1.q', 'hp.freq'].sort())
    assert.deepEqual([...ok.skipped].sort(), ['b1.slope', 'hp.q'].sort(), 'numbers the guard has no rule for are left alone (so are the text values b1.type and hp.type)')
    await wait(400)
    const w = s.lines.filter((l) => l.includes('would write')).join('\n')
    assert.match(w, /\[source=api ip=127\.0\.0\.1 route=\/api\/preset\/load > preset:eq:EM-99B\]/)
    assert.ok(w.includes('"i.0.eq.b1.freq":217.5') && w.includes('"i.0.eq.prname":"EM-99B"'), w)
    const bad = await (await post({ strip: 'm', type: 'eq', name: 'EM-99B', confirm: true })).json() as any
    assert.equal(bad.ok, false)
  } finally { s.close() }
})
