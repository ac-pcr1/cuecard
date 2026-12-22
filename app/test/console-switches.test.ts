import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkWrite } from '../src/dlz/guard.js'
import { consoleState } from '../src/dlz/console.js'
import { DlzConnection } from '../src/dlz/connection.js'

const page = readFileSync(join(import.meta.dirname, '..', '..', 'public', 'console.html'), 'utf8')

/** Pull one top-level function out of the page script so the test can run the page's own click handler. */
function grab(name: string): string {
  const i = page.indexOf(`function ${name}(`)
  assert.ok(i >= 0, `console.html has function ${name}`)
  let depth = 0, j = page.indexOf('{', i)
  for (let k = j; k < page.length; k++) {
    if (page[k] === '{') depth++
    else if (page[k] === '}' && --depth === 0) return page.slice(i, k + 1)
  }
  throw new Error('unbalanced ' + name)
}

const KEYS = ['eq.bypass', 'eq.hp.bypass', 'eq.b1.bypass', 'eq.b2.bypass', 'eq.b3.bypass', 'comp.bypass', 'gate.bypass', 'ds.bypass']

test('every section switch on mic strips 0 to 3 writes its own key (and the guard accepts it)', () => {
  const sent: Array<[string, number]> = []
  const make = new Function('el', 'edStrip', 'set', `${grab('swBtn')}\n${grab('bypassBtn')}\nreturn { swBtn, bypassBtn }`)
  for (let n = 0; n < 4; n++) {
    const strip = { id: `i.${n}`, dsp: {} as Record<string, number> }
    const fake = (_t: string, a: Record<string, unknown>) => ({ ...a, style: { setProperty() {} }, dataset: {} as Record<string, string> })
    const { swBtn, bypassBtn } = make(fake, () => strip, (k: string, v: number) => sent.push([k, v]))
    for (const key of KEYS) for (const state of [0, 1]) {
      for (const build of [() => swBtn(key, 'X', '#fff'), () => bypassBtn(key, 'X')]) {
        strip.dsp[key] = state; sent.length = 0
        const b = build() as { onclick: () => void }
        b.onclick()
        assert.deepEqual(sent, [[`i.${n}.${key}`, state ? 0 : 1]], `strip ${n} ${key} from ${state}`)
        assert.ok(checkWrite(sent[0][0], sent[0][1]).ok, `guard allows ${sent[0][0]}`)
      }
    }
    strip.dsp = {} // a switch whose state is not known yet does nothing rather than guess
    sent.length = 0; (swBtn('eq.hp.bypass', 'HPF') as unknown as { onclick: () => void }).onclick()
    assert.equal(sent.length, 0)
  }
})

test('the console model carries every switch key for each mic strip, so the page can read its state', () => {
  const dlz = new DlzConnection({ host: '', port: 80, dryRun: true })
  const data: Record<string, number> = {}
  for (let n = 0; n < 4; n++) { data[`i.${n}.mix`] = -10; for (const k of KEYS) data[`i.${n}.${k}`] = n % 2 }
  dlz.receive({ cmd: 'INIT', id: 1, data })
  const st = consoleState(dlz) as { strips: Array<{ id: string; dsp: Record<string, number> | null }> }
  for (let n = 0; n < 4; n++) {
    const s = st.strips.find((x) => x.id === `i.${n}`)
    assert.ok(s?.dsp, `strip i.${n} has dsp`)
    for (const k of KEYS) assert.equal(s!.dsp![k], n % 2, `i.${n}.${k}`)
  }
})

test('the preset and the switches sit in a left column next to the graph, and horizontal sliders are capped', () => {
  assert.match(page, /cls: 'grp gl'/)
  assert.match(page, /cls: 'side'/)
  assert.match(page, /\.grp\.gl \{[^}]*grid-template-columns:150px/)
  assert.match(page, /\.prm \{[^}]*minmax\(0,\d+px\)/)
  const ui = readFileSync(join(import.meta.dirname, '..', '..', 'public', 'ui.js'), 'utf8')
  assert.match(ui, /input\[type=range\]:not\(\.fader\) \{ max-width:320px/)
  assert.ok(!/set\(`[^$`]*`/.test(page), 'no write is made to a key built from nothing')
})
