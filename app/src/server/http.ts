/**
 * Local HTTP server: operator page, engineer (mix) page, JSON API for Companion / Stream Deck
 * (Generic HTTP module), and a Server-Sent Events stream for meters, previews and state.
 * Node's built-in http only.
 *
 * Watching is open to the LAN. Every POST needs control (see access.ts): the machine running
 * the app, an address in control.allowFrom, or a device unlocked with the PIN.
 *
 *   GET  /                      operator page (run of show)
 *   GET  /mix                   engineer page (auto-mix detail)
 *   GET  /devices               what the room talks to: state, addresses, test, save (always served)
 *   GET  /                      goes to /devices while no mixer address is set (/?operator=1 skips that)
 *   GET  /wireless              wireless receivers page (Advanced mode only)
 *   GET  /camera                camera control page (Advanced mode only)
 *   GET  /console               advanced console: strips, sends, FX, pads, player, recorder
 *   GET  /api/console           what the console page shows
 *   GET  /api/status            mixer, engine and fader summary
 *   GET  /api/room              everything the operator page shows
 *   GET  /api/camera            camera status, last preset, presets, control
 *   POST /api/camera/analog {x,y,speed}   proportional pan/tilt, x and y -1..1, eased by the server
 *   GET  /api/camera/limits   POST /api/camera/limits {key: panMin|panMax|tiltMin|tiltMax, value: 'here'|degrees|null} or {clear:true} or {lock:true|false}   limits you set; the app stops the camera there
 *   POST /api/camera/nudge {pan,tilt}   exact small move in degrees (max 10 each; pan right+, tilt up+)
 *   POST /api/camera/move {pan,tilt,speed} | zoom {dir,speed} | focus {dir} | autofocus/(on|off) | home
 *   POST /api/camera/preset/:n/recall | /save {confirm:true, name?}
 *   GET  /api/camera/preset/:n.jpg   preview picture   POST /api/camera/preset/:n/name {name} | /snapshot | /delete (clears our name and picture; the position stays on the camera)
 *   GET  /api/camera/groups | /api/camera/group/:id | /api/camera/position | /api/camera/presets   advanced (needs control: they show stream keys)
 *   POST /api/camera/group/:id {values} | /api/camera/goto {pan,tilt,zoom}
 *   GET  /api/wireless          receivers and channels (battery, RF, level, mute)
 *   POST /api/wireless/:rx/:ch/mute/(on|off)
 *   POST /api/wireless/:rx/:ch/gain/:db   receiver gain, whole dB from -18 to +20
 *   GET  /api/quiet   POST /api/quiet {"on":true}   Windows program: quiet mode (mute Windows sounds and notifications, restore later)
 *   GET  /api/update   POST /api/update/check | /api/update/enabled {"on":true}   newer-release check (off until turned on)
 *   GET  /api/mode, POST /api/mode/(simple|advanced)   the view a new screen starts with; each screen then keeps its own (cookie cc_view). Simple hides the advanced pages (/console)
 *   GET  /api/showbar           the current and next step, for the Next / SAFE bar on the control pages
 *   GET  /api/devices           everything the room talks to, with state and address
 *   POST /api/devices/test      {host, port}  one-off TCP connect
 *   POST /api/devices/save      {dlzHost?, dlzPort?, obsUrl?, companionUrl?} into room.json (applies on restart)
 *   GET  /api/whoami            {control, pinAvailable, via: 'local'|'allowFrom'|'pin'|''}   GET /copy.json  the wording table (simple + advanced text per message)
 *   POST /api/assist/(duck|zoom)/(on|off)   music ducking, Zoom guest leveling
 *   POST /api/loudness/reset
 *   POST /api/miccheck/(start|listen|next|stop), /goto/:n, /apply/:ch
 *   POST /api/presenters/(save|load) {name, ch}
 *   GET  /api/events            SSE: meters (~10 Hz), previews (~1 Hz), room, actions
 *   POST /api/unlock            {"pin":"1234"}  /api/lock
 *   POST /api/auto/on|off       auto-mix loop
 *   POST /api/profile/:name     load profiles/<name>.json
 *   POST /api/release/:ch       end a hands-off hold (e.g. i.1)
 *   POST /api/set               {"key":"i.1.mix","value":-3}  (same guard as the loop)
 *   POST /api/cmd               {"cmd":"PADPRSD","args":{"idx":0,"val":1}}  (guarded command list; SNAP_LOAD also needs "confirm":true)
 *   POST /api/pad/:bank/:pad    fire a sample pad (bank 0-7, pad 0-5): selects the bank, presses, releases
 *   POST /api/mute/:ch/on|off   mic mute (i.0 .. i.3)
 *   POST /api/snapshot/:name?confirm=1   recall a mixer snapshot (refused with 409 unless confirmed: it replaces the whole mixer state)
  *   POST /api/cue/test {line}   run one mixer or camera cue line now (the step editor's Test button)
 *   POST /api/show/next|back {from?, started?}   run of show (refused if the show is no longer at `from`); /api/show/goto/:n (0-based); /api/show/reset goes back to the top without firing
 *   GET  /api/companion         flat tally JSON for Stream Deck key lights (Companion polls it)
 *   POST /api/countdown/style {style | reset:true}   how the countdown page looks (page: /countdown-look)
 *   GET  /api/log?lines=200      the tail of state/app.log (camera, cue and mixer messages), plain text
 *   GET  /api/countdown           for the /countdown page (an OBS browser source); POST /api/show/cancel-stop
 *   POST /api/show/rehearsal/on|off
 *   POST /api/show/template/:name   replace the current show with a template
 *   POST /api/show/saveas {name, show}  save a copy under its own name (never a template's); /api/show/saved/:slug loads one
 *   GET  /api/show/export, /api/show/export/all   download the current show / every saved show as a JSON file to archive
 *   GET  /api/screens   POST /api/screens/identify | /layout {name,monitors,image} | /layout/delete {id} | /apply {id} | /released {monitors?}   saved display layouts (fingerprinted monitors + picture); GET /screen-image/<id>, /screen-show/<id> (OBS browser source)
 *   POST /api/obs/projector {monitors:[...]}   list monitors / open the fullscreen program projector on each
 *   GET  /api/obs/presentation   POST /api/obs/presentation/prepare {type} | /use {type,value}   the Presentation scene: slides, screen, NDI or capture card
 *   POST /api/obs/desktop-audio/mute   mute OBS's Desktop Audio (the PC's own sounds)
 *   GET  /api/obs/setup   POST /api/obs/setup/fix   what OBS is missing for the show / create it (scenes, countdown source)   POST /api/obs/stream {server,key}
 *   GET  /api/show/history   POST /api/show/history/restore {id}   GET /api/show/history/<id>   shows that were saved, edited, imported or run, with a snapshot of each to go back to
 *   GET  /api/backup/export     settings file (room settings, presenters, profiles, countdown look, camera presets; no passwords)
 *   POST /api/backup/check|restore   describe / restore such a file (restart needed for room settings)
 *   POST /api/show/import       an exported file (one show or a bundle): saved under My shows, templates untouched
 *   POST /api/show/save         body: the whole show {name, steps}
 *   POST /api/safe             drop to the safe state in room.json
 *   POST /api/safe/unmute      open the mics SAFE left muted after Next; POST /api/show/send-failed {from?, at?} sends what the step could not
 *   POST /api/screens/close-all | /api/screens/auto-close {"on":true}   Windows program: close OBS's room-screen windows (also on End show, if auto-close is on)
 *   POST /api/output/:id/dismiss   forget a failed or dropped output warning
 *   POST /api/output/:id/start|stop   POST /api/outputs/stop-all   stop everything OBS is sending (the end-of-show cleanup)
 */
import { isSea } from 'node:sea'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { readFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { buildPlan, toCompanionPage, tally, stepStamp } from '../companion-export.js'
import { join } from 'node:path'
import { networkInterfaces, hostname, platform, release } from 'node:os'
import type { App } from '../app.js'
import type { Room } from '../room/room.js'
import { fromOtherSite, type Access } from './access.js'
import { consoleState } from '../dlz/console.js'
import { testConnect } from '../room/devices.js'
import { saveAddresses, saveCameras, saveMixer, saveReceivers, saveZoomFeed } from '../room/config.js'
import { WIRELESS_MAKES } from '../wireless/wireless.js'
import { MIXER_MAKES } from '../mixer/mixer.js'
import { CAMERA_MAKES } from '../camera/camera.js'
import { brandName, brandScript } from '../brand.js'
import type { SettingsBackup } from '../room/backup.js'
import { loadCopy, say } from '../copy.js'
import { triggerPad } from '../room/cues.js'
import { appendLog, tailLog } from '../logfile.js'
import { openBrowser, portBusyMessage } from '../portbusy.js'
import { withSource, requestSource } from '../writesource.js'

const SNAP_CONFIRM = { ok: false, needsConfirm: true, reason: 'Loading a snapshot changes the whole mixer. Send it again with confirm (?confirm=1 on /api/snapshot/:name, "confirm": true on /api/cmd) once a person has said yes.' }
const PAGES: Record<string, string> = { '/help': 'help.html', '/help.html': 'help.html', '/': 'index.html', '/index.html': 'index.html', '/mix': 'mix.html', '/mix.html': 'mix.html', '/console': 'console.html', '/console.html': 'console.html', '/devices': 'devices.html', '/devices.html': 'devices.html', '/camera': 'camera.html', '/camera.html': 'camera.html', '/wireless': 'wireless.html', '/wireless.html': 'wireless.html', '/countdown': 'countdown.html', '/countdown.html': 'countdown.html', '/countdown-look': 'countdown-look.html', '/presenter': 'presenter.html', '/presenter.html': 'presenter.html' }

/** Pages only served in Advanced mode. */
const ADVANCED_PAGES = new Set(['/console', '/console.html', '/camera', '/camera.html', '/wireless', '/wireless.html'])

export function startHttp(app: App, room: Room, access: Access, port: number, host: string, publicDir: string, roomPath = '', backup?: SettingsBackup) {
  const clients = new Set<ServerResponse>()
  const copyT = loadCopy(publicDir)
  const T = (key: string, vars?: Record<string, string>) => say(copyT, key, room.mode.get(), vars)

  const sse = (event: string, data: unknown) => {
    const line = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
    for (const c of clients) c.write(line)
  }
  let lastMeterPush = 0
  app.mixer.on('meters', (f) => {
    if (f.at - lastMeterPush < 90) return
    lastMeterPush = f.at
    sse('meters', f.levels)
  })
  app.on('actions', (a) => sse('actions', a))
  // console state at most ~10 times a second, only when something changed and someone watches
  let consoleQueued = false
  const pushConsole = () => {
    if (consoleQueued || !clients.size) return
    consoleQueued = true
    setTimeout(() => { consoleQueued = false; sse('console', consoleState(app.mixer)) }, 100)
  }
  app.mixer.on('change', pushConsole)
  app.mixer.on('ready', pushConsole)
  app.mixer.on('status', pushConsole)
  app.mixer.on('reply', (c) => c === 'SNAP_LIST' && pushConsole())
  app.mixer.on('status', (s) => { sse('status', s); sse('room', room.state()) })
  let roomQueued = false
  const pushRoom = () => {
    if (roomQueued) return
    roomQueued = true
    setTimeout(() => { roomQueued = false; sse('room', room.state()) }, 50)
  }
  // a mic fader or mute moved (on the desk or from a page): refresh the operator page's markers and buttons
  app.mixer.on('change', (k) => { if (/^i\.\d\.(mix|mute)$/.test(k)) pushRoom() })
  room.show.on('changed', pushRoom)
  room.obs.on('changed', pushRoom)
  room.obs.on('status', pushRoom)
  for (const d of room.wireless.drivers) d.on('change', pushRoom)
  // mic check countdown: push room 4x a second while it runs
  const checkTimer = setInterval(() => { if (clients.size && room.micCheck.active) sse('room', room.state()) }, 250)
  // previews and the slower state (camera, meters-arriving) once a second while someone watches
  let busy = false
  const previewTimer = setInterval(async () => {
    if (!clients.size || busy) return
    busy = true
    try {
      sse('preview', await room.previews())
      sse('room', room.state())
    } finally {
      busy = false
    }
  }, 1000)

  /** Simple or Advanced is each screen's own choice (a cookie); the stored mode is only what a new screen starts with. */
  const viewOf = (req: IncomingMessage) => /(?:^|;\s*)cc_view=(simple|advanced)\b/.exec(req.headers.cookie ?? '')?.[1] ?? room.mode.get()

  const json = (res: ServerResponse, code: number, body: unknown, headers: Record<string, string> = {}) => {
    res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers })
    res.end(JSON.stringify(body))
  }
  const readBody = (req: IncomingMessage, max = 200_000) =>
    new Promise<string>((resolve, reject) => {
      let b = ''
      req.on('data', (c) => {
        b += c
        if (b.length > max) reject(new Error('body too large'))
      })
      req.on('end', () => resolve(b))
    })
  const body = async (req: IncomingMessage, max = 200_000) => JSON.parse((await readBody(req, max)) || '{}')

  // every mixer write made while serving a request is tagged with who asked (page or api, address, route): see writesource.ts
  const server = createServer((req, res) => withSource(requestSource(req, (req.url ?? '/').split('?')[0]), async () => {
    let url: URL // a path like "//" makes the parser throw; unguarded, that one request stopped the whole app
    try { url = new URL(req.url ?? '/', 'http://x') } catch { return json(res, 400, { error: 'bad request path' }) }
    const path = url.pathname
    try {
      if (req.method === 'GET' && ADVANCED_PAGES.has(path) && viewOf(req) === 'simple') {
        res.writeHead(302, { location: '/' })
        return res.end()
      }
      if (req.method === 'GET' && path === '/' && !room.config.dlz.host && url.searchParams.get('operator') !== '1') {
        res.writeHead(302, { location: '/devices' })
        return res.end()
      }
      if (req.method === 'GET' && path === '/brand.js') {
        res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' })
        return res.end(brandScript(brandName(publicDir)))
      }
      if (req.method === 'GET' && (path === '/logo.svg' || path === '/logo-wordmark.svg')) {
        res.writeHead(200, { 'content-type': 'image/svg+xml', 'cache-control': 'no-cache' })
        return res.end(await readFile(join(publicDir, path.slice(1))))
      }
      if (req.method === 'GET' && path === '/manifest.webmanifest') {
        const name = brandName(publicDir)
        res.writeHead(200, { 'content-type': 'application/manifest+json', 'cache-control': 'no-cache' })
        return res.end(JSON.stringify({ name, short_name: name, start_url: '/', scope: '/', display: 'standalone', background_color: '#101214', theme_color: '#101214',
          icons: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' }, { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' }, { src: '/logo.svg', sizes: 'any', type: 'image/svg+xml' }] }))
      }
      if (req.method === 'GET' && (path === '/icon-192.png' || path === '/icon-512.png')) {
        res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-cache' })
        return res.end(await readFile(join(publicDir, path.slice(1))))
      }
      if (req.method === 'GET' && path === '/ui.js') {
        res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' })
        return res.end(await readFile(join(publicDir, 'ui.js')))
      }
      const presetRoute = req.method === 'GET' ? /^\/api\/presets\/(eq|comp|gate|ds)$/.exec(path) : null
      if (presetRoute) return json(res, 200, await app.presetList(presetRoute[1])) // a read of the console's stored presets
      if (req.method === 'GET' && (path === '/dspcurve.js' || path === '/stripsetup.js')) {
        res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' })
        return res.end(await readFile(join(publicDir, path.slice(1))))
      }
      if (req.method === 'GET' && PAGES[path]) {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
        return res.end(await readFile(join(publicDir, PAGES[path])))
      }
      if (req.method === 'GET' && path === '/api/log') {
        const n = Number(new URL(req.url ?? '', 'http://x').searchParams.get('lines')) || 200
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
        return res.end(tailLog(n))
      }
      if (req.method === 'GET' && path === '/api/countdown') {
        const sh = room.show.state(), st = sh.steps[sh.index]
        const dur = st?.durationMin ? st.durationMin * 60000 : 0
        return json(res, 200, { now: Date.now(), show: sh.name, title: st?.title ?? '', message: st?.message ?? '', endsAt: dur && sh.started && sh.clockRunning ? sh.stepStartedAt + dur : null, closing: !!st?.stopAfter, style: room.countdownStyle.style })
      }
      if (req.method === 'GET' && path === '/api/presenter') {
        const sh = room.show.state(), st = sh.steps[sh.index], nx = sh.steps[sh.started ? sh.index + 1 : sh.index]
        const dur = st?.durationMin ? st.durationMin * 60000 : 0
        return json(res, 200, { now: Date.now(), show: sh.name, started: sh.started, title: st?.title ?? '', message: st?.message ?? '', index: sh.index, total: sh.steps.length, next: nx?.title ?? '', clockRunning: sh.clockRunning, stepStartedAt: sh.stepStartedAt, endsAt: dur && sh.started && sh.clockRunning ? sh.stepStartedAt + dur : null, stopAt: sh.stopAt })
      }
      if (req.method === 'GET' && path === '/api/status') return json(res, 200, app.status())
      if (req.method === 'GET' && path === '/api/room') return json(res, 200, { ...room.state(), control: access.canControl(req) })
      if (req.method === 'GET' && path === '/api/console') return json(res, 200, { ...consoleState(app.mixer), control: access.canControl(req) })
      if (req.method === 'GET' && path === '/api/obs/teststream') {
        let host = '127.0.0.1'
        try { const h = new URL(room.config.obs.url).hostname; if (h) host = h } catch { /* keep default */ }
        const r = await testConnect(host, 1935, 1200)
        return json(res, 200, { running: r.ok, canStart: room.testStream.canStart && !r.ok, canStop: room.testStream.managed, docker: process.env.ROOM_CONFIG === '/config/room.json' })
      }
      if (req.method === 'GET' && path === '/api/mixer/setup') {
        let d = room.config.dlz // the saved file wins, so the card shows what a restart will use
        try { if (roomPath) d = { ...d, ...JSON.parse(readFileSync(roomPath, 'utf8')).dlz } } catch { /* keep the running one */ }
        return json(res, 200, { makes: MIXER_MAKES.map((m) => ({ id: m.id, label: m.label, port: m.port, map: m.map ? { sections: m.map.sections, defaults: m.map.defaults } : null })), driver: d.driver, host: d.host, port: d.port, map: d.map ?? null, canSave: !!roomPath })
      }
      if (req.method === 'GET' && path === '/api/wireless/setup') return json(res, 200, { makes: WIRELESS_MAKES.map((m) => ({ id: m.id, label: m.label, port: m.port })), receivers: room.config.wireless.receivers, canSave: !!roomPath })
      if (req.method === 'GET' && path === '/api/cameras/setup') return json(res, 200, { makes: CAMERA_MAKES.map((m) => ({ id: m.id, label: m.label, port: m.port })), cameras: room.units.map((u) => u.def).map((c) => ({ id: c.id, label: c.label, obsSource: c.obsSource, driver: c.driver, host: c.host, port: c.port, username: c.username, hasPassword: !!c.password, presets: c.presets })), canSave: !!roomPath })
      if (req.method === 'GET' && path === '/api/devices') return json(res, 200, { devices: room.devices.list(), dante: room.config.dante, control: access.canControl(req) })
      if (req.method === 'GET' && path.startsWith('/api/camera/')) {
        if (!access.canControl(req)) return json(res, 403, { ok: false, reason: T('err.watch.camera') })
        let gm: RegExpExecArray | null
        const u = room.unit(url.searchParams.get('cam'))
        if (!u) return json(res, 404, { ok: false, reason: 'no such camera' })
        if (path === '/api/camera/live') return json(res, 200, await room.cameraLive(u))
        if (path === '/api/camera/groups') return json(res, 200, { groups: u.control.groups() })
        if (path === '/api/camera/limits') return json(res, 200, u.limits.state())
        if (path === '/api/camera/position') return json(res, 200, await u.control.position())
        if (path === '/api/camera/presets') { const c = await u.control.presetNames(); return json(res, 200, u.book.list(u.def.presets, Array.isArray(c) ? c : [])) }
        if ((gm = /^\/api\/camera\/preset\/(\d{1,3})\.jpg$/.exec(path))) {
          const img = u.book.snapshot(Number(gm[1]))
          if (!img) { res.statusCode = 404; return res.end() }
          res.setHeader('content-type', img.type); res.setHeader('cache-control', 'private, max-age=3600')
          return res.end(img.data)
        }
        if ((gm = /^\/api\/camera\/group\/([a-z0-9]{1,20})$/.exec(path))) return json(res, 200, await u.control.readGroup(gm[1]))
      }
      if (req.method === 'GET' && path === '/api/camera') {
        const u = room.unit(url.searchParams.get('cam'))
        if (!u) return json(res, 404, { ok: false, reason: 'no such camera' })
        const st = room.state()
        const me = st.cameras.find((c) => c.id === u?.id) ?? st.camera
        return json(res, 200, { ...st.camera, ...me, label: u?.def.label ?? st.camera.label, cameras: st.cameras, control: access.canControl(req) })
      }
      if (req.method === 'GET' && path === '/api/wireless') return json(res, 200, { ...room.state().wireless, control: access.canControl(req) })
      if (req.method === 'GET' && path === '/api/quiet') return json(res, 200, room.quiet.available ? { available: true, ...(await room.quiet.status()) } : { available: false })
      if (req.method === 'GET' && path === '/api/update') return json(res, 200, room.update.state())
      if (req.method === 'GET' && path === '/api/mode') return json(res, 200, { mode: room.mode.get(), dryRun: app.mixer.dryRun, rehearsal: room.show.rehearsal })
      if (req.method === 'GET' && path === '/api/showbar') {
        // what the control pages need to keep the show in reach
        const sh = room.show, i = sh.index, cur = sh.show.steps[i], n = sh.started ? i + 1 : i, nxt = sh.show.steps[n]
        const pf = nxt ? sh.preflight(nxt) : null
        return json(res, 200, { started: sh.started, index: i, total: sh.show.steps.length, title: cur?.title ?? '', nextTitle: nxt?.title ?? '', nextIndex: nxt ? n : null,
          red: pf?.light === 'red' ? pf.checks.filter((c) => c.result === 'fail').map((c) => c.label + (c.detail ? ': ' + c.detail : '')) : [],
          safe: !!sh.safeAt, safeLeft: sh.state().safeLeft.length, rehearsal: sh.rehearsal, endsAt: cur?.durationMin && sh.started && sh.clockRunning ? sh.stepStartedAt + cur.durationMin * 60000 : null, now: Date.now(), control: access.canControl(req) })
      }
      if (req.method === 'GET' && (path === '/api/show/export' || path === '/api/show/export/all')) {
        const all = path.endsWith('/all'), data = all ? room.show.exportAll() : room.show.exportCurrent()
        const base = (all ? 'cue-card-all-shows' : 'cue-card-' + (room.show.show.name || 'show')).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'cue-card-show'
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'content-disposition': `attachment; filename="${base}-${new Date().toISOString().slice(0, 10)}.json"`, 'cache-control': 'no-store' })
        return res.end(JSON.stringify(data, null, 2))
      }
      if (req.method === 'GET' && path === '/api/backup/export') {
        if (!backup) return json(res, 404, { ok: false, reason: 'backup is not available' })
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'content-disposition': `attachment; filename="cue-card-settings-${new Date().toISOString().slice(0, 10)}.json"`, 'cache-control': 'no-store' })
        return res.end(JSON.stringify(backup.export(room.version), null, 2))
      }
      if (req.method === 'GET' && path === '/api/obs/presentation/shot') return json(res, 200, await room.presentationShot())
      if (req.method === 'GET' && path === '/api/obs/presentation') return json(res, 200, await room.presentationState())
      if (req.method === 'GET' && path === '/api/obs/setup') {
        try { return json(res, 200, { ok: true, ...(await room.obsSetupCheck()) }) } catch (e) { return json(res, 200, { ok: false, reason: (e as Error).message }) }
      }
      if (req.method === 'GET' && path === '/api/show/runs') return json(res, 200, { ok: true, runs: room.recorder.list(), recording: room.recorder.current, enabled: room.recorder.enabled })
      { const m = /^\/api\/show\/runs\/([a-z0-9-]+)(\.csv)?$/.exec(path)
        if (req.method === 'GET' && m) {
          if (m[2]) { const c = room.recorder.csv(m[1]); if (c === null) return json(res, 404, { ok: false, reason: 'no such recording' }); res.setHeader('content-type', 'text/csv; charset=utf-8'); res.setHeader('content-disposition', `attachment; filename="${m[1]}.csv"`); return res.end(c) }
          const r = room.recorder.get(m[1]); return r ? json(res, 200, { ok: true, ...r }) : json(res, 404, { ok: false, reason: 'no such recording' })
        } }
      if (req.method === 'GET' && path === '/api/show/history') return json(res, 200, { ok: true, entries: room.history.list() })
      if (req.method === 'GET' && path.startsWith('/api/show/history/')) {
        const s = room.history.get(path.slice('/api/show/history/'.length))
        if (!s) return json(res, 404, { ok: false, reason: 'no such entry' })
        res.writeHead(200, { 'content-type': 'application/json', 'content-disposition': `attachment; filename="${s.name.replace(/[^A-Za-z0-9 _.-]/g, '').trim() || 'show'}.json"` })
        return res.end(JSON.stringify({ format: 'cue-card-show', version: 1, exportedAt: new Date().toISOString(), show: s }, null, 2))
      }
      if (req.method === 'GET' && path === '/api/screens') return json(res, 200, { ok: true, ...(await room.screensState()) })
      if (req.method === 'GET' && path.startsWith('/screen-image/')) {
        const img = room.screens.image(path.slice('/screen-image/'.length))
        if (!img) { res.writeHead(404); return res.end() }
        res.writeHead(200, { 'content-type': img.slice(5, img.indexOf(';')), 'cache-control': 'no-cache' })
        return res.end(Buffer.from(img.slice(img.indexOf(',') + 1), 'base64'))
      }
      if (req.method === 'GET' && path.startsWith('/screen-show/')) {
        const id = path.slice('/screen-show/'.length)
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' })
        return res.end(`<!doctype html><meta charset=utf-8><style>html,body{margin:0;height:100%;background:#000}img{width:100%;height:100%;object-fit:contain;display:block}</style><img src="/screen-image/${encodeURIComponent(id)}?v=${encodeURIComponent(String(url.searchParams.get('v') ?? ''))}">`)
      }
      if (req.method === 'GET' && path === '/api/obs/zoomfeed') return json(res, 200, { ok: true, ...(await room.zoomFeed()) })
      if (req.method === 'GET' && path === '/api/about') {
        const lan = Object.values(networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i!.address)
        return json(res, 200, {
          name: brandName(publicDir), version: room.version, node: process.version, platform: `${platform()} ${release()}`, host: hostname(),
          uptimeSec: Math.round(process.uptime()), startedAt: Date.now() - Math.round(process.uptime() * 1000), port, addresses: lan,
          docker: process.env.ROOM_CONFIG === '/config/room.json', packaged: isSea(), config: process.env.ROOM_CONFIG || '', build: process.env.BUILD_COMMIT || '',
        })
      }
      if (req.method === 'GET' && path === '/api/companion') return json(res, 200, tally(room.state()), { 'cache-control': 'no-store' })
      if (req.method === 'GET' && path === '/api/companion/plan') return json(res, 200, { pages: buildPlan(room.state() as any) })
      if (req.method === 'GET' && path === '/api/companion/export') {
        const u = new URL(req.url ?? '', 'http://x'), id = u.searchParams.get('page') ?? '', base = (u.searchParams.get('base') ?? '').trim()
        if (!/^https?:\/\/[^\s]+$/.test(base)) return json(res, 400, { ok: false, reason: 'give the address Companion uses to reach Cue Card, like http://192.168.1.20:8080' })
        const page = buildPlan(room.state() as any).find((p) => p.id === id)
        if (!page) return json(res, 404, { ok: false, reason: 'no such page' })
        res.writeHead(200, { 'content-type': 'application/json', 'content-disposition': `attachment; filename="cuecard-${id}.companionconfig"` })
        return res.end(JSON.stringify(toCompanionPage(page, base), null, 1))
      }
      if (req.method === 'GET' && path === '/api/whoami') return json(res, 200, { control: access.canControl(req), pinAvailable: access.pinAvailable(), via: access.via(req) })
      if (req.method === 'GET' && path === '/copy.json') {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        return res.end(await readFile(join(publicDir, 'copy.json')))
      }
      if (req.method === 'GET' && path === '/api/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' })
        res.write(`event: status\ndata: ${JSON.stringify(app.mixer.status)}\n\n`)
        res.write(`event: room\ndata: ${JSON.stringify(room.state())}\n\n`)
        clients.add(res)
        req.on('close', () => clients.delete(res))
        return
      }
      if (req.method !== 'POST') return json(res, 404, { error: 'not found' })

      // this computer always has control, so another web site open in its browser must not be able to press buttons
      if (fromOtherSite(req)) {
        console.warn(`[access] refused POST ${path}: sent by the web page ${String(req.headers.origin).slice(0, 80)}`)
        return json(res, 403, { ok: false, reason: 'refused: that request came from another web site' })
      }
      if (path === '/api/unlock') {
        const r = access.unlock(req, String((await body(req)).pin ?? ''))
        if (!r.ok) return json(res, 403, r)
        return json(res, 200, { ok: true }, { 'set-cookie': `dlz_ctl=${r.token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.round(access.ttlMs / 1000)}` })
      }
      if (path === '/api/lock') {
        access.lock(req)
        return json(res, 200, { ok: true }, { 'set-cookie': 'dlz_ctl=; Max-Age=0; Path=/' })
      }
      if (!access.canControl(req)) {
        console.warn(`[access] refused ${req.method} ${path} from ${req.socket.remoteAddress} (watch only). If this is Companion, add its address to control.allowFrom.`)
        return json(res, 403, { ok: false, reason: T('err.watch') })
      }

      if (path === '/api/devices/test') {
        const b = await body(req)
        return json(res, 200, await testConnect(String(b.host ?? '').trim(), Number(b.port)))
      }
      if (req.method === 'POST' && path === '/api/mixer') {
        if (!roomPath) return json(res, 200, { ok: false, reason: 'no room config file to save to' })
        const r = saveMixer(roomPath, await body(req), MIXER_MAKES)
        return json(res, 200, r.ok ? { ok: true, restartNeeded: true } : r)
      }
      if (req.method === 'POST' && path === '/api/cameras') {
        if (!roomPath) return json(res, 200, { ok: false, reason: 'no room config file to save to' })
        const r = saveCameras(roomPath, (await body(req, 60_000)).cameras, CAMERA_MAKES.map((m) => m.id))
        return json(res, 200, r.ok ? { ok: true, restartNeeded: true } : r)
      }
      if (req.method === 'POST' && path === '/api/wireless/receivers') {
        if (!roomPath) return json(res, 200, { ok: false, reason: 'no room config file to save to' })
        const r = saveReceivers(roomPath, (await body(req)).receivers, WIRELESS_MAKES.map((m) => m.id))
        return json(res, 200, r.ok ? { ok: true, restartNeeded: true } : r)
      }
      if (path === '/api/devices/save') {
        if (!roomPath) return json(res, 200, { ok: false, reason: 'no room config file to save to' })
        const b = await body(req)
        const r = saveAddresses(roomPath, {
          dlzHost: typeof b.dlzHost === 'string' ? b.dlzHost : undefined,
          dlzPort: b.dlzPort === undefined ? undefined : Number(b.dlzPort),
          obsUrl: typeof b.obsUrl === 'string' ? b.obsUrl : undefined,
          companionUrl: typeof b.companionUrl === 'string' ? b.companionUrl : undefined,
          cameraHost: typeof b.cameraHost === 'string' ? b.cameraHost : undefined,
          wirelessHosts: b.wirelessHosts && typeof b.wirelessHosts === 'object' && !Array.isArray(b.wirelessHosts) ? b.wirelessHosts : undefined,
          cameraPort: b.cameraPort === undefined ? undefined : Number(b.cameraPort),
        })
        return json(res, 200, r.ok ? { ok: true, restartNeeded: true } : r)
      }

      if (path.startsWith('/api/camera/')) {
        const u = room.unit(url.searchParams.get('cam'))
        if (!u) return json(res, 200, { ok: false, reason: 'no such camera' })
        const cam = u.control
        const dir = (v: unknown) => (v === -1 || v === 0 || v === 1 ? v : null)
        const bad = { ok: false, reason: 'direction must be -1, 0 or 1' }
        let cm: RegExpExecArray | null
        if (path === '/api/camera/move') { const b = await body(req); const p = dir(b.pan), t = dir(b.tilt); return json(res, 200, p === null || t === null ? bad : cam.move(p, t, b.speed)) }
        if (path === '/api/camera/analog') { const b = await body(req); return json(res, 200, cam.moveAnalog(Number(b.x), Number(b.y), Number(b.speed))) }
        if (path === '/api/camera/nudge') { const b = await body(req); return json(res, 200, await cam.nudge(Number(b.pan ?? 0), Number(b.tilt ?? 0))) }
        if (path === '/api/camera/limits') {
          const b = await body(req)
          if (typeof b.lock === 'boolean') { const r = u.limits.setLocked(b.lock); return json(res, 200, r.ok ? { ok: true, limits: u.limits.state() } : r) }
          if (b.clear === true) { const r = u.limits.clearAll(); return json(res, 200, r.ok ? { ok: true, limits: u.limits.state() } : r) }
          if (u.limits.isLocked) return json(res, 200, { ok: false, reason: 'the limits are locked: unlock them on the camera page to change them' })
          let v: number | null = b.value === null ? null : Number(b.value)
          if (b.value === 'here') {
            const p = await cam.position()
            if (!('pan' in p)) return json(res, 200, { ok: false, reason: 'camera position unknown: cannot set a limit here' })
            v = /^pan/.test(String(b.key)) ? p.pan : p.tilt
          }
          const r = u.limits.set(b.key, v)
          return json(res, 200, r.ok ? { ok: true, limits: u.limits.state() } : r)
        }
        if (path === '/api/camera/zoom') { const b = await body(req); const d = dir(b.dir); return json(res, 200, d === null ? bad : cam.zoom(d, b.speed)) }
        if (path === '/api/camera/focus') { const d = dir((await body(req)).dir); return json(res, 200, d === null ? bad : cam.focus(d)) }
        if ((cm = /^\/api\/camera\/autofocus\/(on|off)$/.exec(path))) return json(res, 200, cam.autoFocus(cm[1] === 'on'))
        if (path === '/api/camera/home') return json(res, 200, cam.home())
        if ((cm = /^\/api\/camera\/preset\/(\d{1,3})\/(name|snapshot|delete)$/.exec(path))) {
          const n = Number(cm[1])
          if (!Number.isInteger(n) || n < 1 || n > u.def.presets) return json(res, 200, { ok: false, reason: 'no such preset' })
          if (cm[2] === 'name') { const b = await body(req); return json(res, 200, u.book.setName(n, String(b.name ?? '')) ? { ok: true } : { ok: false, reason: 'could not save the name' }) }
          if (cm[2] === 'delete') return json(res, 200, u.book.clear(n) ? { ok: true } : { ok: false, reason: 'could not delete' })
          return json(res, 200, await room.snapshotPreset(n, u))
        }
        if (path === '/api/camera/goto') { const b = await body(req); return json(res, 200, await cam.goto({ pan: Number(b.pan), tilt: Number(b.tilt), zoom: Number(b.zoom) })) }
        if ((cm = /^\/api\/camera\/group\/([a-z0-9]{1,20})$/.exec(path))) {
          const b = await body(req)
          if (!b.values || typeof b.values !== 'object' || Array.isArray(b.values)) return json(res, 200, { ok: false, reason: 'values must be an object' })
          return json(res, 200, await cam.writeGroup(cm[1], b.values))
        }
        if ((cm = /^\/api\/camera\/preset\/(\d{1,3})\/(recall|save)$/.exec(path))) {
          const n = Number(cm[1])
          let r: { ok: boolean; reason?: string; dryRun?: boolean } & Record<string, unknown>
          if (cm[2] === 'recall') r = cam.recall(n)
          else {
            const b = await body(req)
            r = cam.save(n, b.confirm === true, b.name)
            if (r.ok) {
              if (typeof b.name === 'string') u.book.setName(n, b.name)
              const snap = await room.snapshotPreset(n, u)
              if (!snap.ok) r = { ...r, note: snap.reason }
            }
          }
          pushRoom()
          return json(res, 200, r)
        }
      }

      let m: RegExpExecArray | null
      if ((m = /^\/api\/wireless\/([a-z0-9_-]{1,20})\/(\d{1,3})\/gain\/(-?\d{1,3})$/i.exec(path))) { const r = room.wireless.gain(m[1], Number(m[2]), Number(m[3])); pushRoom(); return json(res, 200, r) }
      if ((m = /^\/api\/wireless\/([a-z0-9_-]{1,20})\/(\d{1,3})\/mute\/(on|off)$/i.exec(path))) { const r = room.wireless.mute(m[1], Number(m[2]), m[3] === 'on'); pushRoom(); return json(res, 200, r) }
      if (path === '/api/update/check') return json(res, 200, { ok: true, ...(await room.update.check()) })
      if (path === '/api/update/enabled') { room.update.setEnabled((await body(req)).on === true); return json(res, 200, { ok: true, ...room.update.state() }) }
      if ((m = /^\/api\/mode\/(simple|advanced)$/.exec(path))) { room.mode.set(m[1] as 'simple' | 'advanced'); pushRoom(); return json(res, 200, { ok: true, mode: room.mode.get() }) }
      if ((m = /^\/api\/auto\/(on|off)$/.exec(path))) return json(res, 200, app.setAuto(m[1] === 'on'))
      if ((m = /^\/api\/profile\/([a-z0-9_-]{1,40})$/i.exec(path))) return json(res, 200, await app.loadProfile(m[1]))
      if ((m = /^\/api\/release\/([a-z](?:\.\d)?)$/.exec(path))) {
        app.engine.release(m[1])
        return json(res, 200, { ok: true })
      }
      if ((m = /^\/api\/snapshot\/(.{1,64})$/.exec(path))) {
        // a snapshot load replaces the whole mixer state, so it is never one stray request: it needs ?confirm=1
        if (new URL(req.url ?? '', 'http://x').searchParams.get('confirm') !== '1') return json(res, 409, SNAP_CONFIRM)
        return json(res, 200, app.mixer.command('SNAP_LOAD', { name: decodeURIComponent(m[1]) }))
      }
      if (path === '/api/set') {
        const b = await body(req)
        const v = typeof b.value === 'string' && !/^-?\d/.test(b.value) ? b.value : Number(b.value)
        const r = app.manualSet(String(b.key), v)
        return json(res, 200, { ...r, dryRun: app.mixer.dryRun })
      }
      if (path === '/api/cmd') {
        const b = await body(req)
        const args = b.args && typeof b.args === 'object' && !Array.isArray(b.args) ? b.args : undefined
        if (b.cmd === 'SNAP_LOAD' && b.confirm !== true) return json(res, 409, SNAP_CONFIRM)
        // saving or renaming onto a name that exists replaces that snapshot: it needs a person's yes
        const target = b.cmd === 'SNAP_SAVE' ? args?.name : b.cmd === 'SNAP_RENAME' ? args?.newName : undefined
        if (typeof target === 'string' && app.mixer.snapshots.includes(target) && b.confirm !== true) return json(res, 409, { ok: false, needsConfirm: true, reason: `A snapshot called "${target}" already exists. Send it again with "confirm": true once a person has said replace.` })
        return json(res, 200, app.mixer.command(String(b.cmd), args))
      }
      if (path === '/api/preset/load') {
        // overwrites a strip's EQ / compressor / gate / de-esser settings, so it needs a person's yes (confirm), like a snapshot
        const b = await body(req)
        if (b.confirm !== true) return json(res, 409, { ok: false, needsConfirm: true, reason: 'Loading a preset replaces that strip\'s settings. Send it again with "confirm": true once a person has said yes.' })
        const r = await app.presetLoad(String(b.strip), String(b.type), String(b.name))
        return json(res, 200, { ...r, dryRun: app.mixer.dryRun })
      }
      if ((m = /^\/api\/pad\/([0-7])\/([0-5])$/.exec(path))) {
        // bank 0-7, pad 0-5 (the pad cue and Companion use 1-based numbers; this API is 0-based like /console)
        const target = { set: (k: string, v: number | string) => app.manualSet(k, v), command: (c: string, a?: Record<string, unknown>) => app.mixer.command(c, a) }
        const r = await triggerPad(Number(m[1]), Number(m[2]), target)
        return json(res, 200, { ...r, dryRun: app.mixer.dryRun })
      }
      if ((m = /^\/api\/mute\/(i\.[0-3])\/(on|off)$/.exec(path))) {
        const r = app.manualSet(`${m[1]}.mute`, m[2] === 'on' ? 1 : 0)
        pushRoom()
        return json(res, 200, { ...r, dryRun: app.mixer.dryRun })
      }
      if (path === '/api/cue/test') return json(res, 200, await room.show.testCue(String((await body(req)).line ?? '')))
      if (path === '/api/show/next' || path === '/api/show/back') {
        // A page says which step it was looking at. If another screen (or a Stream Deck key) has moved on since,
        // a second press would skip a step, so it is refused. Callers that send nothing (Companion) are not checked.
        const b = await body(req).catch(() => ({}))
        if (Number.isInteger(b.from) && (b.from !== room.show.index || b.started !== room.show.started)) return json(res, 200, { ok: false, reason: 'The show already moved. Check the current step, then press again.' })
        return json(res, 200, await (path === '/api/show/next' ? room.show.next() : room.show.back()))
      }
      if (path === '/api/show/send-failed') {
        // same guard as Next: the page says which run of which step it is looking at
        const b = await body(req).catch(() => ({}))
        if (Number.isInteger(b.from) && (b.from !== room.show.index || b.at !== room.show.stepStartedAt)) return json(res, 200, { ok: false, reason: 'The show already moved. Check the current step.' })
        return json(res, 200, await room.show.sendFailed())
      }
      if (path === '/api/safe/unmute') return json(res, 200, room.show.unmuteSafe())
      if (path === '/api/show/reset') { room.show.reset(); return json(res, 200, { ok: true }) }
      if ((m = /^\/api\/show\/goto\/(\d{1,3})$/.exec(path))) {
        // A key made for an older layout carries a stamp of the step it meant; refuse (red key) rather than jump somewhere else
        const v = new URL(req.url ?? '', 'http://x').searchParams.get('v'), step = room.state().show.steps[Number(m[1])]
        if (v && (!step || stepStamp(step) !== v)) return json(res, 409, { ok: false, reason: 'The show has changed since this Stream Deck page was made. Download the page again from Setup > Stream Deck.' })
        return json(res, 200, await room.show.goTo(Number(m[1])))
      }
      if ((m = /^\/api\/show\/rehearsal\/(on|off)$/.exec(path))) {
        room.show.setRehearsal(m[1] === 'on')
        return json(res, 200, { ok: true })
      }
      if ((m = /^\/api\/show\/template\/([a-z0-9_-]{1,40})$/i.exec(path))) {
        room.show.loadTemplate(m[1])
        return json(res, 200, { ok: true })
      }
      if (req.method === 'POST' && (path === '/api/backup/check' || path === '/api/backup/restore')) {
        if (!backup) return json(res, 200, { ok: false, reason: 'backup is not available', restored: [], skipped: [] })
        let b: unknown; try { b = await body(req, 6_000_000) } catch (e) { return json(res, 200, { ok: false, reason: (e as Error).message, restored: [], skipped: [] }) }
        return json(res, 200, path.endsWith('/check') ? backup.describe(b) : backup.restore(b))
      }
      if (req.method === 'POST' && path === '/api/show/import') {
        let b: unknown; try { b = await body(req, 3_000_000) } catch (e) { return json(res, 200, { ok: false, reason: (e as Error).message, imported: [], replaced: [], skipped: [] }) }
        const r = room.show.importShows(b); pushRoom(); return json(res, 200, r)
      }
      if (path === '/api/show/saveas') {
        const b = await body(req)
        try { return json(res, 200, room.show.saveAs(b.show as never, String(b.name ?? ''))) } catch (e) { return json(res, 200, { ok: false, reason: (e as Error).message }) }
      }
      if ((m = /^\/api\/show\/saved\/([a-z0-9_-]{1,40})$/i.exec(path))) {
        try { room.show.loadSaved(m[1]); return json(res, 200, { ok: true }) } catch (e) { return json(res, 200, { ok: false, reason: (e as Error).message }) }
      }
      if (path === '/api/countdown/style') { const b = await body(req); return json(res, 200, { ok: true, style: b.reset === true ? room.countdownStyle.reset() : room.countdownStyle.set(b.style) }) }
      if (path === '/api/show/start-clock') { room.show.startClock(); return json(res, 200, { ok: true }) }
      if (path === '/api/show/cancel-stop') { room.show.cancelStop(); return json(res, 200, { ok: true }) }
      if (path === '/api/show/save') {
        room.show.setShow(await body(req))
        room.history.record('edited', room.show.show)
        return json(res, 200, { ok: true })
      }
      if (path === '/api/show/history/restore') {
        const s = room.history.get(String((await body(req)).id ?? ''))
        if (!s) return json(res, 200, { ok: false, reason: 'that entry is gone' })
        room.history.record('edited', room.show.show)
        room.show.setShow(s)
        room.history.record('restored', room.show.show)
        return json(res, 200, { ok: true, name: s.name })
      }
      if ((m = /^\/api\/assist\/(duck|zoom)\/(on|off)$/.exec(path))) { const r = app.setAssist(m[1] as 'duck' | 'zoom', m[2] === 'on'); pushRoom(); return json(res, 200, r) }
      if (path === '/api/loudness/reset') { room.loudness.reset(); pushRoom(); return json(res, 200, { ok: true }) }
      if (path === '/api/miccheck/start') { const r = room.startMicCheck(); pushRoom(); return json(res, 200, r) }
      if (path === '/api/miccheck/listen') { room.micCheck.listen(Date.now()); pushRoom(); return json(res, 200, { ok: true }) }
      if (path === '/api/miccheck/next') { room.micCheck.goTo(room.micCheck.index + 1); pushRoom(); return json(res, 200, { ok: true }) }
      if ((m = /^\/api\/miccheck\/goto\/(\d)$/.exec(path))) { room.micCheck.goTo(Number(m[1])); pushRoom(); return json(res, 200, { ok: true }) }
      if (path === '/api/miccheck/stop') { room.micCheck.stop(); pushRoom(); return json(res, 200, { ok: true }) }
      if ((m = /^\/api\/miccheck\/apply\/(i\.[0-3])$/.exec(path))) { const r = room.applyMicGain(m[1]); pushRoom(); return json(res, 200, { ...r, dryRun: app.mixer.dryRun }) }
      if (path === '/api/presenters/save' || path === '/api/presenters/load') {
        const b = await body(req)
        const name = String(b.name ?? ''), ch = String(b.ch ?? '')
        if (path.endsWith('save')) {
          if (app.mixer.status !== 'ready') return json(res, 200, { ok: false, reason: 'mixer not connected' })
          // let any knob change from the last moment reach the mixer and come back before reading
          await new Promise((r) => setTimeout(r, 400))
          const r = room.presenters.save(name, ch, (k) => app.mixer.num(k))
          pushRoom()
          return json(res, 200, r)
        }
        if (app.mixer.status !== 'ready') return json(res, 200, { ok: false, reason: 'mixer not connected' })
        return json(res, 200, { ...room.presenters.load(name, ch, (k, v) => app.manualSet(k, v)), dryRun: app.mixer.dryRun })
      }
      if (req.method === 'POST' && path === '/api/obs/setup/fix') {
        try { const host = String(req.headers.host || 'localhost:8080'); return json(res, 200, await room.obsSetupFix('http://' + host)) } catch (e) { return json(res, 200, { ok: false, created: [], failed: [(e as Error).message] }) }
      }
      if (req.method === 'POST' && path === '/api/obs/zoomfeed') {
        if (!roomPath) return json(res, 200, { ok: false, reason: 'no room config file to save to' })
        const b = (await body(req, 10_000)) as { scene?: unknown; source?: unknown }
        const scene = typeof b.scene === 'string' ? b.scene.trim().slice(0, 120) : '', source = typeof b.source === 'string' ? b.source.trim().slice(0, 120) : ''
        const w = saveZoomFeed(roomPath, { scene, source })
        if (!w.ok) return json(res, 200, w)
        room.applyZoomFeed(scene, source); pushRoom()
        return json(res, 200, { ok: true, ...(await room.zoomFeed()) })
      }
      if (req.method === 'POST' && path === '/api/screens/released') {
        const b = (await body(req, 1_000)) as { monitors?: unknown }
        room.screensReleased(Array.isArray(b.monitors) ? b.monitors.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 16) : undefined)
        return json(res, 200, { ok: true })
      }
      if (req.method === 'POST' && path === '/api/screens/identify') return json(res, 200, await room.identifyScreens())
      if (req.method === 'POST' && path === '/api/screens/layout') {
        const b = (await body(req, 2_500_000)) as { name?: unknown; monitors?: unknown; image?: unknown }
        const ns = Array.isArray(b.monitors) ? [...new Set(b.monitors.map(Number))].filter((n) => Number.isInteger(n) && n >= 0 && n <= 16) : []
        const image = b.image === null ? null : typeof b.image === 'string' ? b.image : undefined
        const r = await room.saveScreenLayout(b.name, ns, image)
        return json(res, 200, r.ok ? { ok: true, id: r.layout.id } : r)
      }
      if (req.method === 'POST' && path === '/api/screens/layout/delete') return json(res, 200, { ok: room.screens.remove(String((await body(req)).id ?? '')) })
      if (req.method === 'POST' && path === '/api/screens/apply') return json(res, 200, await room.applyScreenLayout(String((await body(req)).id ?? ''), 'http://' + String(req.headers.host || 'localhost:8080')))
      if (req.method === 'POST' && path === '/api/obs/presenter-screen') {
        const b = (await body(req, 1_000)) as { monitor?: unknown; what?: unknown }
        const n = Number(b.monitor)
        if (!Number.isInteger(n) || n < 0 || n > 15) return json(res, 200, { ok: false, reason: 'choose a screen' })
        const r = b.what === 'video' ? await room.obsProjector(n) : await room.presenterTimer(n, 'http://' + String(req.headers.host || 'localhost:8080'))
        pushRoom(); return json(res, 200, r)
      }
      if (req.method === 'POST' && path === '/api/obs/projector') {
        const b = (await body(req, 1_000)) as { monitors?: unknown }
        const ns = Array.isArray(b.monitors) ? [...new Set(b.monitors.map(Number))] : []
        if (!ns.length || ns.length > 8 || ns.some((n) => !Number.isInteger(n) || n < 0 || n > 16)) return json(res, 200, { ok: false, reason: 'pick at least one monitor' })
        const failed: string[] = []
        let already = 0
        for (const n of ns) { const r = await room.obsProjector(n); if (!r.ok) failed.push(`monitor ${n + 1}: ${r.reason}`); else if (r.already) already++ }
        return json(res, 200, failed.length ? { ok: false, reason: failed.join('; ') } : { ok: true, opened: ns.length - already, already })
      }
      if (req.method === 'POST' && path === '/api/obs/teststream/start') return json(res, 200, room.testStream.start())
      if (req.method === 'POST' && path === '/api/obs/teststream/stop') return json(res, 200, room.testStream.stop())
      if (req.method === 'POST' && path === '/api/obs/teststream/use') return json(res, 200, await room.setStream('rtmp://localhost:1935/live', 'test'))
      if (req.method === 'POST' && path === '/api/obs/stream') {
        const b = (await body(req, 10_000)) as { server?: unknown; key?: unknown }
        const server = typeof b.server === 'string' ? b.server.trim() : '', key = typeof b.key === 'string' ? b.key : ''
        if (!/^(rtmps?|srt):\/\/[^\s]{3,300}$/i.test(server)) return json(res, 200, { ok: false, reason: 'the server must start with rtmp://, rtmps:// or srt://' })
        return json(res, 200, await room.setStream(server, key))
      }
      if (path === '/api/show/recording') {
        const on = (await body(req, 1_000)).on === true
        const saved = room.recorder.setEnabled(on)
        if (on && room.show.started && !room.recorder.current) { room.recorder.begin(room.show.show, room.show.rehearsal); room.recorder.event('mark', { text: 'recording switched on during the show' }) }
        return json(res, 200, { ok: true, enabled: room.recorder.enabled, active: !!room.recorder.current, saved })
      }
      if (path === '/api/show/mark') { const t = String((await body(req, 2_000)).text ?? '').trim().slice(0, 200); if (!t) return json(res, 200, { ok: false, reason: 'write a note first' }); if (!room.recorder.current) return json(res, 200, { ok: false, reason: room.recorder.enabled ? 'no show is running yet (start the show first)' : 'recording is off: switch Record on first' }); room.recorder.event('mark', { text: t }); return json(res, 200, { ok: true }) }
      { const m = /^\/api\/show\/runs\/([a-z0-9-]+)\/delete$/.exec(path); if (m) return json(res, 200, room.recorder.remove(m[1]) ? { ok: true } : { ok: false, reason: 'cannot delete that recording' }) }
      if (path === '/api/safe/resume') return json(res, 200, { ok: true, fired: await room.show.resume() })
      if (path === '/api/safe' || path === '/api/panic') return json(res, 200, { ok: true, fired: await room.show.safe() })
      if (path === '/api/outputs/stop-all') {
        if (!room.show.rehearsal) room.show.endRun() // or a cue still waiting fires after the show has ended
        const r = await room.stopAllOutputs()
        room.recorder.end(room.show.rehearsal ? 'End show (rehearsal)' : 'End show')
        const screens = room.closer.autoClose && !room.show.rehearsal ? await room.closeRoomScreens() : undefined
        pushRoom(); return json(res, 200, { ...r, screens })
      }
      if (path === '/api/obs/presentation/prepare') { const b = await body(req); return json(res, 200, await room.presentationPrepare(String(b.type) as 'slides')) }
      if (path === '/api/obs/presentation/use') { const b = await body(req); return json(res, 200, await room.presentationUse(String(b.type) as 'slides', String(b.value ?? ''))) }
      { const m2 = /^\/api\/output\/([\w-]+)\/dismiss$/.exec(path); if (m2) { room.dismissOutputTrouble(m2[1]); pushRoom(); return json(res, 200, { ok: true }) } }
      if (path === '/api/obs/desktop-audio/mute') return json(res, 200, await room.muteDesktopAudio())
      if (path === '/api/quiet') { const on = (await body(req)).on === true; return json(res, 200, await room.quiet.set(on)) }
      if (path === '/api/screens/close-all') { const r = await room.closeRoomScreens(); pushRoom(); return json(res, 200, r) }
      if (path === '/api/screens/auto-close') { room.closer.setAutoClose((await body(req)).on === true); return json(res, 200, { ok: true, autoClose: room.closer.autoClose }) }
      if ((m = /^\/api\/output\/([a-z0-9_-]{1,40})\/(start|stop)$/i.exec(path))) {
        const r = await room.outputs(m[1], m[2] === 'start')
        pushRoom()
        return json(res, 200, r)
      }
      return json(res, 404, { error: 'not found' })
    } catch (e) {
      return json(res, 400, { error: String((e as Error).message ?? e) })
    }
  }))
  server.on('close', () => { clearInterval(previewTimer); clearInterval(checkTimer) })
  server.on('error', (e: NodeJS.ErrnoException) => {
    if (e.code !== 'EADDRINUSE' && e.code !== 'EACCES') throw e
    void portBusyMessage(port, e.code).then(({ text, running }) => {
      console.error(`\n${text}\n`)
      appendLog(`${new Date().toISOString()} ${text}`)
      // double-clicked a second time: show the copy that is already running (same version only)
      if (running === room.version && isSea() && process.env.CUECARD_OPEN !== '0') openBrowser(`http://localhost:${port}/`)
      setTimeout(() => process.exit(1), 200)
    })
  })
  server.listen(port, host)
  return server
}
