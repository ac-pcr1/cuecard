import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, chmodSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TestStream } from '../src/teststream.js'

test('test stream: unavailable when disabled or missing', () => {
  assert.equal(new TestStream(['/nope/mediamtx.exe'], true).canStart, false)
  const d = mkdtempSync(join(tmpdir(), 'ts-')); const f = join(d, 'mediamtx.exe')
  // Windows will not run a shell script named .exe, so there the stand-in program is a copy of node
  if (process.platform === 'win32') copyFileSync(process.execPath, f)
  else { writeFileSync(f, '#!/bin/sh\nsleep 30\n'); chmodSync(f, 0o755) }
  assert.equal(new TestStream([f], false).canStart, false)
  assert.equal(new TestStream([f], false).start().ok, false)
})

test('test stream: starts and stops the bundled program', async () => {
  const d = mkdtempSync(join(tmpdir(), 'ts-')); const f = join(d, 'mediamtx.exe')
  // Windows will not run a shell script named .exe, so there the stand-in program is a copy of node
  if (process.platform === 'win32') copyFileSync(process.execPath, f)
  else { writeFileSync(f, '#!/bin/sh\nsleep 30\n'); chmodSync(f, 0o755) }
  const t = new TestStream([f], true)
  assert.equal(t.canStart, true)
  assert.equal(t.start().ok, true); assert.equal(t.managed, true)
  t.stop(); assert.equal(t.managed, false)
})
