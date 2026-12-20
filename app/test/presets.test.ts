import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PresetBook } from '../src/camera/presets.js'

test('preset names and pictures persist; ours beat the camera\'s; bad input is refused', () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'pb-')), 'p')
  const a = new PresetBook(dir)
  assert.equal(a.setName(2, '  Host <close>  '), true)
  assert.equal(a.name(2), 'Host close')
  assert.equal(a.setName(0, 'x'), false)
  assert.equal(a.setName(256, 'x'), false)
  assert.equal(a.snapshot(2), null)
  assert.equal(a.saveSnapshot(2, 'nonsense'), false)
  assert.equal(a.saveSnapshot(2, null), false)
  assert.equal(a.saveSnapshot(2, 'data:image/jpeg;base64,' + Buffer.from('JPEGDATA').toString('base64')), true)
  const b = new PresetBook(dir)
  assert.equal(b.name(2), 'Host close')
  assert.equal(b.snapshot(2)?.data.toString(), 'JPEGDATA')
  assert.equal(b.snapshot(2)?.type, 'image/jpeg')
  assert.equal(b.saveSnapshot(3, 'data:image/svg+xml;base64,' + Buffer.from('<svg/>').toString('base64')), true)
  assert.equal(b.snapshot(3)?.type, 'image/svg+xml')
  assert.equal(b.saveSnapshot(4, 'data:text/html;base64,AAAA'), false, 'only pictures')
  b.setName(3, '')
  assert.ok(b.snapshotTime(2) > 0)
    const l = b.list(3, [{ number: 1, name: 'Wide' }, { number: 2, name: 'Cam name' }, { number: 3, name: 'Preset03' }])
  assert.deepEqual(l.map((x) => x.name), ['Wide', 'Host close', ''], 'our name wins; default camera names are hidden')
  b.setName(2, '')
  assert.equal(b.name(2), '')
})

test('clear forgets the name and picture', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pb-'))
  const b = new PresetBook(dir)
  b.setName(4, 'Wide'); b.saveSnapshot(4, 'data:image/jpeg;base64,SlBFR0RBVEE=')
  assert.ok(b.clear(4))
  assert.equal(b.name(4), ''); assert.equal(b.snapshot(4), null); assert.equal(b.snapshotTime(4), 0)
  assert.equal(new PresetBook(dir).name(4), '')
})

import { cleanStyle, DEFAULT_COUNTDOWN_STYLE } from '../src/room/countdown-style.js'
test('countdown style is cleaned: bad colours, sizes and logos fall back', () => {
  const s = cleanStyle({ bg: 'red', text: '#ABCDEF', titleScale: 9999, timerScale: 'x', align: 'right', logo: 'javascript:alert(1)', showName: false })
  assert.equal(s.bg, DEFAULT_COUNTDOWN_STYLE.bg)
  assert.equal(s.text, '#abcdef')
  assert.equal(s.titleScale, 200)
  assert.equal(s.timerScale, 100)
  assert.equal(s.align, 'center')
  assert.equal(s.logo, '')
  assert.equal(s.showName, false)
})

test('countdown palette: cleaned, capped, and kept on reset', () => {
  const s = cleanStyle({ palette: ['#ABCDEF', 'bad', '#abcdef', '#112233'] })
  assert.deepEqual(s.palette, ['#abcdef', '#112233'])
  assert.equal(cleanStyle({ palette: Array.from({ length: 30 }, (_, i) => '#' + String(i).padStart(2, '0') + '0000') }).palette.length, 16)
  assert.deepEqual(cleanStyle({}, s).palette, s.palette)
})
