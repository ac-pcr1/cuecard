import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { join } from 'node:path'
import { App } from '../src/app.js'
import { MIXER_MAKES, createMixer, type Mixer, type MixerEvents, type ConnectionStatus, type Scalar, type Value } from '../src/mixer/mixer.js'

/** A stand-in for another make: its own state, no protocol. Proves the app only needs the Mixer interface. */
class FakeMixer extends EventEmitter<MixerEvents> implements Mixer {
  state = new Map<string, Scalar>(); status: ConnectionStatus = 'disconnected'; dryRun: boolean; lastMeterAt = 0; model = 'Fake 8'; snapshots: string[] = []
  writes: Array<[string, Value]> = []
  constructor(o: { dryRun?: boolean }) { super(); this.dryRun = o.dryRun ?? true }
  connect() { this.status = 'ready'; this.emit('status', 'ready') }
  close() { this.status = 'disconnected' }
  set(key: string, value: Value) { this.writes.push([key, value]); this.state.set(key, value); return { ok: true } }
  command() { return { ok: false, reason: 'this mixer has no commands' } }
  num(key: string, fallback = 0) { const v = this.state.get(key); return typeof v === 'number' ? v : fallback }
}

test('the app drives any make through the Mixer interface', async () => {
  let made: FakeMixer | undefined
  MIXER_MAKES.push({ id: 'fake', label: 'Fake', port: 1, create: (o) => (made = new FakeMixer(o)) })
  try {
    const app = new App({ host: 'x', port: 1, driver: 'fake', dryRun: false, profilesDir: join(process.cwd(), 'profiles') })
    assert.ok(made && app.mixer === made, 'the app uses the make that was asked for')
    app.mixer.connect()
    assert.equal(app.status().mixer.model, 'Fake 8')
    assert.equal(app.manualSet('i.0.mute', 1).ok, true)
    assert.deepEqual(made!.writes, [['i.0.mute', 1]])
    assert.equal(app.mixer.num('i.0.mute'), 1)
    assert.equal(app.mixer.command('SNAP_LIST').ok, false)
    app.stop()
  } finally { MIXER_MAKES.pop() }
})

test('an unknown make falls back to the DLZ driver and says so', () => {
  const logs: string[] = []
  const m = createMixer('nope', { host: '' }, (l) => logs.push(l))
  assert.equal(m.model, 'unknown'); assert.ok(logs.some((l) => l.includes('"nope"')))
  m.close()
})

test('the console view says which extras the make has (DLZ: all, DM3: none)', async () => {
  const { consoleState } = await import('../src/dlz/console.js')
  const { YamahaDm3 } = await import('../src/mixer/yamaha-dm3.js')
  const dm = new YamahaDm3({ host: '' }), dlz = createMixer('mackie-dlz', { host: '' })
  assert.deepEqual(consoleState(dm).features, [])
  assert.ok(consoleState(dlz).features.includes('pads') && consoleState(dlz).features.includes('aux'))
  dm.close(); dlz.close()
})
