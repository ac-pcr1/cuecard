import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ScreenCloser } from '../src/screenclose.js'

const dir = () => mkdtempSync(join(tmpdir(), 'sc-'))

test('closing is only offered on the Windows program, and only when the script is there', async () => {
  const d = dir(); const script = join(d, 'close-room-screens.ps1'); writeFileSync(script, '')
  assert.equal(new ScreenCloser(join(d, 's.json'), [script], 'linux', false).available, false)
  assert.equal(new ScreenCloser(join(d, 's.json'), [script], 'win32', true).available, false, 'not in Docker')
  assert.equal(new ScreenCloser(join(d, 's.json'), [join(d, 'missing.ps1')], 'win32', false).available, false)
  assert.equal(new ScreenCloser(join(d, 's.json'), [script], 'win32', false).available, true)
  const r = await new ScreenCloser(join(d, 's.json'), [script], 'linux', false).close()
  assert.equal(r.ok, false); assert.match(r.reason!, /Windows/)
})

test('the close-on-End-show choice is remembered and starts off', () => {
  const d = dir(); const p = join(d, 's.json')
  const a = new ScreenCloser(p, [], 'win32', false)
  assert.equal(a.autoClose, false)
  a.setAutoClose(true)
  assert.equal(new ScreenCloser(p, [], 'win32', false).autoClose, true)
})

import { QuietMode } from '../src/quiet.js'
test('quiet mode is only offered on the Windows program, with its script, not in Docker', async () => {
  const d = dir(); const script = join(d, 'quiet-mode.ps1'); writeFileSync(script, '')
  assert.equal(new QuietMode([script], 'linux', false).available, false)
  assert.equal(new QuietMode([script], 'win32', true).available, false)
  assert.equal(new QuietMode([join(d, 'none.ps1')], 'win32', false).available, false)
  assert.equal(new QuietMode([script], 'win32', false).available, true)
  const r = await new QuietMode([script], 'linux', false).set(true)
  assert.equal(r.ok, false); assert.match(r.reason!, /Windows/)
})
