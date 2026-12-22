import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkWrite } from '../src/dlz/guard.js'

const html = readFileSync(join(process.cwd(), 'public', 'console.html'), 'utf8')

test('console page: every DSP slider range sits inside what the guard allows, and its key is writable', () => {
  const params = [...html.matchAll(/\{ k: [`'](eq\.b\$\{n\}\.\w+|[\w.]+)[`'], l: '([^']+)', min: (-?[\d.]+), max: (-?[\d.]+)/g)]
  assert.ok(params.length >= 20, `found ${params.length} parameters`)
  for (const [, k, label, min, max] of params) {
    const key = `i.0.${k.replace('${n}', '1')}`
    const lo = checkWrite(key, Number(min)), hi = checkWrite(key, Number(max))
    assert.equal(lo.ok && lo.value, Number(min), `${key} (${label}) min ${min} is clamped`)
    assert.equal(hi.ok && hi.value, Number(max), `${key} (${label}) max ${max} is clamped`)
  }
})

test('console page: bypass keys and send keys it writes are all allowed', () => {
  for (const k of ['eq.bypass', 'comp.bypass', 'gate.bypass', 'ds.bypass', 'eq.hp.bypass', 'eq.b1.bypass', 'eq.b2.bypass', 'eq.b3.bypass'])
    assert.equal(checkWrite(`i.0.${k}`, 1).ok, true, k)
  for (const k of ['aux.0.value', 'aux.3.value', 'fx.0.value', 'fx.1.value']) {
    assert.deepEqual(checkWrite(`i.1.${k}`, -200), { ok: true, value: -200 }, `${k} off`)
    assert.deepEqual(checkWrite(`p.0.${k}`, 6), { ok: true, value: 6 }, `${k} top`)
  }
})

test('console page: no dangerous command is offered, snapshot load sends its confirmation, pads use the pad API', () => {
  for (const bad of ['FORMAT_', 'FACTORY_RESET', 'FIRMWARE', 'SNAP_DELETE', 'BT_PAIR', 'SAMPLE_LOAD']) assert.ok(!html.includes(bad), bad)
  assert.match(html, /cmd\('SNAP_LOAD', \{ name: v \}, true\)/)
  assert.match(html, /\/api\/pad\/\$\{C\.pads\.bank\}\/\$\{i\}/)
  assert.match(html, /PLAYS AUDIO/)
})
