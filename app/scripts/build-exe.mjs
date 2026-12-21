// Builds a single-file Cue Card program (Node "single executable") plus the folders it reads,
// into app/exe/cuecard-<version>-<platform>/ and a zip next to it.
// Run from app/ after `npm ci && npm run build`:  node scripts/build-exe.mjs
import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { cpSync, copyFileSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
const win = process.platform === 'win32'
const name = `cuecard-${pkg.version}-${win ? 'windows' : process.platform}`
const out = join('exe', name)
rmSync('exe', { recursive: true, force: true })
mkdirSync(out, { recursive: true })

// 1. one JavaScript file with the dependencies inside
await build({ entryPoints: ['dist/src/main.js'], bundle: true, platform: 'node', format: 'cjs', target: 'node22', outfile: 'exe/main.cjs', logLevel: 'warning', define: { 'import.meta.url': '"file:///unused"' } })

// 2. a Node program with that file inside
writeFileSync('exe/sea-config.json', JSON.stringify({ main: 'exe/main.cjs', output: 'exe/sea.blob', disableExperimentalSEAWarning: true }))
execFileSync(process.execPath, ['--experimental-sea-config', 'exe/sea-config.json'], { stdio: 'inherit' })
const exe = join(out, win ? 'cuecard.exe' : 'cuecard')
copyFileSync(process.execPath, exe)
execFileSync(process.execPath, [join('node_modules', 'postject', 'dist', 'cli.js'), exe, 'NODE_SEA_BLOB', 'exe/sea.blob', '--sentinel-fuse', 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2'], { stdio: 'inherit' })

// 3. the folders it reads, next to it
for (const d of ['public', 'profiles', 'shows']) cpSync(d, join(out, d), { recursive: true })
mkdirSync(join(out, 'presenters'), { recursive: true }); mkdirSync(join(out, 'state'), { recursive: true })
copyFileSync('package.json', join(out, 'package.json'))
copyFileSync('scripts/close-room-screens.ps1', join(out, 'close-room-screens.ps1'))
copyFileSync('scripts/quiet-mode.ps1', join(out, 'quiet-mode.ps1'))
copyFileSync('room.kgo.json', join(out, 'room.json'))
writeFileSync(join(out, 'README.txt'), `Cue Card ${pkg.version}\r\n\r\n1. Double-click ${win ? 'start.bat' : 'cuecard'}. It opens http://localhost:8080 in your browser.\r\n   ${win ? 'start-app-window.bat opens it in its own window instead.' : ''}\r\n2. To install it like an app: in Edge or Chrome, menu > Install Cue Card.\r\n3. Devices page: set the OBS, mixer and camera addresses.\r\n\r\nSettings and shows are saved in the folders next to the program. To update, unzip a newer version over the old one but keep room.json, shows, presenters and state.\r\n\r\nOptional settings (set before starting; there are no command-line arguments): OBS_URL, OBS_PASSWORD, CONTROL_PIN, HTTP_PORT, HTTP_HOST, DLZ_HOST, DLZ_DRY_RUN, CAMERA_DRY_RUN, WIRELESS_DRY_RUN, CUECARD_OPEN=0 (do not open the browser). In start.bat, remove the "rem" in front of a line to use it. The full list is in Help > Options and flags.\r\n\r\nTest stream server: test-stream\\start-test-stream.bat, or the Start button in Devices.\r\n`)
if (win) writeFileSync(join(out, 'start-app-window.bat'), `@echo off\r\ncd /d "%~dp0"\r\nrem Opens Cue Card in its own borderless window (Edge). Add --start-fullscreen after --app=... for the control-surface display.\r\nset CUECARD_OPEN=0\r\nstart "" cmd /c "timeout /t 3 >nul & start msedge --app=http://localhost:8080"\r\ncuecard.exe\r\npause\r\n`)
if (win) writeFileSync(join(out, 'start.bat'), `@echo off\r\ncd /d "%~dp0"\r\nrem set OBS_URL=ws://127.0.0.1:4455\r\nrem set OBS_PASSWORD=\r\nrem set CONTROL_PIN=\r\nrem set DLZ_DRY_RUN=0\r\ncuecard.exe\r\npause\r\n`)
console.log('built', out)
