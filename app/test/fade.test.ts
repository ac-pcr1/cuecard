import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FadeRunner } from '../src/engine/fade.js'
import { parseCue, describeCue, runCue } from '../src/room/cues.js'

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
function rig(start: number | null, dry = false) {
  const state = new Map<string, number>(); if (start !== null) state.set('p.0.mix', start)
  const writes: number[] = []; const logs: string[] = []
  const f = new FadeRunner({ get: (k) => state.get(k) ?? null, set: (k, v) => (writes.push(v), state.set(k, v), { ok: true }), dryRun: () => dry, log: (m) => logs.push(m) }, { stepMs: 15 })
  return { f, state, writes, logs }
}

test('a fade runs from the live level to the target and ends exactly on it', async () => {
  const { f, writes } = rig(0)
  assert.equal(f.start('p.0.mix', -20, 150).ok, true)
  await wait(300)
  assert.ok(writes.length >= 4, 'several steps')
  assert.ok(writes.every((v, i) => i === 0 || v <= writes[i - 1]), 'only moves down')
  assert.equal(writes.at(-1), -20); assert.deepEqual(f.active(), [])
})

test('a fader moved by hand stops the fade and is left alone', async () => {
  const { f, state, writes, logs } = rig(0)
  f.start('p.0.mix', -40, 400)
  await wait(80)
  state.set('p.0.mix', -30) // the operator grabs it
  const n = writes.length
  await wait(120)
  assert.equal(writes.length, n, 'no more writes'); assert.deepEqual(f.active(), [])
  assert.ok(logs.some((l) => l.includes('moved by hand')))
})

test('dry run is one write; unknown fader refuses; a new fade replaces the old one', async () => {
  const d = rig(0, true); d.f.start('p.0.mix', -10, 1000); assert.deepEqual(d.writes, [-10]); assert.equal(d.f.active().length, 0)
  assert.equal(rig(null).f.start('p.0.mix', -10, 100).ok, false)
  const { f, writes } = rig(0); f.start('p.0.mix', -30, 2000); f.start('p.0.mix', 5, 2000)
  assert.equal(f.active().length, 1); f.cancel(); assert.equal(f.active().length, 0); assert.ok(writes.length >= 1)
})

test('fade cues parse, describe and run', async () => {
  assert.deepEqual(parseCue('fade player1 -20 over 3s'), { kind: 'fade', key: 'p.0.mix', to: -20, ms: 3000, curve: 'linear' })
  assert.deepEqual(parseCue('fade mic1 off over 2s ease'), { kind: 'fade', key: 'i.0.mix', to: -96, ms: 2000, curve: 'ease' })
  assert.deepEqual(parseCue('Fade main 0 over 500ms'), { kind: 'fade', key: 'm.mix', to: 0, ms: 500, curve: 'linear' })
  for (const bad of ['fade player1 -20', 'fade nope -20 over 3s', 'fade player1 20 over 3s', 'fade player1 -20 over 0s', 'fade player1 -20 over 9999s']) assert.equal(typeof parseCue(bad), 'string', bad)
  assert.equal(describeCue(parseCue('fade player1 -20 over 3s') as any), 'Fade p.0 to -20 dB over 3s')
  const calls: unknown[] = []
  await runCue(parseCue('fade player1 -20 over 3s') as any, { set: () => ({ ok: true }), command: () => ({ ok: true }), fade: (...a) => (calls.push(a), { ok: true }) })
  assert.deepEqual(calls, [['p.0.mix', -20, 3000, 'linear']])
})
