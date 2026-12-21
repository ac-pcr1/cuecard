import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { createSocket } from 'node:dgram'
import { ProtocolReceiver, type Protocol } from '../src/wireless/template.js'
import { WIRELESS_MAKES, createWirelessDrivers } from '../src/wireless/wireless.js'
import { AUDIO_TECHNICA_IP, SENNHEISER_G4, SENNHEISER_SSC1 } from '../src/wireless/templates.js'

const until = async (f: () => boolean, ms = 3000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)) } }

/** A made-up protocol: "STAT <ch> <batt> <rf> <MUTE|LIVE> <name>" replies; "HELLO" subscribes; "MUTE <ch> <0|1>". */
const toy = (transport: 'tcp' | 'udp'): Protocol => ({
  transport, pollMs: 50,
  hello: () => ['HELLO'],
  parse: (l) => { const m = /^STAT (\d) (\d) (-?\d+) (MUTE|LIVE) (\S+)$/.exec(l); return m ? [{ ch: +m[1], battBars: +m[2], rfDbm: +m[3], muted: m[4] === 'MUTE', name: m[5] }] : [] },
  mute: (ch, on) => `MUTE ${ch} ${on ? 1 : 0}`,
})

test('tcp: connects, says hello, reads replies split across packets, sends mute', async () => {
  const got: string[] = []
  const srv = createServer((s) => { s.on('data', (d) => { got.push(...d.toString().split('\n').filter(Boolean)); if (d.toString().includes('HELLO')) { s.write('STAT 1 4 -60 LIVE Ho'); setTimeout(() => s.write('st\nSTAT 2 1 -80 MUTE Guest\nnoise\n'), 30) } }) })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()))
  const port = (srv.address() as any).port
  const rx = new ProtocolReceiver({ id: 'rx', host: '127.0.0.1', port, channels: 2 }, toy('tcp'), () => {})
  rx.connect()
  try {
    await until(() => rx.channels()[1].muted === true)
    assert.equal(rx.status, 'connected')
    assert.deepEqual([rx.channels()[0].name, rx.channels()[0].battBars, rx.channels()[0].rfDbm, rx.channels()[0].muted], ['Host', 4, -60, false])
    assert.equal(rx.channels()[1].battBars, 1)
    assert.deepEqual(rx.setMute(1, true), { ok: true })
    await until(() => got.includes('MUTE 1 1'))
    assert.equal(rx.setMute(3, true).ok, false)
  } finally { rx.close(); srv.close() }
})

test('udp: sends hello, becomes connected on the first reply, renews the subscription', async () => {
  const got: string[] = []
  const u = createSocket('udp4')
  u.on('message', (m, ri) => { const t = m.toString().trim(); got.push(t); if (t === 'HELLO') u.send('STAT 1 5 -55 LIVE Lav\n', ri.port, ri.address) })
  await new Promise<void>((r) => u.bind(0, '127.0.0.1', () => r()))
  const rx = new ProtocolReceiver({ id: 'rx', host: '127.0.0.1', port: u.address().port, channels: 1 }, toy('udp'), () => {})
  rx.connect()
  try {
    assert.equal(rx.status, 'connecting')
    await until(() => rx.status === 'connected')
    assert.equal(rx.channels()[0].name, 'Lav')
    await until(() => got.filter((x) => x === 'HELLO').length >= 2) // resent on the poll
  } finally { rx.close(); u.close() }
})

test('the Sennheiser and Audio-Technica templates are registered, send nothing and refuse to mute', async () => {
  for (const id of ['sennheiser-ssc1', 'sennheiser-g4', 'audio-technica-ip']) assert.ok(WIRELESS_MAKES.some((m) => m.id === id && /template/.test(m.label)), id)
  for (const p of [SENNHEISER_SSC1, SENNHEISER_G4, AUDIO_TECHNICA_IP]) { assert.deepEqual(p.hello(2), []); assert.equal(p.mute(1, true), null); assert.deepEqual(p.parse('anything'), []) }
  const got: Buffer[] = []
  const u = createSocket('udp4'); u.on('message', (m) => got.push(m))
  await new Promise<void>((r) => u.bind(0, '127.0.0.1', () => r()))
  const [d] = createWirelessDrivers({ driver: 'shure-cmd', dryRun: true, receivers: [{ id: 'g4', label: 'G4', host: '127.0.0.1', port: u.address().port, channels: 2, driver: 'sennheiser-g4' }] }, () => {})
  d.connect()
  try {
    await new Promise((r) => setTimeout(r, 300))
    assert.equal(got.length, 0, 'a template sends nothing')
    assert.equal(d.status, 'connecting')
    assert.match(d.setMute(1, true).reason ?? '', /template/)
  } finally { d.close(); u.close() }
})
