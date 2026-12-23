import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { ShowRunner } from '../src/show/show.js'
import { join } from 'node:path'
import { validateShow } from '../src/show/show.js'
import { parseCue, describeCue } from '../src/room/cues.js'

test('Demo 8 step template is valid, has 8 steps, and every cue parses', () => {
  const show = validateShow(JSON.parse(readFileSync(join(process.cwd(), 'shows', 'templates', 'demo-8-step.json'), 'utf8')))
  assert.equal(show.steps.length, 8)
  assert.equal(new Set(show.steps.map((s) => s.id)).size, 8)
  for (const s of show.steps) {
    assert.ok(['Holding', 'Presenter', 'Slides', 'Wide'].includes(s.scene ?? ''), `${s.id} scene ${s.scene}`)
    for (const c of s.cues ?? []) assert.equal(typeof parseCue(c), 'object', `${s.id}: "${c}"`)
  }
  assert.deepEqual(show.outputs, [])
})

test('testCue parses one line, runs it through runCue, and reports bad lines', async () => {
  const seen: unknown[] = []
  const r = new ShowRunner({ room: {}, runCue: async (c: unknown) => (seen.push(c), { ok: true }), log: () => {} } as never, mkdtempSync(join(tmpdir(), 'cue-')))
  const ok = await r.testCue('mute mic2')
  assert.equal(ok.ok, true)
  assert.equal(seen.length, 1)
  const bad = await r.testCue('mute banana')
  assert.equal(bad.ok, false)
  assert.equal(seen.length, 1)
})

test('after N s holds a cue back, and rejects nesting or silly delays', () => {
  const c = parseCue('after 5s mute mic2')
  assert.equal(typeof c, 'object')
  if (typeof c === 'string') return
  assert.equal(c.afterMs, 5000)
  assert.equal(describeCue(c), 'After 5s: mic2.mute'.replace('mic2.mute', 'i.1.mute = 1'))
  assert.equal((parseCue('after 500ms cam preset 2') as { afterMs: number }).afterMs, 500)
  assert.equal(typeof parseCue('after 5s after 2s mute mic1'), 'string')
  assert.equal(typeof parseCue('after 0s mute mic1'), 'string')
  assert.equal(typeof parseCue('after 5s nonsense'), 'string')
  assert.equal((parseCue('mute mic2') as { afterMs?: number }).afterMs, undefined)
})

test('cam preset accepts an optional speed 0-5 and rejects other trailing words', () => {
  const c = parseCue('cam stage preset 3 speed 2') as { kind: string; n: number; speed: number; cam: string }
  assert.deepEqual([c.n, c.speed, c.cam], [3, 2, 'stage'])
  assert.equal((parseCue('after 5s cam preset 3 speed 1') as { afterMs: number; speed: number }).speed, 1)
  assert.equal(typeof parseCue('cam preset 3 speed 9'), 'string')
  assert.equal(typeof parseCue('cam preset 3 fast'), 'string')
  assert.equal((parseCue('cam preset 3') as { speed?: number }).speed, undefined)
  assert.equal(describeCue(parseCue('cam preset 3 speed 2') as never), 'Camera preset 3 at speed 2')
})
