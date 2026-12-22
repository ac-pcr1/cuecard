import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { App } from '../src/app.js'
import { startFakeDlz } from './fake-dlz.js'

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

test('each fader remembers whether the app or the desk moved it last', async () => {
  const sim = startFakeDlz(18094, { vuIntervalMs: 500, echo: false })
  const app = new App({ host: '127.0.0.1', port: 18094, dryRun: false, profilesDir: join(process.cwd(), 'profiles'), tickMs: 100 })
  try {
    app.start()
    for (let i = 0; i < 50 && app.mixer.status !== 'ready'; i++) await wait(100)
    assert.equal(app.lastSource('i.0.mix'), null, 'nobody has moved it yet')
    assert.equal(app.manualSet('i.0.mix', -20).ok, true)
    await wait(400)
    assert.equal(app.lastSource('i.0.mix'), 'software')
    // somebody moves the lever at the desk: the console announces a value we did not write
    ;(app.mixer as any).receive([{ 'i.0.mix': -7.5 }])
    assert.equal(app.lastSource('i.0.mix'), 'physical')
    // and the app takes it over again
    assert.equal(app.manualSet('i.0.mix', -30).ok, true)
    await wait(400)
    assert.equal(app.lastSource('i.0.mix'), 'software')
    assert.equal(app.lastSource('i.1.mix'), null)
  } finally { app.stop(); sim.close() }
})
