import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildPlan, toCompanionPage } from '../src/companion-export.js'

const state = {
  show: { steps: [{ title: 'Pre-show holding' }, { title: 'Welcome' }, { title: 'Q&A' }] },
  mics: [{ ch: 'i.0', label: 'Host' }, { ch: 'i.1', label: 'Guest 1' }],
  cameras: [{ id: 'cam1', label: 'Main', presets: 3 }, { id: 'cam2', label: 'Wide', presets: 2 }],
  outputs: [{ id: 'zoom', label: 'Zoom', kind: 'virtualcam' }, { id: 'ndi', label: 'NDI', kind: 'manual' }, { id: 'public', label: 'Stream', kind: 'stream' }],
}

test('plan has show, mics, camera and outputs pages with the always-on buttons and one button per step', () => {
  const pages = buildPlan(state)
  assert.deepEqual(pages.map((p) => p.id), ['show', 'mics', 'camera', 'outputs'])
  const show = pages[0].buttons.map((b) => b.label)
  assert.ok(['NEXT', 'BACK', 'SAFE'].every((l) => show.includes(l)))
  assert.ok(show.includes('3 Q&A'))
  assert.deepEqual(pages[0].buttons.find((b) => b.label === '2 Welcome')!.paths, ['/api/show/goto/1'])
  assert.deepEqual(pages[1].buttons[0].paths, ['/api/mute/i.0/on', '/api/mute/i.1/on']) // MUTE ALL
  // two cameras: each call names its camera; manual outputs get no start/stop
  assert.ok(pages[2].buttons.some((b) => b.paths[0] === '/api/camera/preset/2/recall?cam=cam2'))
  assert.equal(pages[3].buttons.some((b) => b.label.startsWith('NDI')), false)
})

test('a long show is split into several 32-button pages', () => {
  const steps = Array.from({ length: 40 }, (_, i) => ({ title: `Step ${i + 1}` }))
  const pages = buildPlan({ ...state, show: { steps } })
  const show = pages.filter((p) => p.id.startsWith('show'))
  assert.equal(show.length, 2)
  assert.equal(show[0].buttons.length, 32)
})

test('the Companion page puts buttons on an 8x4 grid and each press posts to Cue Card', () => {
  const page = buildPlan(state)[0]
  const out: any = toCompanionPage(page, 'http://192.168.1.20:8080/')
  assert.equal(out.type, 'page')
  assert.equal(out.instances['cuecard-http'].config.prefix, 'http://192.168.1.20:8080')
  const next = out.page.controls['0']['0']
  assert.equal(next.style.text, 'NEXT')
  assert.equal(next.steps['0'].action_sets.down[0].options.url, '/api/show/next')
  assert.equal(out.page.controls['1']['0'] !== undefined, true) // button 9 starts the second row
})
