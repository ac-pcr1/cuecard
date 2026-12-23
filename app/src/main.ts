/**
 * DLZ room control: auto-mix for the Mackie DLZ Creator, OBS outputs and previews,
 * run of show, and a LAN operator page.
 *
 *   DLZ_HOST=192.168.10.50 node dist/src/main.js
 *
 * Env:
 *   DLZ_HOST       mixer IP (or dlz.host in room.json; with neither, the app starts and /devices says so)
 *   DLZ_PORT       default 80
 *   DLZ_DRY_RUN    default 1: compute and log mixer writes, never send them. Set 0 only after the probe.
 *   DLZ_PROFILE    profile to load at start (profiles/<name>.json), default "default"
 *   HTTP_PORT      web page / API port, default 8080
 *   HTTP_HOST      bind address, default 0.0.0.0 (all interfaces, so phones and tablets on the LAN can watch)
 *   ROOM_CONFIG    room config file, default room.json
 *   OBS_URL, OBS_PASSWORD, COMPANION_URL   override room.json
 *   CONTROL_PIN    turn on control from other devices with this PIN (4+ characters)
 */
import { existsSync, readFileSync } from 'node:fs'
import { DEMO, RESET_EXIT, superviseDemo, startIdleReset } from './demo.js'
import { fileURLToPath } from 'node:url'
import { isSea } from 'node:sea'
import { ScreenCloser } from './screenclose.js'
import { QuietMode } from './quiet.js'
import { TestStream } from './teststream.js'
import { spawn } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { networkInterfaces } from 'node:os'
import { App, startupProfile } from './app.js'
import { withSource } from './writesource.js'
import { startHttp } from './server/http.js'
import { Access } from './server/access.js'
import { loadRoom } from './room/config.js'
import { Room } from './room/room.js'
import { brandName } from './brand.js'
import { SettingsBackup } from './room/backup.js'
import { initLogFile, appendLog } from './logfile.js'

// Packaged executable: the folders (public, shows, profiles, ...) sit next to the .exe, or in CUECARD_HOME.
const root = isSea() ? (process.env.CUECARD_HOME ?? dirname(process.execPath)) : join(dirname(fileURLToPath(import.meta.url)), '..', '..')
/** Starts the simulators the demo talks to (fake OBS, mixer, camera and two receivers) and lets their writes through. */
function startDemoSims() {
  process.env.DLZ_DRY_RUN = '0'; process.env.CAMERA_DRY_RUN = '0'; process.env.WIRELESS_DRY_RUN = '0'
  process.env.SIM_HOST = '127.0.0.1' // only the app's own port may be visible outside, or the host can route visitors to a simulator
  const dir = [process.env.DEMO_SIM_DIR, '/sim', join(root, '..', 'sim')].find((d) => d && existsSync(join(d, 'fake-obs.mjs')))
  if (!dir) { console.error('DEMO=1 but the simulators were not found (set DEMO_SIM_DIR)'); return }
  const kids = [['fake-obs.mjs'], ['fake-dlz.mjs', '--port', '8089', '--talkers', '2', '--zoom', '--quiet'], ['fake-bolin-http.mjs', '--port', '8081'], ['fake-shure.mjs', '--port', '2202'], ['fake-shure.mjs', '--port', '2203']]
    .map((a) => spawn(process.execPath, a, { cwd: dir, stdio: 'ignore' }))
  process.on('exit', () => { for (const k of kids) k.kill() })
  for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, () => process.exit(0))
  console.log(`demo: simulators started from ${dir}`)
}
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version as string
initLogFile(join(root, 'state', 'app.log'))
const log = (msg: string) => { const line = `${new Date().toISOString()} ${msg}`; console.log(line); appendLog(line) }
const dryRun = process.env.DLZ_DRY_RUN !== '0' && process.env.DEMO !== '1' // the demo only talks to its own simulators
const profilesDir = join(root, 'profiles')
const roomPath = resolve(process.env.ROOM_CONFIG ?? join(root, 'room.json'))
// DEMO=1: public demo against the built-in simulators. Anyone may control; settings and network tools are locked (see http.ts).
// The simulators start from here (not from the container entrypoint), so it works however the host launches the program.
const demo = DEMO
if (demo && !process.env.DEMO_CHILD) superviseDemo(root, roomPath) // never returns: runs the program below as a child and restarts it on reset
if (demo) { startDemoSims(); startIdleReset(() => process.exit(RESET_EXIT)) }
const config = loadRoom(roomPath)
if (demo) config.control = { ...config.control, open: true }
const host = config.dlz.host
const app = new App({ host, port: config.dlz.port, driver: config.dlz.driver, map: config.dlz.map, dryRun, profilesDir })
const room = new Room(app, config, profilesDir, join(root, 'shows'), log)
room.version = version
room.update.start(version)
room.closer = new ScreenCloser(join(root, 'state', 'screen-close.json'), [join(root, 'close-room-screens.ps1'), join(root, 'scripts', 'close-room-screens.ps1')])
room.quiet = new QuietMode([join(root, 'quiet-mode.ps1'), join(root, 'scripts', 'quiet-mode.ps1')])
room.testStream = new TestStream([join(root, 'test-stream', 'mediamtx.exe'), join(root, 'mediamtx.exe')])
const access = new Access(config.control, join(root, 'state', 'unlock.json'))

app.start()
room.start()
// no profile is written on start unless DLZ_PROFILE names one: it would move faders and turn AutoMix on
const bootProfile = startupProfile(process.env)
if (bootProfile) app.mixer.once('ready', () => {
  withSource('startup', () => app.loadProfile(bootProfile)).catch((e) => console.error('profile:', e.message))
})
else log('no mix profile written at start (set DLZ_PROFILE to apply one; load one from the page when wanted)')
const httpPort = Number(process.env.HTTP_PORT ?? 8080)
const httpHost = process.env.HTTP_HOST ?? '0.0.0.0'
startHttp(app, room, access, httpPort, httpHost, join(root, 'public'), roomPath, new SettingsBackup({ roomPath, profilesDir, presentersDir: join(root, 'presenters'), stateDir: join(root, 'state') }))

const lan = Object.values(networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i!.address)
log(`mixer ${host ? `${host}:${config.dlz.port}` : 'not configured (set it on /devices)'} ${dryRun ? '(DRY RUN: no writes reach the mixer)' : '(LIVE)'}; OBS ${config.obs.url}; Companion ${config.companion.url || 'not set'}`)
log(`${brandName(join(root, 'public'))} ${version}`)
log(`operator page: http://localhost:${httpPort}/  (this machine: control)`)
for (const a of httpHost === '0.0.0.0' ? lan : [httpHost]) log(`other devices: http://${a}:${httpPort}/  (${config.control.remote ? 'watch only; unlock with PIN' : 'watch only'})`)

// Packaged program: open the operator page in the default browser. CUECARD_OPEN=0 turns it off (start-app-window.bat does).
if (isSea() && process.env.CUECARD_OPEN !== '0') {
  const url = `http://localhost:${httpPort}/`
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]]
  setTimeout(() => { try { const c = spawn(cmd, args, { detached: true, stdio: 'ignore' }); c.on('error', () => {}); c.unref() } catch { /* no browser available */ } }, 1200)
}

const shutdown = () => {
  room.testStream.stop()
  room.stop()
  app.stop()
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
