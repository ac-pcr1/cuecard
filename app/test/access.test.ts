import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Access } from '../src/server/access.js'

const req = (addr: string, cookie = '') => ({ socket: { remoteAddress: addr }, headers: { cookie } }) as any

test('this machine controls; other devices watch only by default', () => {
  const a = new Access({ remote: false, pin: '', allowFrom: [] })
  assert.equal(a.canControl(req('127.0.0.1')), true)
  assert.equal(a.canControl(req('::1')), true)
  assert.equal(a.canControl(req('::ffff:192.168.1.40')), false)
  assert.equal(a.unlock(req('192.168.1.40'), '1234').ok, false)
})

test('allowFrom (e.g. the Companion box) controls without a PIN', () => {
  const a = new Access({ remote: false, pin: '', allowFrom: ['192.168.1.20'] })
  assert.equal(a.canControl(req('::ffff:192.168.1.20')), true)
})

test('PIN unlock gives that device control; wrong PINs lock out', () => {
  const a = new Access({ remote: true, pin: '2468', allowFrom: [] })
  const phone = '192.168.1.41'
  for (let i = 0; i < 5; i++) assert.equal(a.unlock(req(phone), '0000').ok, false)
  const locked = a.unlock(req(phone), '2468')
  assert.equal(locked.ok, false)
  const tablet = a.unlock(req('192.168.1.42'), '2468')
  assert.ok(tablet.ok)
  if (tablet.ok) assert.equal(a.canControl(req('192.168.1.42', `dlz_ctl=${tablet.token}`)), true)
  assert.equal(a.canControl(req('192.168.1.42', 'dlz_ctl=' + 'f'.repeat(32))), false)
})

test('viaPin is true only for a device that unlocked with the PIN, and Lock takes control away', () => {
  const a = new Access({ remote: true, pin: '2468', allowFrom: ['192.168.1.20'] })
  const t = a.unlock(req('192.168.1.42'), '2468')
  assert.ok(t.ok)
  if (!t.ok) return
  const cookie = `dlz_ctl=${t.token}`
  assert.equal(a.viaPin(req('192.168.1.42', cookie)), true)
  assert.equal(a.viaPin(req('127.0.0.1', cookie)), false, 'this machine always controls, nothing to lock')
  assert.equal(a.viaPin(req('192.168.1.20', cookie)), false, 'allowFrom devices always control')
  assert.equal(a.viaPin(req('192.168.1.42')), false)
  a.lock(req('192.168.1.42', cookie))
  assert.equal(a.canControl(req('192.168.1.42', cookie)), false)
  assert.equal(a.viaPin(req('192.168.1.42', cookie)), false)
})

test('open control (demo): everyone may control, via is open, and no PIN is offered', () => {
  const a = new Access({ remote: false, pin: '', allowFrom: [], open: true })
  const req = { socket: { remoteAddress: '203.0.113.9' }, headers: {} } as any
  assert.equal(a.canControl(req), true)
  assert.equal(a.via(req), 'open')
  assert.equal(a.pinAvailable(), false)
})
