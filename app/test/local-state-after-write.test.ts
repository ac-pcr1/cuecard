import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { App } from '../src/app.js'
import { startFakeDlz } from './fake-dlz.js'

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const profilesDir = join(process.cwd(), 'profiles')

async function ready(app: App) {
  app.start()
  for (let i = 0; i < 50 && app.mixer.status !== 'ready'; i++) await wait(100)
  assert.equal(app.mixer.status, 'ready')
}

test('a live write updates our own state and announces the change, though the console does not echo it', async () => {
  const sim = startFakeDlz(18092, { vuIntervalMs: 500, echo: false })
  const app = new App({ host: '127.0.0.1', port: 18092, dryRun: false, profilesDir, tickMs: 100 })
  try {
    await ready(app)
    const changes: Array<[string, unknown]> = []
    app.mixer.on('change', (k, v) => changes.push([k, v]))
    assert.equal(app.mixer.num('i.0.mute'), 0)
    assert.equal(app.manualSet('i.0.mute', 1).ok, true)
    assert.equal(app.manualSet('p.0.mix', -150).ok, true) // the guard clamps to -96
    await wait(400)
    assert.equal(sim.state['i.0.mute'], 1, 'reached the console')
    assert.equal(app.mixer.num('i.0.mute'), 1, 'and our state')
    assert.equal(app.mixer.num('p.0.mix'), -96, 'with the clamped value, not the requested one')
    assert.ok(changes.some(([k, v]) => k === 'i.0.mute' && v === 1), 'change announced')
    // a refused write is neither sent nor recorded
    assert.equal(app.manualSet('i.0.nonsense', 1).ok, false)
    assert.equal(app.mixer.state.has('i.0.nonsense'), false)
  } finally { app.stop(); sim.close() }
})

test('a dry-run write leaves our state alone', async () => {
  const sim = startFakeDlz(18093, { vuIntervalMs: 500, echo: false })
  const app = new App({ host: '127.0.0.1', port: 18093, dryRun: true, profilesDir, tickMs: 100 })
  try {
    await ready(app)
    app.manualSet('i.0.mute', 1)
    await wait(400)
    assert.equal(app.mixer.num('i.0.mute'), 0)
    assert.deepEqual(sim.writes, [])
  } finally { app.stop(); sim.close() }
})
