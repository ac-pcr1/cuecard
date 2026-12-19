import { test } from 'node:test'
import assert from 'node:assert/strict'
import { startFakeShure } from './fake-shure.js'
import { parseFrames, buildGet, buildSet, ShureReceiver } from '../src/wireless/shure.js'

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(f: () => boolean, ms = 3000) { for (let t = 0; t < ms && !f(); t += 25) await wait(25) }

test('parseFrames: several frames, braces, split frames, junk', () => {
  const a = parseFrames('< REP 1 BATT_BARS 004 >< REP 2 CHAN_NAME {Lapel Dana} >')
  assert.equal(a.frames.length, 2)
  assert.deepEqual(a.frames[1], { type: 'REP', ch: 2, key: 'CHAN_NAME', args: ['Lapel Dana'] })
  const b = parseFrames('< REP 1 BATT_')
  assert.equal(b.frames.length, 0)
  const c = parseFrames(b.rest + 'BARS 003 >')
  assert.deepEqual(c.frames[0], { type: 'REP', ch: 1, key: 'BATT_BARS', args: ['003'] })
  const d = parseFrames('zzz < REP 1 X 1 > ??? < SAMPLE 1 ALL AX 100 090 >')
  assert.deepEqual(d.frames.map((f) => f.type), ['REP', 'SAMPLE'])
  assert.equal(parseFrames('< FOO 1 BAR >').frames.length, 0, 'unknown frame types are ignored')
})

test('buildGet / buildSet', () => {
  assert.equal(buildGet(1, 'CHAN_NAME'), '< GET 1 CHAN_NAME >')
  assert.equal(buildSet(2, 'AUDIO_MUTE', 'ON'), '< SET 2 AUDIO_MUTE ON >')
})

test('ShureReceiver against the fake: connect, read, meters, mute, junk, drop', async () => {
  const fake = await startFakeShure()
  let clock = 1000
  const rx = new ShureReceiver({ id: 'rx1', host: '127.0.0.1', port: fake.port, channels: 2 }, () => {}, () => clock)
  try {
  assert.equal(rx.setMute(1, true).ok, false, 'refused before connect')
  rx.connect()
  await until(() => rx.status === 'connected')
  assert.equal(rx.status, 'connected')
  await until(() => rx.channels()[1].name === 'Ch 2')
  assert.ok(fake.received.includes('< GET 1 BATT_BARS >'))
  assert.ok(fake.received.includes('< GET 2 CHAN_NAME >'))
  assert.equal(rx.channels()[0].battBars, 4)
  assert.equal(rx.channels()[1].battBars, null, '255 means unknown')
  assert.equal(rx.channelCount, 2)

  fake.sample(1, 'AX', 100, 90)
  await until(() => rx.channels()[0].audioDb !== null)
  const ch = rx.channels()[0]
  assert.equal(ch.rfDbm, -28)
  assert.equal(ch.audioDb, -30)
  assert.equal(ch.antenna, 'A')
  clock += 4000
  assert.equal(rx.channels()[0].audioDb, null, 'stale audio reads as no signal')

  fake.raw('garbage <')
  fake.raw(' REP 2 BATT_BARS xyz >') // non-numeric value ignored
  fake.raw('< REP 2 BATT_BARS 002 >')
  await until(() => rx.channels()[1].battBars === 2)
  assert.equal(rx.channels()[1].battBars, 2)

  assert.equal(rx.setMute(0, true).ok, false)
  assert.equal(rx.setMute(3, true).ok, false)
  assert.equal(rx.setMute(1, true).ok, true)
  await until(() => rx.channels()[0].muted === true)
  assert.ok(fake.received.includes('< SET 1 AUDIO_MUTE ON >'))
  assert.equal(rx.channels()[0].muted, true)

  fake.close()
  await until(() => rx.status !== 'connected')
  assert.notEqual(rx.status, 'connected')
  } finally { rx.close(); fake.close() }
})
