// Renders every page against the simulators at four screen sizes, and measures the things an operator depends on.
// CI: .github/workflows/screens.yml. Locally: npm i --no-save playwright, then node scripts/screens.mjs
// (run from app/ after npm run build; writes screens/*.png and screens/report.json).
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { chromium } from 'playwright'

const OUT = process.env.SCREENS_OUT ?? 'screens'
rmSync(OUT, { recursive: true, force: true }); mkdirSync(OUT, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const kids = []
const run = (args, opts = {}) => { const c = spawn('node', args, { stdio: 'ignore', ...opts }); kids.push(c); return c }

const room = JSON.parse(readFileSync('room.kgo.json', 'utf8'))
room.room = 'Event space'; room.control = { remote: true, pin: '582913', allowFrom: [] }
const config = `${process.cwd()}/${OUT}/room.json`
writeFileSync(config, JSON.stringify(room, null, 2))

for (const a of [['fake-dlz.mjs', '--talkers', '2', '--zoom'], ['fake-obs.mjs'], ['fake-bolin-http.mjs'], ['fake-shure.mjs', '--port', '2202'], ['fake-shure.mjs', '--port', '2203']]) run(a, { cwd: '../sim' })
await sleep(1500)
const startApp = (port, live) => run(['dist/src/main.js'], { env: { ...process.env, HTTP_PORT: String(port), ROOM_CONFIG: config, ...(live ? { DLZ_DRY_RUN: '0', CAMERA_DRY_RUN: '0', WIRELESS_DRY_RUN: '0' } : {}) } })
let app = startApp(8080, true)
await sleep(4000)

const BASE = 'http://127.0.0.1:8080'
const post = (p, b) => fetch(BASE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json())
await post('/api/show/template/kgo-presentation').catch(() => {})
const sizes = { desktop: [1920, 960], laptop: [1366, 650], tablet: [1180, 740], phone: [390, 750] }
const report = { views: {}, checks: {} }
const browser = await chromium.launch()
const errors = []
const open = async (name, path, ready = 1800) => {
  const [width, height] = sizes[name]
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: 'dark', hasTouch: name === 'phone' || name === 'tablet' })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(`${name} ${path}: ${e.message}`))
  await page.goto(BASE + path)
  await sleep(ready)
  return { page, ctx }
}
/** Is the element on screen without scrolling anything? */
const onScreen = (page, selector) => page.evaluate((s) => {
  const e = document.querySelector(s); if (!e || !e.getClientRects().length) return false
  const r = e.getBoundingClientRect()
  const hit = document.elementFromPoint(Math.min(innerWidth - 1, r.left + r.width / 2), Math.min(innerHeight - 1, r.top + Math.min(r.height / 2, 20)))
  return r.top >= 0 && r.top < innerHeight && !!hit && (e === hit || e.contains(hit))
}, selector)
/** Where the parts of the page ended up, for reading a layout without the picture. */
const layout = (page) => page.evaluate(() => {
  const box = (s) => { const e = document.querySelector(s); if (!e || !e.getClientRects().length) return null; const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round).join(',') }
  const small = [...document.querySelectorAll('button, a')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.height && (r.width < 40 || r.height < 40) }).map((e) => e.id || e.textContent.trim().slice(0, 16))
  const clipped = [...document.querySelectorAll('button, .pill, .tag, h2, h3, .lab, .t, .name')].filter((e) => e.clientWidth && e.scrollWidth > e.clientWidth + 2).map((e) => e.id || e.textContent.trim().slice(0, 24))
  return { page: `${document.documentElement.scrollWidth}x${document.documentElement.scrollHeight}`, window: `${innerWidth}x${innerHeight}`,
    boxes: Object.fromEntries(['header', '#ros', '#previews', '#upnext', '#checks', '#outputs', '#mics', '#next', '#safeBtn'].map((s) => [s, box(s)]).filter(([, v]) => v)),
    small: small.slice(0, 12), clipped: clipped.slice(0, 12) }
})
const shot = (page, file) => page.screenshot({ path: `${OUT}/${file}.png` })
const viewports = async (tag) => {
  for (const name of Object.keys(sizes)) {
    const { page, ctx } = await open(name, '/?operator=1')
    await shot(page, `${tag}-${name}`)
    report.views[`${tag}-${name}`] = {
      outputsOnScreen: await onScreen(page, '#outputs'),
      nextCheckOnScreen: await onScreen(page, '#checks'),
      safeOnScreen: await onScreen(page, '#safeBtn'),
      muteOnScreen: await onScreen(page, '#micList button, #micStrip button'),
      ...await layout(page),
    }
    await ctx.close()
  }
}

await viewports('1-before-show')
await post('/api/show/next'); await post('/api/show/next'); await sleep(1500)
await viewports('2-mid-show')
await post('/api/mode/advanced')
for (const name of ['desktop', 'laptop']) {
  for (const p of ['/', '/console', '/camera', '/wireless', '/devices', '/mix']) {
    const { page, ctx } = await open(name, p === '/' ? '/?operator=1' : p)
    await shot(page, `3-advanced-${name}-${p === '/' ? 'operator' : p.slice(1)}`)
    await ctx.close()
  }
}
await post('/api/mode/simple')

// Can a press that lasts longer than a screen refresh still reach the button?
{
  const { page, ctx } = await open('desktop', '/?operator=1')
  for (const [label, sel] of [['step', '#steps li:nth-child(4) .stepBtn'], ['output', '#outputs button[data-out]']]) {
    let reached = 0
    for (let i = 0; i < 5; i++) {
      const b = await page.$(sel); if (!b) break
      await b.scrollIntoViewIfNeeded().catch(() => {})
      const box = await b.boundingBox(); if (!box) break
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await page.mouse.down(); await sleep(1300); await page.mouse.up(); await sleep(300)
      if (await page.$('.uiBack')) { reached++; await page.keyboard.press('Escape'); await sleep(300) }
    }
    report.checks[`long press on ${label} button reaches it (of 5)`] = reached
  }
  await ctx.close()
}

// Dry run: does the operator see that nothing is being sent?
app.kill(); await sleep(800); app = startApp(8080, false); await sleep(4000)
for (const name of Object.keys(sizes)) {
  const { page, ctx } = await open(name, '/?operator=1')
  report.checks[`dry run is visible on ${name}`] = await onScreen(page, '#tagDry') || await onScreen(page, '#dryBanner')
  if (name === 'laptop') await shot(page, '4-dry-run-laptop')
  await ctx.close()
}

// Connection lost: what does the operator see?
const pages = []
for (const name of ['desktop', 'tablet']) pages.push([name, await open(name, '/?operator=1')])
app.kill(); await sleep(4000)
for (const [name, { page, ctx }] of pages) {
  report.checks[`lost connection is visible on ${name}`] = await page.evaluate(() => /not reachable|lost|reconnect|can.t reach/i.test(document.body.innerText))
  await shot(page, `5-app-stopped-${name}`)
  await ctx.close()
}

report.pageErrors = errors
writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2))
console.log(JSON.stringify(report, null, 2))
// The same report as annotations on the run, which can be read without downloading the pictures
if (process.env.GITHUB_ACTIONS) for (const [title, body] of [['checks', { checks: report.checks, pageErrors: errors }], ...['1-', '2-', '4-'].map((n) => [n, Object.fromEntries(Object.entries(report.views).filter(([k]) => k.startsWith(n)))])]) console.log(`::notice title=screens ${title}::${JSON.stringify(body)}`)
await browser.close()
rmSync(config, { force: true })
for (const k of kids) k.kill()
process.exit(0)
