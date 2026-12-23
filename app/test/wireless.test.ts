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
  // ULXD4D pads names with spaces and answers unknown keys with `< REP ERR >`
  const real = parseFrames('< REP ERR >< REP 1 CHAN_NAME {Shure   } >')
  assert.equal(real.frames.length, 1)
  assert.deepEqual(real.frames[0].args, ['Shure   '])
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
  await until(() => rx.channels()[0].freqMhz !== null)
  assert.equal(rx.channels()[0].freqMhz, '597.500')
  assert.equal(rx.channels()[1].freqMhz, '541.600')
  await until(() => rx.channels()[0].group !== null)
  assert.equal(rx.channels()[0].group, '01,65')
  assert.equal(rx.channels()[0].gainDb, -12, 'raw 006 is -12 dB')
  assert.equal(rx.channels()[0].txType, 'ULXD1')
  assert.equal(rx.channels()[1].txType, null, 'UNKN means no transmitter')
  assert.equal(rx.channels()[0].runMins, 370)
  await until(() => rx.channels()[1].runMins === null && rx.channels()[0].runMins === 370)
  assert.equal(rx.channels()[1].runMins, null, '65535 means unknown')
  fake.sample(2, 'XX', 40, 10)
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(rx.channels()[1].audioDb, null, 'no transmitter: audio is not shown')

  fake.sample(1, 'AX', 100, 30)
  await until(() => rx.channels()[0].audioDb !== null)
  const ch = rx.channels()[0]
  assert.equal(ch.rfDbm, -28)
  assert.equal(ch.audioDb, -20, 'ULX-D audio 0-50: value - 50')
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

// ---- Task 2
import { EventEmitter } from 'node:events'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WirelessControl, createWirelessDrivers, type WirelessDriver, type WirelessChannel, type WirelessStatus } from '../src/wireless/wireless.js'
import { loadRoom } from '../src/room/config.js'

function stubRx(id: string, status: WirelessStatus = 'connected', batt: (number | null)[] = [4, 4]) {
  const calls: string[] = []
  const d = Object.assign(new EventEmitter(), {
    id, status, channelCount: batt.length,
    channels: (): WirelessChannel[] => batt.map((b, i) => ({ rx: id, ch: i + 1, name: `C${i + 1}`, muted: false, battBars: b, rfDbm: -40, audioDb: -30, antenna: 'A' })),
    connect() { calls.push('connect') }, close() { calls.push('close') },
    setMute: (ch: number, on: boolean) => (calls.push(`mute ${ch} ${on}`), { ok: true }),
    setGain: (ch: number, db: number) => (calls.push(`gain ${ch} ${db}`), { ok: true }),
  }) as unknown as WirelessDriver
  return { d, calls }
}
const wc = (drivers: WirelessDriver[], dryRun = false) => new WirelessControl(drivers, { dryRun, log: () => {} })

test('mute: unknown receiver and bad channels refused; dry run sends nothing; live sends', () => {
  const a = stubRx('rx1')
  const c = wc([a.d])
  assert.equal(c.mute('rx9', 1, true).ok, false)
  assert.equal(c.mute('rx1', 1.5, true).ok, false)
  assert.equal(c.mute('rx1', 'x' as any, true).ok, false)
  assert.equal(c.mute('rx1', 0, true).ok, false)
  assert.equal(c.mute('rx1', 3, true).ok, false)
  assert.deepEqual(a.calls, [])
  assert.deepEqual(wc([a.d], true).mute('rx1', 1, true), { ok: true, dryRun: true })
  assert.deepEqual(a.calls, [])
  assert.equal(c.mute('rx1', 2, true).ok, true)
  assert.deepEqual(a.calls, ['mute 2 true'])
})

test('state().worst: none / ok / warn / bad', () => {
  assert.equal(wc([]).state().worst, 'none')
  assert.equal(wc([stubRx('a').d]).state().worst, 'ok')
  assert.equal(wc([stubRx('a', 'connected', [4, 2]).d]).state().worst, 'warn')
  assert.equal(wc([stubRx('a', 'connected', [4, 1]).d]).state().worst, 'bad')
  assert.equal(wc([stubRx('a', 'down').d]).state().worst, 'bad')
  assert.equal(wc([stubRx('a', 'connected', [null, 4]).d]).state().worst, 'ok', 'unknown battery is not alarming')
  const s = wc([stubRx('a').d]).state()
  assert.equal(s.receivers[0].id, 'a')
  assert.equal(s.receivers[0].channels.length, 2)
})

test('wireless config defaults, env, bad ids dropped, unknown driver gives no drivers', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wl-'))
  const p = join(dir, 'room.json')
  writeFileSync(p, '{}')
  const d = loadRoom(p)
  assert.deepEqual(d.wireless.receivers, [])
  assert.equal(d.wireless.dryRun, true)
  assert.equal(d.wireless.driver, 'shure-cmd')
  process.env.WIRELESS_DRY_RUN = '0'
  try { assert.equal(loadRoom(p).wireless.dryRun, false) } finally { delete process.env.WIRELESS_DRY_RUN }
  writeFileSync(p, JSON.stringify({ wireless: { receivers: [{ id: 'rx1', label: 'Rack', host: '10.0.0.2' }, { id: 'a b', label: 'Bad', host: '10.0.0.3' }] } }))
  const c = loadRoom(p)
  assert.deepEqual(c.wireless.receivers.map((r) => r.id), ['rx1'])
  assert.equal(c.wireless.receivers[0].port, 2202)
  assert.equal(c.wireless.receivers[0].channels, 2)
  assert.equal(createWirelessDrivers(c.wireless, () => {}).length, 1)
  assert.deepEqual(createWirelessDrivers({ ...c.wireless, receivers: c.wireless.receivers.map((r) => ({ ...r, driver: 'nope' })) }, () => {}), [])
  assert.equal(createWirelessDrivers({ ...c.wireless, receivers: [{ ...c.wireless.receivers[0], host: '' }] }, () => {}).length, 0)
})

// ---- Task 3: room wiring and API
import { mkdirSync, readFileSync } from 'node:fs'
import { App } from '../src/app.js'
import { Room } from '../src/room/room.js'
import { Access } from '../src/server/access.js'
import { DEFAULT_ROOM } from '../src/room/config.js'
import { startHttp } from '../src/server/http.js'

function bootW(port: number, opts: { control?: boolean; dryRun?: boolean; receivers?: boolean } = {}) {
  const { control = true, dryRun = true, receivers = true } = opts
  const dir = mkdtempSync(join(tmpdir(), 'wlhttp-'))
  mkdirSync(join(dir, 'shows'))
  const roomPath = join(dir, 'room.json')
  const rxCfg = [{ id: 'rx1', label: 'Rack A', host: '10.0.0.2', port: 2202, channels: 2, driver: 'shure-cmd' }, { id: 'rx2', label: 'Rack B', host: '', port: 2202, channels: 2, driver: 'shure-cmd' }]
  writeFileSync(roomPath, JSON.stringify({ wireless: { receivers: rxCfg } }))
  const app = new App({ host: '', port: 80, dryRun: true, profilesDir: join(process.cwd(), 'profiles') })
  const cfg = { ...DEFAULT_ROOM, wireless: { ...DEFAULT_ROOM.wireless, dryRun, receivers: receivers ? rxCfg : [] } }
  const room = new Room(app, cfg, join(process.cwd(), 'profiles'), join(dir, 'shows'), () => {})
  const s = stubRx('rx1')
  if (receivers) (room as any).wireless = new WirelessControl([s.d], { dryRun, log: () => {} })
  const access = new Access(DEFAULT_ROOM.control)
  if (!control) access.canControl = () => false
  const server = startHttp(app, room, access, port, '127.0.0.1', join(process.cwd(), 'public'), roomPath)
  return { roomPath, calls: s.calls, close: () => { server.close(); server.closeAllConnections?.(); room.stop(); app.stop() } }
}
const wget = (port: number, path: string) => fetch(`http://127.0.0.1:${port}${path}`).then((r) => r.json() as Promise<any>)
const wpost = (port: number, path: string, body: unknown = {}) =>
  fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, json: await r.json() as any }))

test('GET /api/wireless: empty with no receivers; channels with one', async () => {
  const none = bootW(18131, { receivers: false })
  try {
    const j = await wget(18131, '/api/wireless')
    assert.deepEqual(j.receivers, [])
    assert.equal(j.worst, 'none')
    const dev = (await wget(18131, '/api/devices')).devices.filter((d: any) => d.kind === 'wireless')
    assert.deepEqual(dev.map((d: any) => d.id), ['wireless'])
    assert.equal(dev[0].status, 'not-configured')
  } finally { none.close() }
  const one = bootW(18132)
  try {
    const j = await wget(18132, '/api/wireless')
    assert.equal(j.receivers[0].channels.length, 2)
    assert.equal(j.dryRun, true)
    assert.equal(j.control, true)
    const ids = (await wget(18132, '/api/devices')).devices.filter((d: any) => d.kind === 'wireless').map((d: any) => d.id)
    assert.deepEqual(ids, ['wireless-rx1', 'wireless-rx2'])
  } finally { one.close() }
})

test('mute API: dry run, live, bad input, watch-only', async () => {
  const d = bootW(18133)
  try {
    assert.deepEqual((await wpost(18133, '/api/wireless/rx1/1/mute/on')).json, { ok: true, dryRun: true })
    assert.equal((await wpost(18133, '/api/wireless/rx9/1/mute/on')).json.ok, false)
    assert.equal((await wpost(18133, '/api/wireless/rx1/3/mute/on')).json.ok, false)
    assert.deepEqual(d.calls, [])
  } finally { d.close() }
  const l = bootW(18134, { dryRun: false })
  try {
    await wpost(18134, '/api/wireless/rx1/2/mute/off')
    assert.deepEqual(l.calls, ['mute 2 false'])
  } finally { l.close() }
  const w = bootW(18135, { control: false, dryRun: false })
  try {
    assert.equal((await wpost(18135, '/api/wireless/rx1/1/mute/on')).status, 403)
    assert.deepEqual(w.calls, [])
  } finally { w.close() }
})

test('devices/save wirelessHosts updates the matching receiver and keeps its other fields', async () => {
  const s = bootW(18136)
  try {
    assert.equal((await wpost(18136, '/api/devices/save', { wirelessHosts: { rx2: '10.0.0.9' } })).json.ok, true)
    const rx = JSON.parse(readFileSync(s.roomPath, 'utf8')).wireless.receivers
    assert.equal(rx[1].host, '10.0.0.9')
    assert.equal(rx[1].label, 'Rack B')
    assert.equal(rx[0].host, '10.0.0.2')
    assert.equal((await wpost(18136, '/api/devices/save', { wirelessHosts: { nope: '10.0.0.9' } })).json.ok, false)
    assert.equal((await wpost(18136, '/api/devices/save', { wirelessHosts: { rx1: 'a b' } })).json.ok, false)
  } finally { s.close() }
})

test('gain: capped at -18..+20, dry run sends nothing, live sends, make without gain refused', () => {
  const a = stubRx('rx1')
  const live = wc([a.d])
  assert.equal(live.gain('rx9', 1, 0).ok, false)
  assert.equal(live.gain('rx1', 3, 0).ok, false)
  assert.equal(live.gain('rx1', 1, 21).ok, false, 'above the +20 cap')
  assert.equal(live.gain('rx1', 1, -19).ok, false)
  assert.equal(live.gain('rx1', 1, 2.5).ok, false)
  assert.deepEqual(a.calls, [])
  assert.equal(live.gain('rx1', 2, 20).ok, true)
  assert.deepEqual(a.calls, ['gain 2 20'])
  const b = stubRx('rx2')
  assert.deepEqual(wc([b.d], true).gain('rx2', 1, 5), { ok: true, dryRun: true })
  assert.deepEqual(b.calls, [])
  const nogain = stubRx('rx3'); delete (nogain.d as any).setGain
  assert.equal(wc([nogain.d]).gain('rx3', 1, 5).ok, false)
})

test('gain API: live and watch-only', async () => {
  const l = bootW(18137, { dryRun: false })
  try {
    assert.equal((await wpost(18137, '/api/wireless/rx1/1/gain/6')).json.ok, true)
    assert.equal((await wpost(18137, '/api/wireless/rx1/1/gain/-5')).json.ok, true)
    assert.equal((await wpost(18137, '/api/wireless/rx1/1/gain/30')).json.ok, false)
    assert.deepEqual(l.calls, ['gain 1 6', 'gain 1 -5'])
  } finally { l.close() }
  const w = bootW(18138, { control: false, dryRun: false })
  try { assert.equal((await wpost(18138, '/api/wireless/rx1/1/gain/6')).status, 403) } finally { w.close() }
})

test('ShureReceiver setGain sends 0-60 (dB + 18) and refuses bad values', async () => {
  const fake = await startFakeShure()
  const rx = new ShureReceiver({ id: 'rx1', host: '127.0.0.1', port: fake.port, channels: 2 }, () => {})
  try {
    assert.equal(rx.setGain(1, 0).ok, false, 'not connected')
    rx.connect()
    await until(() => rx.status === 'connected')
    assert.equal(rx.setGain(3, 0).ok, false)
    assert.equal(rx.setGain(1, 43).ok, false)
    assert.equal(rx.setGain(1, 4).ok, true)
    await until(() => rx.channels()[0].gainDb === 4)
    assert.ok(fake.received.includes('< SET 1 AUDIO_GAIN 022 >'))
    assert.equal(rx.setGain(2, -18).ok, true)
    await until(() => fake.received.includes('< SET 2 AUDIO_GAIN 000 >'))
  } finally { rx.close(); fake.close() }
})
