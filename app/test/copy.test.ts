import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { loadCopy, say } from '../src/copy.js'
import { Access } from '../src/server/access.js'

const pub = join(process.cwd(), 'public')
const table = loadCopy(pub)
const req = (addr: string, cookie = '') => ({ socket: { remoteAddress: addr }, headers: { cookie } }) as any

test('every wording entry has a simple and an advanced text', () => {
  const raw = JSON.parse(readFileSync(join(pub, 'copy.json'), 'utf8')) as Record<string, any>
  for (const [k, v] of Object.entries(raw)) {
    if (k.startsWith('_')) continue
    assert.equal(typeof v.simple, 'string', `${k} needs a simple text`)
    assert.equal(typeof v.advanced, 'string', `${k} needs an advanced text`)
  }
})

test('say picks the mode, fills values, and shows the key when it is missing', () => {
  assert.equal(say(table, 'bar.watch', 'simple'), 'WATCH ONLY \u2013 cannot make changes')
  assert.match(say(table, 'bar.watch', 'advanced'), /control\.allowFrom/)
  assert.equal(say(table, 'bar.control', 'advanced', { via: 'PIN session' }), 'CONTROL \u2013 PIN session')
  assert.equal(say(table, 'nope.nothing', 'simple'), 'nope.nothing')
})

test('every wording key used in the code exists in the table', () => {
  const files = [...readdirSync(pub).filter((f) => /\.(html|js)$/.test(f)).map((f) => join(pub, f)), join(process.cwd(), 'src/server/http.ts')]
  const used = new Set<string>()
  for (const f of files) for (const m of readFileSync(f, 'utf8').matchAll(/\b(?:uiT|T)\('([a-z][\w.]*)'\s*[,)]/g)) used.add(m[1])
  for (const f of files) for (const m of readFileSync(f, 'utf8').matchAll(/data-say="([\w.]+)"/g)) used.add(m[1])
  assert.ok(used.size >= 5, 'found the keys in use')
  for (const k of used) assert.ok(table[k], `copy.json is missing "${k}"`)
})

test('access.via says why a device has control', () => {
  const a = new Access({ remote: true, pin: '2468', allowFrom: ['192.168.1.20'] })
  assert.equal(a.via(req('127.0.0.1')), 'local')
  assert.equal(a.via(req('::ffff:192.168.1.20')), 'allowFrom')
  assert.equal(a.via(req('192.168.1.42')), '')
  const t = a.unlock(req('192.168.1.42'), '2468')
  assert.ok(t.ok)
  if (t.ok) assert.equal(a.via(req('192.168.1.42', `dlz_ctl=${t.token}`)), 'pin')
})
