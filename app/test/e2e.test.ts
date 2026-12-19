import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { startFakeDlz } from './fake-dlz.js'
import { App } from '../src/app.js'

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const profilesDir = join(process.cwd(), 'profiles')

test('end to end against the fake mixer: sync, profile, ducking, dry-run safety', async () => {
  const sim = startFakeDlz(0, { vuIntervalMs: 50 })
  const port = await sim.ready
  const live = new App({ host: '127.0.0.1', port, dryRun: false, profilesDir, tickMs: 100 })
  const dry = new App({ host: '127.0.0.1', port, dryRun: true, profilesDir, tickMs: 100 })
  try {
    live.start()
    dry.start()
    for (let i = 0; i < 50 && (live.dlz.status !== 'ready' || dry.dlz.status !== 'ready'); i++) await wait(100)
    assert.equal(live.dlz.model, 'DLZ Creator')
    assert.ok(live.dlz.state.size > 20)

    // dry run never reaches the mixer
    const before = sim.writes.length
    await dry.loadProfile('default')
    dry.setAuto(true)
    await wait(600)
    assert.equal(sim.writes.length, before, 'dry-run app sent nothing')
    dry.setAuto(false)

    await live.loadProfile('default')
    await wait(300)
    assert.equal(sim.state['amix'], 1, 'DSP AutoMix turned on')
    assert.equal(sim.state['i.0.amix'], 1)
    live.setAuto(true)
    await wait(2500) // mic 1 talks in the first 4 s
    assert.ok(Number(sim.state['p.0.mix']) <= -20, `bed ducked, got ${sim.state['p.0.mix']}`)
    assert.ok(live.status().metersArriving)
  } finally {
    live.stop()
    dry.stop()
    sim.close()
  }
})
