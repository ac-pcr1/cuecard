import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AutoMixEngine } from '../src/engine/automix.js'
import { DEFAULT_PROFILE, mergeProfile } from '../src/engine/profile.js'

const frame = (at: number, levels: Record<string, number>) => ({
  at,
  levels: Object.fromEntries(Object.entries(levels).map(([ch, db]) => [ch, { gain: db, pre: db - 3, post: db }])),
})

function rig(patch = {}) {
  const e = new AutoMixEngine(mergeProfile(DEFAULT_PROFILE, patch))
  e.enabled = true
  const faders: Record<string, number> = { 'p.0.mix': -10, 'i.0.mix': 0, 'i.1.mix': 0, 'i.0.gain': 40, 'i.1.gain': 40, 'm.mix': 0 }
  const tick = (t: number) => {
    const acts = e.tick(t, (k) => faders[k] ?? 0)
    for (const a of acts) {
      faders[a.key] = a.value
      e.onStateChange(a.key, a.value, t) // the mixer echoes our own writes
    }
    return acts
  }
  return { e, faders, tick }
}

test('does nothing while disabled', () => {
  const { e, tick } = rig()
  e.enabled = false
  e.onMeters(frame(0, { 'i.0': -20 }))
  assert.deepEqual(tick(100), [])
})

test('ducks the bed under voice and brings it back after the hold', () => {
  const { e, faders, tick } = rig()
  let t = 0
  for (; t < 2000; t += 100) { e.onMeters(frame(t, { 'i.0': -20 })); tick(t) }
  assert.equal(faders['p.0.mix'], -22, 'ducked by 12 dB')
  for (; t < 12000; t += 100) { e.onMeters(frame(t, { 'i.0': -70 })); tick(t) }
  assert.equal(faders['p.0.mix'], -10, 'released to base')
})

test('voice balance raises a quiet mic in 0.5 dB steps, within the trim limit', () => {
  const { e, faders, tick } = rig({ duck: { ...DEFAULT_PROFILE.duck }, beds: [], voiceBalance: { ...DEFAULT_PROFILE.voiceBalance, enabled: true } })
  let t = 0
  for (; t < 120000; t += 100) { e.onMeters(frame(t, { 'i.0': -20, 'i.1': -32 })); if (t % 1000 === 0) tick(t) }
  assert.equal(faders['i.0.mix'], 0, 'already on target')
  assert.equal(faders['i.1.mix'], 6, 'quiet guest raised to the +6 dB limit')
})

test('voice balance is off unless a profile turns it on, so mic faders are not moved by the app', () => {
  const { e, faders, tick } = rig({ beds: [] })
  let t = 0
  for (; t < 60000; t += 100) { e.onMeters(frame(t, { 'i.0': -20, 'i.1': -32 })); if (t % 1000 === 0) tick(t) }
  assert.equal(faders['i.0.mix'], 0)
  assert.equal(faders['i.1.mix'], 0, 'quiet guest left where the hand put it')
})

test('operator fader move puts the channel on hold', () => {
  const { e, faders, tick } = rig({ beds: [], voiceBalance: { ...DEFAULT_PROFILE.voiceBalance, enabled: true } })
  let t = 0
  for (; t < 30000; t += 100) { e.onMeters(frame(t, { 'i.1': -30 })); if (t % 1000 === 0) tick(t) }
  const before = faders['i.1.mix']
  e.onStateChange('i.1.mix', -4, t) // someone grabbed the fader
  faders['i.1.mix'] = -4
  for (; t < 60000; t += 100) { e.onMeters(frame(t, { 'i.1': -30 })); if (t % 1000 === 0) tick(t) }
  assert.ok(before > 0)
  assert.equal(faders['i.1.mix'], -4, 'left alone during hold')
  assert.ok(e.isHandsOff('i.1', t))
})

test('clip guard drops preamp gain once, then waits', () => {
  const { e, faders, tick } = rig({ beds: [] , voiceBalance: { ...DEFAULT_PROFILE.voiceBalance, enabled: false } })
  for (let t = 0; t < 500; t += 100) e.onMeters(frame(t, { 'i.0': 0 }))
  const a = tick(500)
  assert.deepEqual(a.map((x) => [x.key, x.value]), [['i.0.gain', 37]])
  for (let t = 600; t < 1100; t += 100) e.onMeters(frame(t, { 'i.0': 0 }))
  assert.deepEqual(tick(1100), [], 'cooldown')
  assert.equal(faders['i.0.gain'], 37)
})

test('profile setup skips AutoMix weights until their scale is verified', () => {
  const { e } = rig()
  assert.ok(!e.setupActions().some((a) => a.key.endsWith('amixweight')))
  e.setProfile(mergeProfile(DEFAULT_PROFILE, { writeAutomixWeights: true }))
  assert.ok(e.setupActions().some((a) => a.key === 'i.0.amixweight'))
})

test('a late echo of an earlier write is not mistaken for an operator move', () => {
  const { e, faders } = rig()
  let t = 0
  const acts: string[] = []
  for (; t < 1000; t += 100) {
    e.onMeters(frame(t, { 'i.0': -20 }))
    for (const a of e.tick(t, (k) => faders[k] ?? 0)) { faders[a.key] = a.value; acts.push(String(a.value)) }
  }
  assert.ok(acts.length >= 2)
  e.onStateChange('p.0.mix', Number(acts[0]), t) // first value echoed after later ones
  assert.equal(e.isHandsOff('p.0', t), false)
})
