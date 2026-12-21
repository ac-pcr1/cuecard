import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { wipeDemoState, makeRateLimiter } from '../src/demo.js'

test('wipeDemoState puts shows, presenters, state and room settings back to the shipped defaults', () => {
  const root = mkdtempSync(join(tmpdir(), 'demo-'))
  const defs = mkdtempSync(join(tmpdir(), 'defs-'))
  for (const d of ['shows.default', 'shows', 'presenters.default', 'presenters', 'state']) mkdirSync(join(root, d), { recursive: true })
  writeFileSync(join(root, 'shows.default', 'current.json'), 'start')
  writeFileSync(join(root, 'shows', 'current.json'), 'messed up')
  writeFileSync(join(root, 'shows', 'visitor-show.json'), 'x')
  writeFileSync(join(root, 'presenters', 'someone.json'), 'x')
  writeFileSync(join(root, 'state', 'recording.json'), 'x')
  writeFileSync(join(defs, 'room.demo.json'), '{"room":"demo"}')
  const roomPath = join(root, 'room.json'); writeFileSync(roomPath, '{"room":"changed"}')
  wipeDemoState(root, roomPath, defs)
  assert.deepEqual(readdirSync(join(root, 'shows')), ['current.json'])
  assert.equal(readFileSync(join(root, 'shows', 'current.json'), 'utf8'), 'start')
  assert.deepEqual(readdirSync(join(root, 'presenters')), [])
  assert.equal(existsSync(join(root, 'state', 'recording.json')), false)
  assert.equal(readFileSync(roomPath, 'utf8'), '{"room":"demo"}')
})

test('rate limiter allows a burst up to the limit per second, then refuses, then recovers', () => {
  const ok = makeRateLimiter(3)
  assert.deepEqual([ok('a', 0), ok('a', 10), ok('a', 20), ok('a', 30)], [true, true, true, false])
  assert.equal(ok('b', 30), true)
  assert.equal(ok('a', 1100), true)
})
