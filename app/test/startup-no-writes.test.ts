import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { App, startupProfile } from '../src/app.js'
import { startFakeDlz } from './fake-dlz.js'

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

test('no profile is written at start unless DLZ_PROFILE names one', () => {
  assert.equal(startupProfile({}), null)
  assert.equal(startupProfile({ DLZ_PROFILE: '' }), null)
  assert.equal(startupProfile({ DLZ_PROFILE: '  ' }), null)
  assert.equal(startupProfile({ DLZ_PROFILE: 'panel' }), 'panel')
})

test('a live (not dry-run) app writes nothing to the console on connect or on reconnect after a reboot', async () => {
  let sim = startFakeDlz(18091, { vuIntervalMs: 200 })
  const app = new App({ host: '127.0.0.1', port: 18091, dryRun: false, profilesDir: join(process.cwd(), 'profiles'), tickMs: 100 })
  try {
    app.start()
    for (let i = 0; i < 50 && app.mixer.status !== 'ready'; i++) await wait(100)
    assert.equal(app.mixer.status, 'ready')
    await wait(500)
    assert.deepEqual(sim.writes, [], 'nothing written on connect')

    // the console reboots (firmware update): it goes away and comes back
    sim.close()
    for (let i = 0; i < 50 && app.mixer.status === 'ready'; i++) await wait(100)
    sim = startFakeDlz(18091, { vuIntervalMs: 200 })
    for (let i = 0; i < 150 && app.mixer.status !== 'ready'; i++) await wait(100)
    assert.equal(app.mixer.status, 'ready', 'reconnected')
    await wait(800)
    assert.deepEqual(sim.writes, [], 'nothing written after the reconnect')
  } finally { app.stop(); sim.close() }
})
