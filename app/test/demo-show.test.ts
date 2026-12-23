import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { ShowRunner } from '../src/show/show.js'
import { join } from 'node:path'
import { validateShow } from '../src/show/show.js'
import { parseCue } from '../src/room/cues.js'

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
