import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseCue, runCue, describeCue, triggerPad } from '../src/room/cues.js'
import { Presenters } from '../src/room/presenters.js'
import { LoudnessMeter } from '../src/engine/loudness.js'
import { MicCheck } from '../src/engine/miccheck.js'
import { AutoMixEngine } from '../src/engine/automix.js'
import { DEFAULT_PROFILE, mergeProfile } from '../src/engine/profile.js'
import { checkWrite } from '../src/dlz/guard.js'

const frame = (at: number, levels: Record<string, number>) => ({
  at,
  levels: Object.fromEntries(Object.entries(levels).map(([ch, db]) => [ch, { gain: db, pre: db - 3, post: db }])),
})

// ---- cues ------------------------------------------------------------------
test('cues: parse the documented forms and refuse the rest', () => {
  assert.deepEqual(parseCue('pad 2 3'), { kind: 'pad', bank: 1, idx: 2 })
  assert.deepEqual(parseCue('  stop   pads '), { kind: 'stoppads' })
  assert.deepEqual(parseCue('snapshot Lunch talk'), { kind: 'snapshot', name: 'Lunch talk' })
  assert.deepEqual(parseCue('mute mic2'), { kind: 'set', key: 'i.1.mute', value: 1 })
  assert.deepEqual(parseCue('unmute player1'), { kind: 'set', key: 'p.0.mute', value: 0 })
  assert.deepEqual(parseCue('fx reverb on'), { kind: 'set', key: 'f.1.bypass', value: 0 }, 'f.1 is the reverb; bypass 0 means the effect is on')
  assert.deepEqual(parseCue('fx delay off'), { kind: 'set', key: 'f.0.bypass', value: 1 })
  assert.deepEqual(parseCue('player play'), { kind: 'cmd', cmd: 'MEDIA_PLAY' })
  assert.deepEqual(parseCue('rec stop'), { kind: 'cmd', cmd: 'REC_STOP' })
  assert.deepEqual(parseCue('rec resume'), { kind: 'cmd', cmd: 'REC_CONT' })
  assert.deepEqual(parseCue('set i.0.mix -10'), { kind: 'set', key: 'i.0.mix', value: -10 })
  for (const bad of ['pad 9 1', 'pad 1 7', 'mute mic9', 'fx chorus on', 'fx voice on', 'fx phone off', 'player rewind', 'set settings.bt.enabled 1', 'format sd', ''])
    assert.equal(typeof parseCue(bad), 'string', bad)
  assert.match(describeCue(parseCue('pad 1 3') as never), /pad/i)
})

test('cues: a pad cue picks the bank, presses, then releases', async () => {
  const sent: string[] = []
  const t = {
    set: (k: string, v: number | string) => (sent.push(`set ${k}=${v}`), { ok: true }),
    command: (c: string, a?: Record<string, unknown>) => (sent.push(`${c} ${JSON.stringify(a ?? {})}`), { ok: true }),
  }
  const r = await runCue(parseCue('pad 3 2') as never, t, async () => {})
  assert.equal(r.ok, true)
  assert.deepEqual(sent, ['set bank=2', 'PADPRSD {"idx":1,"val":1}', 'PADPRSD {"idx":1,"val":0}'])
})

test('send cues: headphone and FX sends by name, level checked', () => {
  assert.deepEqual(parseCue('send mic1 phones2 -10'), { kind: 'set', key: 'i.0.aux.1.value', value: -10 })
  assert.deepEqual(parseCue('send player1 reverb off'), { kind: 'set', key: 'p.0.fx.1.value', value: -200 })
  assert.deepEqual(parseCue('send MIC3 delay -6.5'), { kind: 'set', key: 'i.2.fx.0.value', value: -6.5 })
  assert.deepEqual(parseCue('send samples phones 4 0'), { kind: 'set', key: 's.aux.3.value', value: 0 })
  for (const bad of ['send mic1 phones5 -10', 'send mic1 phones1 7', 'send mic1 phones1 -97', 'send main phones1 0', 'send samples reverb 0', 'send mic9 reverb 0', 'send mic1 voice 0', 'send mic1 reverb'])
    assert.equal(typeof parseCue(bad), 'string', bad)
})

test('triggerPad: refuses a bad bank or pad and presses nothing', async () => {
  const sent: string[] = []
  const t = { set: (k: string, v: number | string) => (sent.push(`set ${k}=${v}`), { ok: true }), command: (c: string) => (sent.push(c), { ok: true }) }
  for (const [b, i] of [[8, 0], [-1, 0], [0, 6], [0, -1], [0.5, 1], [0, 1.5]]) assert.equal((await triggerPad(b, i, t, async () => {})).ok, false, `${b},${i}`)
  assert.deepEqual(sent, [])
  assert.equal((await triggerPad(7, 5, t, async () => {})).ok, true)
  assert.deepEqual(sent, ['set bank=7', 'PADPRSD', 'PADPRSD'])
})

// ---- presenters ----------------------------------------------------------------
test('presenters: save what the mixer reports, load it onto another mic', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pres-'))
  try {
    const p = new Presenters(dir)
    const mixer: Record<string, number> = { 'i.0.gain': 47, 'i.0.comp.thresh': -22, 'i.0.comp.ratio': 4, 'i.0.eq.bypass': 0 }
    assert.equal(p.save('Dana', 'i.9', (k) => mixer[k]).ok, false)
    const s = p.save('Dana', 'i.0', (k) => mixer[k])
    assert.equal(s.ok, true)
    assert.deepEqual(p.list(), ['Dana'])
    const writes: string[] = []
    const l = p.load('Dana', 'i.2', (k, v) => { writes.push(`${k}=${v}`); return checkWrite(k, v) })
    assert.equal(l.ok, true)
    assert.deepEqual(writes.sort(), ['i.2.comp.ratio=4', 'i.2.comp.thresh=-22', 'i.2.eq.bypass=0', 'i.2.gain=47'])
    assert.equal(p.load('Nobody', 'i.0', () => ({ ok: true })).ok, false)
  } finally { rmSync(dir, { recursive: true }) }
})

// ---- loudness ----------------------------------------------------------------
test('loudness: steady program reads near its level; drift is flagged only after a while', () => {
  const m = new LoudnessMeter({ targetLufs: -16, toleranceLu: 2, offsetDb: 0, warnAfterSec: 10 })
  let t = 0
  for (; t < 20000; t += 100) m.add(-16, t)
  let s = m.status(t)
  assert.equal(s.state, 'ok')
  assert.ok(Math.abs((s.shortTerm ?? 0) + 16) < 0.5)
  assert.ok(Math.abs((s.integrated ?? 0) + 16) < 0.5)
  for (let u = t; u < t + 5000; u += 100) m.add(-8, u)
  assert.equal(m.status(t + 5000).state, 'ok', 'not loud yet: under warnAfterSec')
  for (t += 5000; t < 40000; t += 100) m.add(-8, t)
  assert.equal(m.status(t).state, 'loud')
  for (; t < 60000; t += 100) m.add(-80, t)
  s = m.status(t)
  assert.equal(s.state, 'silent')
  m.reset()
  assert.equal(m.status(t).integrated, null)
})

// ---- mic check ------------------------------------------------------------------
test('mic check: dead, hot and good mics get the right verdicts and gain suggestions', () => {
  const mc = new MicCheck({ listenSec: 2, targetDb: -20, deadDb: -55, lowDb: -32, hotPeakDb: -6, clipDb: -1 })
  const mixer: Record<string, number> = { 'i.0.gain': 40, 'i.1.gain': 40, 'i.2.gain': 40, 'i.2.mute': 0 }
  const read = (k: string) => mixer[k] ?? 0
  mc.start([{ ch: 'i.0', label: 'Host' }, { ch: 'i.1', label: 'Guest 1' }, { ch: 'i.2', label: 'Guest 2' }])
  const run = (ch: string, db: (t: number) => number, t0: number) => {
    mc.listen(t0)
    let t = t0
    for (; t <= t0 + 2100; t += 50) mc.feed(ch, db(t), t, read)
    mc.tick(t, read)
    return t
  }
  let t = run('i.0', (t) => -21 + Math.sin(t) * 3, 0)
  assert.equal(mc.results[0].verdict, 'ok')
  assert.equal(mc.index, 1, 'moves on after an ok mic')
  t = run('i.1', () => -95, t + 100)
  assert.equal(mc.results[1].verdict, 'dead')
  assert.equal(mc.index, 1, 'stays on a problem mic')
  mc.goTo(2)
  run('i.2', (t) => -8 + Math.sin(t) * 3, t + 100)
  assert.equal(mc.results[2].verdict, 'hot')
  assert.ok(mc.results[2].suggestGain !== null && mc.results[2].suggestGain < 40)
})

// ---- assists ------------------------------------------------------------------
function rig(patch = {}) {
  const e = new AutoMixEngine(mergeProfile(DEFAULT_PROFILE, patch))
  const faders: Record<string, number> = { 'p.0.mix': -10, 'p.1.mix': 0, 'i.0.mix': 0, 'i.1.mix': 0, 'i.0.gain': 40, 'm.mix': 0 }
  const tick = (t: number) => {
    const acts = e.tick(t, (k) => faders[k] ?? 0)
    for (const a of acts) { faders[a.key] = a.value; e.onStateChange(a.key, a.value, t) }
    return acts
  }
  return { e, faders, tick }
}

test('music ducking works on its own (auto-mix off) and ignores a muted mic', () => {
  const { e, faders, tick } = rig()
  e.duckOn = true
  faders['i.1.mute'] = 1
  let t = 0
  for (; t < 3000; t += 100) { e.onMeters(frame(t, { 'i.1': -20 })); tick(t) }
  assert.equal(faders['p.0.mix'], -10, 'a muted mic does not duck the music')
  for (; t < 6000; t += 100) { e.onMeters(frame(t, { 'i.0': -20 })); tick(t) }
  assert.equal(faders['p.0.mix'], -22, 'an open mic ducks it')
  assert.equal(faders['i.0.mix'], 0, 'nothing else moves with auto-mix off')
  for (; t < 15000; t += 100) { e.onMeters(frame(t, { 'i.0': -70 })); tick(t) }
  assert.equal(faders['p.0.mix'], -10, 'back up after')
})

test('Zoom leveling rides a quiet far end up and a loud one down, within its limit', () => {
  const { e, faders, tick } = rig({ beds: [] })
  e.farEndOn = true
  let t = 0
  for (; t < 60000; t += 100) { e.onMeters(frame(t, { 'p.1': -32 })); tick(t) }
  assert.equal(faders['p.1.mix'], 10, 'quiet guest: up, capped at +10')
  for (; t < 180000; t += 100) { e.onMeters(frame(t, { 'p.1': -18 })); tick(t) }
  assert.ok(faders['p.1.mix'] <= -3 && faders['p.1.mix'] >= -5, `loud guest: down to about -4 (got ${faders['p.1.mix']})`)
  const before = faders['p.1.mix']
  for (; t < 200000; t += 100) { e.onMeters(frame(t, { 'p.1': -80 })); tick(t) }
  assert.equal(faders['p.1.mix'], before, 'holds while the far end is silent')
})

test('Zoom leveling backs off when the operator moves the fader', () => {
  const { e, faders, tick } = rig({ beds: [] })
  e.farEndOn = true
  let t = 0
  for (; t < 5000; t += 100) { e.onMeters(frame(t, { 'p.1': -32 })); tick(t) }
  faders['p.1.mix'] = -6
  e.onStateChange('p.1.mix', -6, t)
  for (; t < 15000; t += 100) { e.onMeters(frame(t, { 'p.1': -32 })); tick(t) }
  assert.equal(faders['p.1.mix'], -6)
})
