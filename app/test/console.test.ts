import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkWrite, checkCommand, ALLOWED_COMMANDS, KEY_RULES, COMMAND_RULES } from '../src/dlz/guard.js'
import { DlzConnection, parseSnapList } from '../src/dlz/connection.js'
import { consoleState, deviceStatus, deviceLine } from '../src/dlz/console.js'

test('advanced keys: allowed and clamped', () => {
  assert.deepEqual(checkWrite('i.0.solo', 5), { ok: true, value: 1 })
  assert.deepEqual(checkWrite('p.1.pan', 1.4), { ok: true, value: 1 })
  assert.deepEqual(checkWrite('i.2.aux.3.value', 30), { ok: true, value: 6 })
  assert.equal(checkWrite('s.aux.0.mute', 1).ok, false, 'no aux mute key on this console')
  assert.deepEqual(checkWrite('s.aux.0.value', -200), { ok: true, value: -200 }, 'a send is muted by writing -200')
  assert.deepEqual(checkWrite('i.1.fx.1.value', -200), { ok: true, value: -200 })
  assert.deepEqual(checkWrite('i.1.fx.1.value', -150), { ok: true, value: -96 })
  assert.deepEqual(checkWrite('f.1.bypass', 1), { ok: true, value: 1 })
  assert.deepEqual(checkWrite('bank', 9), { ok: true, value: 7 })
  for (const k of ['fx.rev.enabled', 'fx.del.enabled', 'fx.phone.enabled', 'fx.voice.enabled', 'fx.voice.mode', 'censorBleep', 'autoDucking', 'ctrl.fade.enable', 'settings.rec.autoDucking'])
    assert.equal(checkWrite(k, 1).ok, false, `${k}: not a writable key on this console`)
  assert.equal(checkWrite('i.0.ds.bypass', 0).ok, true)
  assert.equal(checkWrite('p.0.ds.bypass', 0).ok, false, 'de-esser is mic only')
  assert.equal(checkWrite('m.solo', 1).ok, false, 'master solo refused')
  assert.equal(checkWrite('s.fx.0.value', 0).ok, false, 'samples bus has no FX send')
  for (const k of ['lock', 'settings.bt.enabled', 'B.0.1.name', 'B.0.1.type', 'B.0.1.state', 'player.state', 'recState', 'snapshot', 'f.0.fxtype'])
    assert.equal(checkWrite(k, 1).ok, false, k)
})

test('advanced commands: allowed with checked args, dangerous ones refused', () => {
  assert.deepEqual(checkCommand('PADPRSD', { idx: 2, val: 1 }), { ok: true, args: { idx: 2, val: 1 }, read: false })
  assert.equal(checkCommand('PADPRSD', { idx: 6, val: 1 }).ok, false)
  assert.equal(checkCommand('PADPRSD', { idx: 1, val: 2 }).ok, false)
  assert.equal(checkCommand('PADPRSD', { idx: '1', val: 1 }).ok, false)
  assert.deepEqual(checkCommand('SNAP_LOAD', { name: 'Lunch', extra: 'x' }), { ok: true, args: { name: 'Lunch' }, read: false })
  assert.equal(checkCommand('SNAP_LOAD', {}).ok, false)
  for (const c of ['MEDIA_PLAY', 'MEDIA_STOP', 'REC_START', 'REC_STOP', 'STOP_ACTIVE_PADS']) assert.equal(checkCommand(c).ok, true, c)
  for (const c of ['FORMAT_SD', 'FORMAT_USB', 'FACTORY_RESET', 'FIRMWARE_UPDATE', 'SNAP_DELETE', 'BT_PAIR', 'SAMPLE_LOAD', 'PAD_CLEAR', 'MEDIA_SWITCH_TRACK', 'toString', '__proto__']) {
    assert.equal(checkCommand(c).ok, false, c)
    assert.equal(ALLOWED_COMMANDS.has(c), false, c)
  }
})

test('every rule says where it came from', () => {
  for (const r of KEY_RULES) assert.ok(['module', 'notes', 'guess', 'web-ui'].includes(r.source), String(r.re))
  for (const [c, r] of Object.entries(COMMAND_RULES)) assert.ok(['module', 'notes', 'guess', 'web-ui'].includes(r.source), c)
})

test('strip DSP: bands and dynamics are allowed on mics, players, samples and Main with safe ranges; nothing else', () => {
  assert.deepEqual(checkWrite('i.0.eq.b2.gain', 40), { ok: true, value: 18 })
  assert.deepEqual(checkWrite('i.1.eq.b1.freq', 5), { ok: true, value: 20 })
  assert.deepEqual(checkWrite('i.1.eq.hp.freq', 9000), { ok: true, value: 400 })
  assert.deepEqual(checkWrite('i.2.comp.attack', 0), { ok: true, value: 0.1 })
  assert.deepEqual(checkWrite('i.3.gate.depth', 5), { ok: true, value: 0 })
  assert.deepEqual(checkWrite('i.0.ds.range', -60), { ok: true, value: -24 })
  assert.deepEqual(checkWrite('i.0.gate.knee', 3), { ok: true, value: 1 })
  assert.deepEqual(checkWrite('i.0.eq.b3.bypass', 5), { ok: true, value: 1 })
  assert.deepEqual(checkWrite('p.1.eq.b1.gain', 40), { ok: true, value: 18 })
  assert.deepEqual(checkWrite('m.comp.attack', 0), { ok: true, value: 0.1 })
  assert.deepEqual(checkWrite('s.gate.thresh', -90), { ok: true, value: -60 })
  assert.deepEqual(checkWrite('m.eq.bypass', 1), { ok: true, value: 1 })
  for (const k of ['p.0.ds.range', 'm.ds.range', 'a.0.eq.b1.gain', 'f.0.comp.attack', 'i.4.eq.b1.gain', 'i.0.eq.b4.gain', 'i.0.eq.b1.type', 'i.0.eq.b1.slope', 'i.0.eq.prname', 'i.0.comp.prmod', 'i.0.comp.hold'])
    assert.equal(checkWrite(k, 1).ok, false, k)
})

test('console state: mic, player and Main strips carry their DSP values; the de-esser is mics only', () => {
  const d = new DlzConnection({ host: '127.0.0.1' })
  d.receive({ cmd: 'INIT', id: 1, data: { 'i.0.mix': 0, 'i.0.eq.b1.gain': 4.875, 'i.0.eq.b1.type': 'bell', 'i.0.comp.thresh': -29.75, 'i.0.ds.range': -11.4, 'i.0.gain': 40, 'p.0.mix': 0, 'p.0.eq.b1.gain': 3, 'p.0.ds.freq': 800, 'a.0.mix': 0, 'm.mix': 0, 'm.comp.thresh': -30 } })
  const c = consoleState(d)
  assert.deepEqual(c.strips.find((s) => s.id === 'i.0')!.dsp, { 'eq.b1.gain': 4.875, 'eq.b1.type': 'bell', 'comp.thresh': -29.75, 'ds.range': -11.4 })
  assert.deepEqual(c.strips.find((s) => s.id === 'p.0')!.dsp, { 'eq.b1.gain': 3 })
  assert.deepEqual(c.strips.find((s) => s.id === 'm')!.dsp, { 'comp.thresh': -30 })
  assert.equal(c.strips.find((s) => s.id === 'a.0')!.dsp, null)
})

test('device status: firmware, IP, USB and SD read from the console, read-only', () => {
  const d = new DlzConnection({ host: '127.0.0.1' })
  d.receive({
    cmd: 'INIT', id: 1,
    data: {
      version: '01.04.2023 (build 1240)', ip: '172.24.51.114', usb: 0, usbCapacity: '-', usbAvailable: '-', usbTimeLeft: 0,
      sd: 1, sdCapacity: '29.7 GB', sdAvailable: '14.9 GB', sdTimeLeft: 540, hw_rec: 0, streaming: 0, lock: '',
    },
  })
  assert.deepEqual(deviceStatus(d), {
    version: '01.04.2023 (build 1240)', ip: '172.24.51.114',
    usb: { present: false, capacity: null, available: null, minutesLeft: null },
    sd: { present: true, capacity: '29.7 GB', available: '14.9 GB', minutesLeft: 540 },
    recording: false, streaming: false, locked: false,
  })
  assert.equal(deviceLine(d), 'Firmware 01.04.2023 (build 1240) · USB none · SD 14.9 GB free')
  const empty = new DlzConnection({ host: '127.0.0.1' })
  empty.receive({ cmd: 'INIT', id: 1, data: { 'i.0.mix': 0 } })
  assert.deepEqual(deviceStatus(empty), { version: null, ip: null, usb: null, sd: null, recording: null, streaming: null, locked: null })
  assert.equal(deviceLine(empty), 'Firmware not reported')
  for (const k of ['version', 'ip', 'usb', 'sd', 'sdAvailable', 'hw_rec', 'streaming', 'lock']) assert.equal(checkWrite(k, 1).ok, false, `${k} is read-only`)
})

test('commands: dry run logs and sends nothing; refused before sync', () => {
  const d = new DlzConnection({ host: '127.0.0.1', dryRun: true })
  assert.equal(d.command('MEDIA_PLAY').ok, false, 'not synced')
  d.receive({ cmd: 'INIT', id: 1, data: { 'i.3.gain': 40 } })
  const seen: unknown[] = []
  d.on('command', (...a) => seen.push(a))
  assert.deepEqual(d.command('MEDIA_PLAY'), { ok: true, dryRun: true })
  assert.equal(d.command('FACTORY_RESET').ok, false)
  assert.deepEqual(d.command('SNAP_LIST'), { ok: true }, 'a read goes out even in dry run')
  assert.deepEqual(seen, [['MEDIA_PLAY', undefined, true], ['SNAP_LIST', undefined, false]])
})

test('snapshot list reply: several shapes accepted, junk ignored', () => {
  assert.deepEqual(parseSnapList(['A', 'B']), ['A', 'B'])
  assert.deepEqual(parseSnapList([{ name: 'A' }, { x: 1 }]), ['A'])
  assert.deepEqual(parseSnapList({ list: ['C'] }), ['C'])
  assert.deepEqual(parseSnapList('nope'), [])
  const d = new DlzConnection({ host: '127.0.0.1' })
  d.receive({ cmd: 'SNAP_LIST', id: 3, data: ['Default', 'Lunch talk'] })
  assert.deepEqual(d.snapshots, ['Default', 'Lunch talk'])
})

test('console state from a synced snapshot', () => {
  const d = new DlzConnection({ host: '127.0.0.1' })
  d.receive({
    cmd: 'INIT', id: 1,
    data: {
      'i.0.mix': -3, 'i.0.mute': 0, 'i.0.solo': 1, 'i.0.pan': 0.5, 'i.0.gain': 42, 'i.0.phantom': 0,
      'i.0.eq.bypass': 0, 'i.0.comp.bypass': 1, 'i.0.aux.2.value': -12, 'i.0.fx.1.value': -20, 'i.3.gain': 40,
      'm.mix': 0, 'f.1.mix': -6, 'f.1.fxtype': 0, 'f.1.bypass': 0,
      bank: 1, 'B.1.2.name': 'Phone voice', 'B.1.2.type': 'bleep', 'B.1.2.state': 3, 'B.1.2.colorhex': '2ea85f', 'B.1.3.type': 'stop', 'B.1.3.state': 2,
      'player.state': 3, 'player.name': 'Walk-in music.mp3', 'player.pos': 10, 'player.length': 184,
      recState: 1, recTime: 65, 'settings.rec.autoDucking': 1, snapshot: 'Default', 'i.1.mix': -5, 'i.1.aux.0.value': -200,
    },
  })
  const c = consoleState(d)
  const mic = c.strips.find((s) => s.id === 'i.0')!
  assert.equal(mic.mix, -3); assert.equal(mic.solo, true); assert.equal(mic.gain, 42)
  assert.deepEqual(mic.bypass, { eq: false, comp: true })
  assert.equal(mic.aux[2].value, -12); assert.equal(mic.fx[1], -20); assert.equal(mic.aux[0].value, null)
  assert.equal(c.strips.find((s) => s.id === 'm')!.solo, null, 'no solo key reported')
  assert.equal(c.pads.bank, 1)
  assert.deepEqual(c.pads.pads[2], { idx: 2, name: 'Phone voice', active: true, mode: 'bleep', color: '#2ea85f', fadeIn: null, fadeOut: null })
  assert.equal(c.pads.pads[3].active, false, 'state 2 is stopped'); assert.equal(c.pads.pads[3].mode, 'stop')
  assert.equal(c.pads.pads[0].name, 'Pad 1')
  assert.deepEqual(c.player, { state: 'playing', name: 'Walk-in music.mp3', pos: 10, length: 184 })
  assert.equal(c.recorder.state, 'recording')
  assert.equal(c.strips.find((s) => s.id === 'i.1')!.aux[0].mute, true, 'a send at -200 reads as muted'); assert.equal(mic.aux[2].mute, false)
  assert.deepEqual(c.fx.returns, [{ id: 'f.1', type: 'Reverb', bypass: false, params: { predelay: null, time: null, lpf: null } }])
  assert.deepEqual(c.controls, { recorderDucking: true })
})

test('FX return knobs: delay and reverb keys are clamped; the wrong return\'s key is refused; state carries them', () => {
  assert.deepEqual(checkWrite('f.0.feedback', 200), { ok: true, value: 95 })
  assert.deepEqual(checkWrite('f.0.time', 1), { ok: true, value: 10 })
  assert.deepEqual(checkWrite('f.1.predelay', -5), { ok: true, value: 0 })
  assert.deepEqual(checkWrite('f.1.lpf', 99999), { ok: true, value: 20000 })
  for (const k of ['f.1.feedback', 'f.0.predelay', 'f.2.time', 'f.0.fxtype']) assert.equal(checkWrite(k, 1).ok, false, k)
  const d = new DlzConnection({ host: '127.0.0.1' })
  d.receive({ cmd: 'INIT', id: 1, data: { 'f.0.mix': -6, 'f.0.time': 500, 'f.0.feedback': 50, 'f.1.mix': -6, 'f.1.predelay': 10 } })
  const r = consoleState(d).fx.returns
  assert.deepEqual(r[0].params, { time: 500, feedback: 50, lpf: null })
  assert.deepEqual(r[1].params, { predelay: 10, time: null, lpf: null })
})

test('snapshot save and rename: plain names only, new name required for rename', () => {
  assert.deepEqual(checkCommand('SNAP_SAVE', { name: 'Panel (4)', x: 1 }), { ok: true, args: { name: 'Panel (4)' }, read: false })
  assert.deepEqual(checkCommand('SNAP_RENAME', { name: 'A', newName: 'B.2' }), { ok: true, args: { name: 'A', newName: 'B.2' }, read: false })
  for (const a of [{ name: '' }, { name: '../x' }, { name: ' lead' }, { name: 'a'.repeat(41) }, {}]) assert.equal(checkCommand('SNAP_SAVE', a).ok, false, JSON.stringify(a))
  for (const a of [{ name: 'A', newName: 'A' }, { name: 'A', newName: 'a/b' }, { name: 'A' }]) assert.equal(checkCommand('SNAP_RENAME', a).ok, false, JSON.stringify(a))
  assert.equal(checkCommand('SNAP_DELETE', { name: 'A' }).ok, false, 'delete stays refused')
})

test('player extras: seek is a 0-1 fraction, trim is clamped, mix-minus is on or off, and players only', () => {
  assert.deepEqual(checkCommand('MEDIA_SEEK', { pos: 0.4, x: 1 }), { ok: true, args: { pos: 0.4 }, read: false })
  assert.deepEqual(checkCommand('MEDIA_SEEK', { pos: 7 }), { ok: true, args: { pos: 1 }, read: false })
  for (const a of [{}, { pos: 'a' }, { pos: NaN }]) assert.equal(checkCommand('MEDIA_SEEK', a).ok, false, JSON.stringify(a))
  assert.deepEqual(checkWrite('p.1.trim', 90), { ok: true, value: 40 })
  assert.deepEqual(checkWrite('p.1.trim', -90), { ok: true, value: -20 })
  assert.deepEqual(checkWrite('p.2.mixminus', 5), { ok: true, value: 1 })
  for (const k of ['i.0.trim', 'p.3.trim', 'p.0.src', 's.mixminus']) assert.equal(checkWrite(k, 1).ok, false, k)
  const d = new DlzConnection({ host: '127.0.0.1' })
  d.receive({ cmd: 'INIT', id: 1, data: { 'p.0.mix': 0, 'p.0.trim': 12.2, 'p.0.mixminus': 1, 'i.0.mix': 0 } })
  const st = consoleState(d).strips
  assert.equal(st.find((s) => s.id === 'p.0')!.trim, 12.2); assert.equal(st.find((s) => s.id === 'p.0')!.mixMinus, true)
  assert.equal(st.find((s) => s.id === 'i.0')!.trim, null); assert.equal(st.find((s) => s.id === 'i.0')!.mixMinus, null)
})

test('auto gain: mics report it, other strips do not; start is a write, stop is a command', () => {
  assert.deepEqual(checkWrite('i.1.autogain', 0), { ok: true, value: 1 }, 'the guard only ever starts it')
  assert.equal(checkCommand('AUTO_GAIN_STOP').ok, true)
  assert.equal(checkWrite('p.0.autogain', 1).ok, false)
  const d = new DlzConnection({ host: '127.0.0.1' })
  d.receive({ cmd: 'INIT', id: 1, data: { 'i.0.mix': 0, 'i.0.autogain': 1, 'i.1.mix': 0, 'i.1.autogain': 0, 'p.0.mix': 0 } })
  const st = consoleState(d).strips
  assert.equal(st.find((s) => s.id === 'i.0')!.autoGain, true); assert.equal(st.find((s) => s.id === 'i.1')!.autoGain, false); assert.equal(st.find((s) => s.id === 'p.0')!.autoGain, null)
})

test('recorder: canSave is false with no SD or USB inserted, true with one, null when the console reports neither', () => {
  const mk = (data: Record<string, unknown>) => { const d = new DlzConnection({ host: '127.0.0.1' }); d.receive({ cmd: 'INIT', id: 1, data: { 'm.mix': 0, recState: 0, ...data } as never }); return consoleState(d).recorder.canSave }
  assert.equal(mk({ sd: 0, usb: 0, sdCapacity: '-', usbCapacity: '-' }), false)
  assert.equal(mk({ sd: 0, usb: 1, usbCapacity: '14.9 GB' }), true)
  assert.equal(mk({ sd: 1, usb: 0 }), true)
  assert.equal(mk({}), null)
})

test('pad editing: behaviour is one of five names, fades are clamped, bank and pad index are bounded', () => {
  assert.deepEqual(checkWrite('B.2.3.type', 'loop'), { ok: true, value: 'loop' })
  assert.deepEqual(checkWrite('B.7.5.fadeIn', 99999), { ok: true, value: 1500 })
  assert.deepEqual(checkWrite('B.0.0.fadeOut', -4), { ok: true, value: 0 })
  for (const [k, v] of [['B.0.0.type', 'explode'], ['B.0.0.type', 1], ['B.8.0.type', 'loop'], ['B.0.6.fadeIn', 1], ['B.0.0.file', 'x'], ['B.0.0.name', 'x'], ['B.temp.0.type', 'loop'], ['B.0.0.startTime', 1]] as const)
    assert.equal(checkWrite(k, v as never).ok, false, `${k} ${v}`)
  const d = new DlzConnection({ host: '127.0.0.1' })
  d.receive({ cmd: 'INIT', id: 1, data: { 'm.mix': 0, 'B.0.1.name': 'Gong', 'B.0.1.type': 'loop', 'B.0.1.fadeIn': 3, 'B.0.1.fadeOut': 40 } })
  const p = consoleState(d).pads.pads[1]
  assert.equal(p.mode, 'loop'); assert.equal(p.fadeIn, 3); assert.equal(p.fadeOut, 40)
})

test('strip names: short plain labels on the right strips; state carries name and AutoMix', () => {
  assert.deepEqual(checkWrite('i.0.name', 'Dana'), { ok: true, value: 'Dana' })
  assert.deepEqual(checkWrite('p.1.name', ''), { ok: true, value: '' })
  assert.deepEqual(checkWrite('s.name', 'Pads (1)'), { ok: true, value: 'Pads (1)' })
  for (const [k, v] of [['i.0.name', 'x'.repeat(17)], ['i.0.name', '<b>'], ['i.0.name', 5], ['m.name', 'Main'], ['f.0.name', 'x'], ['i.4.name', 'x'], ['i.0.prname', 'a/b'], ['i.0.icon', 'x']] as const)
    assert.equal(checkWrite(k, v as never).ok, false, `${k} ${v}`)
  const d = new DlzConnection({ host: '127.0.0.1' })
  d.receive({ cmd: 'INIT', id: 1, data: { amix: 0, 'i.0.mix': 0, 'i.0.name': 'Dana', 'i.0.amix': 1, 'i.1.mix': 0, 'i.1.amix': 0, 'p.0.mix': 0, 'p.0.name': '' } })
  const c = consoleState(d), by = (id: string) => c.strips.find((s) => s.id === id)!
  assert.equal(by('i.0').name, 'Dana'); assert.equal(by('i.0').autoMix, true); assert.equal(by('i.1').autoMix, false); assert.equal(by('i.1').name, null)
  assert.equal(by('p.0').name, ''); assert.equal(by('p.0').autoMix, null); assert.equal(c.autoMix, false)
})
