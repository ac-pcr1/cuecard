import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MicCheck } from '../src/engine/miccheck.js'
import { decodeVu } from '../src/dlz/meters.js'

const mics = [{ ch: 'i.0', label: 'Host' }, { ch: 'i.1', label: 'Guest 1' }]
const b64 = (db: number[]) => Buffer.from(db.map((d) => Math.round(254 * (1 + d / 80)))).toString('base64')
// a console VU frame as captured: strips named in/pl/smp/m, one byte per mic channel
const frame = (i: number[]) => ({ cmd: 'VU', id: 1, args: {}, data: { 'in.pre': b64(i), 'in.gain': b64(i), 'in.post': b64([-80, -80, -80, -80]) } })
const read = (k: string) => (k.endsWith('.gain') ? 30 : 0)

function run(mc: MicCheck, levels: number[]) {
  for (let n = 0; n < 20; n++) {
    const f = decodeVu(frame(levels), 1000 + n * 100)!
    for (const [ch, lv] of Object.entries(f.levels)) mc.feed(ch, lv.gain ?? lv.pre!, f.at, read)
  }
}

test('mic check reads the pre-fader tap (post-fader silent) and shows live levels', () => {
  const mc = new MicCheck(); mc.start(mics); mc.listen(1000)
  run(mc, [-30, -80, -80, -80])
  assert.ok(Math.abs((mc.state(2000).results[0].live ?? -99) + 30) < 1, 'live level shown')
  mc.tick(8000, read)
  assert.equal(mc.results[0].verdict, 'ok')
})

test('a voice on the wrong strip is reported as such', () => {
  const mc = new MicCheck(); mc.start(mics); mc.listen(1000)
  run(mc, [-77, -31, -80, -80])
  mc.tick(8000, read)
  assert.equal(mc.results[0].verdict, 'dead')
  assert.equal(mc.results[0].heardOn, 'i.1')
  assert.match(mc.results[0].note, /Guest 1/)
})
