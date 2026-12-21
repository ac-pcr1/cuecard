import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import { ShowRecorder, describeEvent } from '../src/show/recorder.js'
import { App } from '../src/app.js'
import { MIXER_MAKES, type Mixer, type MixerEvents, type ConnectionStatus, type Scalar, type Value } from '../src/mixer/mixer.js'

const show = { name: 'Gala night', steps: [{ title: 'Holding', durationMin: 20 }, { title: 'Welcome' }] }
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

test('a run is recorded and read back as a timeline and CSV', () => {
  let t = 1_000_000
  const r = new ShowRecorder(mkdtempSync(join(tmpdir(), 'runs-')), () => t)
  r.enabled = true
  r.event('step', { index: 0, title: 'ignored: not recording' })
  r.begin(show, false)
  t += 5000; r.event('step', { index: 0, title: 'Holding', fired: [{ what: 'OBS scene Holding', ok: true }] })
  t += 61_000; r.event('output', { id: 'stream', label: 'Stream', state: 'live' })
  t += 1000; r.event('mark', { text: 'mic 2 crackled, "check"' })
  t += 1000; r.end('End show')
  const list = r.list()
  assert.equal(list.length, 1); assert.equal(list[0].show, 'Gala night'); assert.equal(list[0].events, 4); assert.equal(list[0].ended, 'End show'); assert.equal(list[0].durationMs, 68_000)
  const run = r.get(list[0].id)!
  assert.equal(run.events[0].text, 'Step 1: Holding (planned 20 min) (OBS scene Holding ok)')
  assert.equal(run.events[1].text, 'Stream: live')
  const csv = r.csv(list[0].id)!
  assert.ok(csv.startsWith('elapsed,time,type,what\n0:05,')); assert.ok(csv.includes('""check""'), 'quotes escaped')
  assert.equal(r.current, null)
})

test('desk moves: mutes at once, faders once they settle, and a new run closes the old one', async () => {
  const r = new ShowRecorder(mkdtempSync(join(tmpdir(), 'runs-')))
  r.enabled = true
  r.begin(show, true)
  r.desk('i.0.mute', 1, 0)
  for (const v of [-10, -9, -8]) { r.desk('p.0.mix', v, -12); await wait(20) }
  await wait(1100)
  r.begin(show, false)
  const [a, b] = [r.list()[1], r.list()[0]]
  assert.equal(a.rehearsal, true); assert.equal(b.rehearsal, false); assert.equal(a.ended, 'a new run started')
  const ev = r.get(a.id)!.events
  assert.deepEqual(ev.filter((e) => e.type === 'desk').map((e) => e.text), ['Desk: mic1 muted', 'Desk: player1 fader -8.0 dB'])
  assert.equal((ev.find((e: any) => e.key === 'p.0.mix') as any)?.prev, -12, 'prev is where the move began')
  assert.equal(describeEvent({ type: 'desk', key: 'i.1.mix', value: -96, ms: 0, at: '' }), 'Desk: mic2 fader off')
})

test('the app tells a hand-move on the desk from its own writes', () => {
  class M extends EventEmitter<MixerEvents> implements Mixer {
    state = new Map<string, Scalar>(); status: ConnectionStatus = 'ready'; dryRun = false; lastMeterAt = 0; model = 'm'; snapshots: string[] = []
    connect() {} close() {} command() { return { ok: true } } num(k: string, f = 0) { const v = this.state.get(k); return typeof v === 'number' ? v : f }
    set(k: string, v: Value) { this.state.set(k, v); return { ok: true } }
  }
  let m!: M
  MIXER_MAKES.push({ id: 'm', label: 'm', port: 1, create: () => (m = new M()) })
  try {
    const app = new App({ host: 'x', port: 1, driver: 'm', dryRun: false, profilesDir: '.' })
    const desk: string[] = []; app.on('desk', (k, v) => desk.push(`${k}=${v}`))
    app.manualSet('i.0.mute', 1); m.emit('change', 'i.0.mute', 1, 0)   // our write echoing back
    m.emit('change', 'i.1.mute', 1, 0)                                  // somebody at the desk
    m.emit('change', 'i.0.gain', 30, 20)                                // not a fader or mute: ignored
    assert.deepEqual(desk, ['i.1.mute=1'])
    app.stop()
  } finally { MIXER_MAKES.pop() }
})

test('recording is off until switched on, the choice is remembered, and switching off ends a run', () => {
  const dir = mkdtempSync(join(tmpdir(), 'runs-')), pref = join(dir, 'pref', 'recording.json')
  const r = new ShowRecorder(join(dir, 'runs'), Date.now, pref)
  assert.equal(r.enabled, false)
  r.begin(show, false); r.event('step', { index: 0, title: 'x' })
  assert.equal(r.current, null); assert.equal(r.list().length, 0, 'nothing is written while off')
  assert.equal(r.setEnabled(true), true)
  assert.equal(new ShowRecorder(join(dir, 'runs'), Date.now, pref).enabled, true, 'remembered after a restart')
  r.begin(show, false); assert.ok(r.current)
  r.setEnabled(false)
  assert.equal(r.current, null); assert.equal(r.list()[0].ended, 'recording switched off')
  assert.equal(new ShowRecorder(join(dir, 'runs'), Date.now, pref).enabled, false)
})
