import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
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
