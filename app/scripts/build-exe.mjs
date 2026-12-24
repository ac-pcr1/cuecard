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
writeFileSync(join(out, 'README.txt'), `Cue Card ${pkg.version}\r\n\r\n1. Double-click ${win ? 'start.bat' : 'cuecard'}. It opens http://localhost:8080 in your browser.\r\n   ${win ? 'start-app-window.bat starts it and opens it in its own window instead (close the minimised "Cue Card server" window to stop, or run stop-cuecard.bat).' : ''}\r\n2. To install it like an app: in Edge or Chrome, menu > Install Cue Card.\r\n3. Setup page: set the OBS, mixer and camera addresses.\r\n\r\nSettings and shows are saved in the folders next to the program. To update, unzip a newer version over the old one but keep room.json, shows, presenters and state.\r\n\r\nOptional settings (set before starting; there are no command-line arguments): OBS_URL, OBS_PASSWORD, CONTROL_PIN, HTTP_PORT, HTTP_HOST, DLZ_HOST, DLZ_DRY_RUN, CAMERA_DRY_RUN, WIRELESS_DRY_RUN, CUECARD_OPEN=0 (do not open the browser). In start.bat, remove the "rem" in front of a line to use it. The full list is in Help > Options and flags.\r\n\r\nTest stream server: test-stream\\start-test-stream.bat, or the Start button in Setup.\r\n`)
// exit 0: nothing answers on the port; 10: this version is already running; 11: a different version is
const probe = `powershell -NoProfile -Command "try { $a = Invoke-RestMethod http://127.0.0.1:%HTTP_PORT%/api/about -TimeoutSec 2 } catch { exit 0 }; if ($a.version -eq '${pkg.version}') { exit 10 } elseif ($a.version) { exit 11 }; exit 0"`
if (win) writeFileSync(join(out, 'start-app-window.bat'), [
  '@echo off',
  'cd /d "%~dp0"',
  'rem Starts the Cue Card server (in a minimised window named "Cue Card server") and opens the page in its own',
  'rem borderless app window (Edge, or Chrome if Edge is missing). Add --start-fullscreen after --app=... for the',
  'rem control-surface display. To stop Cue Card, close the "Cue Card server" window or run stop-cuecard.bat.',
  'rem set OBS_URL=ws://127.0.0.1:4455',
  'rem set OBS_PASSWORD=',
  'rem set CONTROL_PIN=',
  'rem set DLZ_DRY_RUN=0',
  'if "%HTTP_PORT%"=="" set HTTP_PORT=8080',
  'set CUECARD_OPEN=0',
  probe,
  'if errorlevel 11 goto other',
  'if errorlevel 10 goto open',
  'start "Cue Card server" /min cmd /k cuecard.exe',
  'rem wait (up to 30 s) until the server answers, then open the window',
  'powershell -NoProfile -Command "for ($i=0; $i -lt 30; $i++) { try { Invoke-RestMethod http://127.0.0.1:%HTTP_PORT%/api/about -TimeoutSec 1 | Out-Null; exit 0 } catch { Start-Sleep 1 } }; exit 1"',
  'if errorlevel 1 goto failed',
  ':open',
  'set "APP=msedge"',
  'if not exist "%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe" if not exist "%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe" set "APP=chrome"',
  'start "" %APP% --app=http://localhost:%HTTP_PORT%',
  'exit /b 0',
  ':other',
  `echo A different version of Cue Card is still running on port %HTTP_PORT%. This folder is ${pkg.version}.`,
  'echo Close its "Cue Card server" window (or run stop-cuecard.bat), then start this again.',
  'pause',
  'exit /b 1',
  ':failed',
  'echo Cue Card did not start. The reason is in the "Cue Card server" window on the taskbar.',
  'pause',
  'exit /b 1',
  '',
].join('\r\n'))
if (win) writeFileSync(join(out, 'stop-cuecard.bat'), '@echo off\r\nrem Stops every running copy of the packaged Cue Card. Touches nothing else.\r\ntaskkill /IM cuecard.exe /F\r\npause\r\n')
if (win) writeFileSync(join(out, 'start.bat'), `@echo off\r\ncd /d "%~dp0"\r\nrem set OBS_URL=ws://127.0.0.1:4455\r\nrem set OBS_PASSWORD=\r\nrem set CONTROL_PIN=\r\nrem set DLZ_DRY_RUN=0\r\ncuecard.exe\r\npause\r\n`)
console.log('built', out)
