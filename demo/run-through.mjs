/**
 * Records a run-through of a demo show and turns it into a report.
 *
 *   node demo/run-through.mjs capture <step>     after each step is fired: wait for the fake camera to stop
 *                                                moving, then save what the fake OBS shows on program
 *   node demo/run-through.mjs report [show.json] build demo/run-through/index.html from the captures
 *
 * Environment: OBS_WS (default ws://127.0.0.1:4456) and SIM_CAMERA_URL (default http://127.0.0.1:8081).
 * The captures and the report are written to demo/run-through/.
 */
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { PRESETS } from './presets.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const out = join(here, 'run-through')
const OBS_WS = process.env.OBS_WS ?? 'ws://127.0.0.1:4456'
const CAMERA = process.env.SIM_CAMERA_URL ?? 'http://127.0.0.1:8081'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const pad = (n) => String(n).padStart(2, '0')
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const position = () => fetch(CAMERA + '/sim/position', { signal: AbortSignal.timeout(1000) }).then((r) => r.json())

async function capture(step) {
  mkdirSync(out, { recursive: true })
  // Wait until the camera has held still for three readings in a row (it takes a few seconds to arrive).
  let last = '', still = 0, pos
  for (let i = 0; i < 60 && still < 3; i++) {
    pos = await position()
    const key = JSON.stringify(pos)
    still = key === last ? still + 1 : 0
    last = key
    await sleep(250)
  }
  const WebSocket = createRequire(join(here, '..', 'sim') + '/')('ws')
  const ws = new WebSocket(OBS_WS, 'obswebsocket.json')
  const waiting = new Map(); let n = 0
  ws.on('message', (m) => { const d = JSON.parse(m); if (d.op === 0) ws.send(JSON.stringify({ op: 1, d: { rpcVersion: 1 } })); if (d.op === 7) waiting.get(d.d.requestId)?.(d.d) })
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j) }); await sleep(300)
  const call = (requestType, requestData = {}) => new Promise((res) => { const id = 'r' + ++n; waiting.set(id, res); ws.send(JSON.stringify({ op: 6, d: { requestType, requestId: id, requestData } })) })
  const program = (await call('GetCurrentProgramScene')).responseData.currentProgramSceneName
  const shot = (await call('GetSourceScreenshot', { sourceName: program, imageFormat: 'png', imageWidth: 960 })).responseData.imageData
  ws.close()
  writeFileSync(join(out, `step-${pad(step)}.svg`), Buffer.from(shot.split(',')[1], 'base64'))
  writeFileSync(join(out, `step-${pad(step)}.json`), JSON.stringify({ step, program, camera: pos, takenAt: new Date().toISOString() }))
  console.log(`step ${step}: program ${program}, camera P ${pos.pan.toFixed(1)} T ${pos.tilt.toFixed(1)} Z ${pos.zoom}`)
}

function report(showFile) {
  const show = JSON.parse(readFileSync(showFile, 'utf8'))
  const caps = readdirSync(out).filter((f) => /^step-\d+\.json$/.test(f)).sort().map((f) => JSON.parse(readFileSync(join(out, f), 'utf8')))
  const byStep = new Map(caps.map((c) => [c.step, c]))
  let t = 0, pass = 0, total = 0
  const cards = show.steps.map((s, i) => {
    const n = i + 1, c = byStep.get(n), preset = PRESETS.find((p) => p.number === s.camera)
    const start = t; t += s.durationMin ?? 0
    const sceneOk = c ? c.program === s.scene : null
    const camOk = c && preset ? ['pan', 'tilt', 'zoom'].every((k) => Math.abs(c.camera[k] - preset[k]) < 0.5) : preset ? false : null
    for (const ok of [sceneOk, camOk]) if (ok !== null) { total++; if (ok) pass++ }
    const mark = (ok) => (ok === null ? '' : ok ? '<span class="ok">&#10003;</span>' : '<span class="bad">&#10007;</span>')
    const at = c ? `P ${c.camera.pan.toFixed(1)} T ${c.camera.tilt.toFixed(1)} Z ${c.camera.zoom}` : 'not captured'
    return `<section class="card"><img src="step-${pad(n)}.svg" alt="Program output for step ${n}">
<div class="body"><h2><span class="num">${n}</span>${esc(s.title)}</h2>
<p class="meta">T+${pad(Math.floor(start / 60))}:${pad(start % 60)} &middot; ${s.durationMin ?? '-'} min</p>
<p><b>Scene</b> ${esc(s.scene)} ${mark(sceneOk)}${c && !sceneOk ? ` (program was ${esc(c.program)})` : ''}</p>
<p><b>Camera</b> ${preset ? `preset ${preset.number} ${esc(preset.name)} ${mark(camOk)}` : 'no preset on this step'} <span class="dim">${at}</span></p>
${s.message ? `<p><b>Viewers see</b> &ldquo;${esc(s.message)}&rdquo;</p>` : ''}
<p class="notes">${esc(s.notes)}</p></div></section>`
  })
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Run-through: ${esc(show.name)}</title><style>
body{margin:0;background:#10161d;color:#dbe4ec;font:15px/1.45 Arial,sans-serif}
header{padding:28px 32px;border-bottom:1px solid #223}
h1{margin:0 0 6px;font-size:28px}.sub{color:#8fa3b3}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(420px,1fr));gap:18px;padding:24px 32px}
.card{background:#16202a;border:1px solid #243342;border-radius:8px;overflow:hidden;break-inside:avoid}
.card img{width:100%;display:block;background:#000}.body{padding:12px 16px 14px}
h2{margin:0 0 4px;font-size:18px}.num{display:inline-block;min-width:26px;margin-right:8px;padding:1px 6px;border-radius:12px;background:#1d6f8f;color:#fff;text-align:center;font-size:14px}
p{margin:4px 0}.meta,.dim{color:#8fa3b3}.notes{color:#aab9c6;font-size:13px;margin-top:8px}
.ok{color:#58d68d;font-weight:bold}.bad{color:#ec7063;font-weight:bold}
@media print{body{background:#fff;color:#000}.card{background:#fff;border-color:#ccc}.sub,.meta,.dim,.notes{color:#444}header{border-color:#ccc}}
</style></head><body><header><h1>${esc(show.name)}</h1>
<div class="sub">${show.steps.length} steps &middot; ${Math.floor(t / 60)} h ${t % 60} min planned &middot; each picture is the fake OBS program output once the fake camera had stopped moving &middot; ${pass} of ${total} checks passed (scene on program, camera at its preset)</div></header>
<div class="grid">${cards.join('\n')}</div></body></html>`
  writeFileSync(join(out, 'index.html'), html)
  console.log(`report: ${caps.length} of ${show.steps.length} steps captured, ${pass} of ${total} checks passed -> demo/run-through/index.html`)
}

const [cmd, arg] = process.argv.slice(2)
if (cmd === 'capture') await capture(Number(arg))
else if (cmd === 'report') report(arg ?? join(here, 'shows', 'holiday-lunch-station-party.json'))
else { console.error('usage: node demo/run-through.mjs capture <step> | report [show.json]'); process.exit(1) }
