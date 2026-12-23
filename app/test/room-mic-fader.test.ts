import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { App } from '../src/app.js'
import { Room } from '../src/room/room.js'
import { DEFAULT_ROOM } from '../src/room/config.js'

test('room state gives each mic its fader position, -200 when the console has not said', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mf-'))
  mkdirSync(join(dir, 'shows'))
  const app = new App({ host: '', port: 80, dryRun: true, profilesDir: join(process.cwd(), 'profiles') })
  const room = new Room(app, { ...DEFAULT_ROOM }, join(process.cwd(), 'profiles'), join(dir, 'shows'), () => {})
  try {
    assert.ok(room.state().mics.length >= 1)
    assert.ok(room.state().mics.every((m) => m.mix === -200), 'nothing synced yet: off')
    app.mixer.state.set('i.0.mix', -12.5)
    app.mixer.state.set('i.1.mix', 3)
    const m = room.state().mics
    assert.equal(m.find((x) => x.ch === 'i.0')!.mix, -12.5)
    assert.equal(m.find((x) => x.ch === 'i.1')!.mix, 3)
    assert.equal(m.find((x) => x.ch === 'i.2')!.mix, -200)
  } finally { room.stop(); app.stop() }
})
