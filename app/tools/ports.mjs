#!/usr/bin/env node
/**
 * Who is holding the room-control ports, and stop the ones that are ours.
 *
 *   node tools/ports.mjs                 list the known ports and what holds each
 *   node tools/ports.mjs --clean         stop this app's and the sim's leftover processes on them
 *   node tools/ports.mjs --clean --any-node --port 3000
 *                                        also stop any other Node.js process on the listed ports
 *   npm run ports  /  npm run ports:clean (from the app folder)
 *
 * Known ports: 8080 (app, or HTTP_PORT), 8089 (fake DLZ), 4455 (fake OBS / real OBS),
 * 8081 (fake Bolin), 2202 and 2203 (fake Shure).
 * Add more with --port N (repeatable).
 *
 * What it will stop: only Node.js processes whose command line is this app (dist/src/main.js),
 * the fake DLZ, the fake OBS, the probe or the app's test run. With --any-node, any Node.js process
 * on a listed port. It never stops anything else (OBS, a browser, a system service); it lists those
 * so you can decide. Windows uses netstat + PowerShell + taskkill; macOS lsof; Linux /proc.
 *
 * Also used by the app and the sim to say what holds a port when they can't start.
 */
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, readlinkSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const KNOWN_PORTS = [
  { port: Number(process.env.HTTP_PORT) || 8080, what: 'room-control app (operator page)' },
  { port: 8089, what: 'fake DLZ (sim)' },
  { port: 4455, what: 'OBS websocket (fake OBS, or real OBS)' },
  { port: 8081, what: 'fake Bolin camera (sim)' },
  { port: 2202, what: 'fake Shure receiver 1 (sim)' },
  { port: 2203, what: 'fake Shure receiver 2 (sim)' },
]

const OURS = [
  { re: /dist[\\/]+src[\\/]+main\.js/i, what: 'room-control app' },
  { re: /fake-dlz\.mjs/i, what: 'fake DLZ' },
  { re: /fake-obs\.mjs/i, what: 'fake OBS' },
  { re: /fake-bolin(-http)?\.mjs/i, what: 'fake Bolin' },
  { re: /fake-shure\.mjs/i, what: 'fake Shure' },
  { re: /dlz-probe\.mjs/i, what: 'DLZ probe' },
  { re: /dist[\\/]+test[\\/]/i, what: 'app test run' },
]

const isNode = (name = '', cmd = '') => /^node(\.exe)?$/i.test(name) || /(^|[\\/"\s])node(\.exe)?"?(\s|$)/i.test(cmd)

/** Which known process of ours this is, or null. */
export function ours(p) {
  if (!p || !isNode(p.name, p.cmd)) return null
  return OURS.find((o) => o.re.test(p.cmd))?.what ?? null
}

// ---- finding the process that listens on a port --------------------------------------------
function run(cmd, args) {
  try { return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }) } catch { return '' }
}

/** Windows `netstat -ano` text -> Map(port -> Set(pid)) of listening sockets. */
export function parseNetstat(text) {
  const out = new Map()
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*TCP\s+(\S+):(\d+)\s+\S+\s+LISTENING\s+(\d+)/i.exec(line)
    if (!m) continue
    const port = Number(m[2]), pid = Number(m[3])
    if (!out.has(port)) out.set(port, new Set())
    out.get(port).add(pid)
  }
  return out
}

const windowsListeners = () => parseNetstat(run('netstat', ['-ano', '-p', 'tcp']) + '\n' + run('netstat', ['-ano', '-p', 'tcpv6']))

function windowsProcess(pid) {
  const ps = `$p = Get-CimInstance Win32_Process -Filter "ProcessId=${pid}"; if ($p) { @{ name = $p.Name; cmd = $p.CommandLine } | ConvertTo-Json -Compress }`
  const j = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps]).trim()
  try { const o = JSON.parse(j); return { pid, name: o.name ?? '', cmd: o.cmd ?? '' } } catch { return { pid, name: '', cmd: '' } }
}

function linuxListeners() {
  const inodes = new Map() // inode -> port
  for (const f of ['/proc/net/tcp', '/proc/net/tcp6']) {
    let txt = ''
    try { txt = readFileSync(f, 'utf8') } catch { continue }
    for (const line of txt.split('\n').slice(1)) {
      const c = line.trim().split(/\s+/)
      if (c.length < 10 || c[3] !== '0A') continue // 0A = LISTEN
      inodes.set(c[9], parseInt(c[1].split(':')[1], 16))
    }
  }
  const out = new Map()
  for (const pid of readdirSync('/proc').filter((d) => /^\d+$/.test(d))) {
    let fds = []
    try { fds = readdirSync(`/proc/${pid}/fd`) } catch { continue }
    for (const fd of fds) {
      let l = ''
      try { l = readlinkSync(`/proc/${pid}/fd/${fd}`) } catch { continue }
      const m = /^socket:\[(\d+)\]$/.exec(l)
      if (m && inodes.has(m[1])) {
        const port = inodes.get(m[1])
        if (!out.has(port)) out.set(port, new Set())
        out.get(port).add(Number(pid))
      }
    }
  }
  return out
}

function linuxProcess(pid) {
  let cmd = '', name = ''
  try { cmd = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean).join(' ') } catch {}
  try { name = readFileSync(`/proc/${pid}/comm`, 'utf8').trim() } catch {}
  return { pid, name, cmd }
}

function macListeners(ports) {
  const out = new Map()
  for (const port of ports) {
    const pids = run('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t']).split(/\s+/).filter(Boolean).map(Number)
    if (pids.length) out.set(port, new Set(pids))
  }
  return out
}

function macProcess(pid) {
  const name = run('ps', ['-p', String(pid), '-o', 'comm=']).trim().split('/').pop() ?? ''
  const cmd = run('ps', ['-p', String(pid), '-o', 'command=']).trim()
  return { pid, name, cmd }
}

const platform = process.platform
const listeners = (ports) => (platform === 'win32' ? windowsListeners() : platform === 'linux' ? linuxListeners() : macListeners(ports))
const processInfo = (pid) => (platform === 'win32' ? windowsProcess(pid) : platform === 'linux' ? linuxProcess(pid) : macProcess(pid))

/** What holds each port: [{port, holders: [{pid, name, cmd, ours}]}]. Holders is empty when the port is free. */
export function scan(ports) {
  const map = listeners(ports)
  return ports.map((port) => ({
    port,
    holders: [...(map.get(port) ?? [])].filter((pid) => pid > 0 && pid !== process.pid).map((pid) => { const p = processInfo(pid); return { ...p, ours: ours(p) } }),
  }))
}

/** One line saying what holds a port, for error messages. */
export function describeHolder(port) {
  try {
    const [r] = scan([port])
    if (!r.holders.length) return `nothing is listening on ${port} now (it may have just closed: try again)`
    return r.holders.map((h) => (h.ours ? `an older ${h.ours} (PID ${h.pid})` : `${h.name || 'another program'} (PID ${h.pid})`)).join(', ')
  } catch {
    return 'another program'
  }
}

function alive(pid) {
  try { process.kill(pid, 0) } catch { return false }
  if (platform === 'linux') { // a killed child that nobody has reaped yet still answers signal 0
    try { if (/^\d+ \(.*\) Z/.test(readFileSync(`/proc/${pid}/stat`, 'utf8'))) return false } catch { return false }
  }
  return true
}

/** Stop one process. Windows: taskkill /T /F; elsewhere SIGTERM, then SIGKILL after 1.5 s. True once it's gone. */
export async function stop(pid) {
  if (platform === 'win32') run('taskkill', ['/PID', String(pid), '/T', '/F'])
  else { try { process.kill(pid, 'SIGTERM') } catch { return true } }
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 100))
    if (!alive(pid)) return true
    if (i === 15 && platform !== 'win32') { try { process.kill(pid, 'SIGKILL') } catch {} }
  }
  return !alive(pid)
}

const short = (s, n = 110) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

// ---- command line ----------------------------------------------------------------------------
async function main(argv) {
  const clean = argv.includes('--clean')
  const anyNode = argv.includes('--any-node')
  const quiet = argv.includes('--quiet')
  const extra = []
  argv.forEach((a, i) => { if (a === '--port' && argv[i + 1]) extra.push(Number(argv[i + 1])) })
  if (extra.some((p) => !Number.isInteger(p) || p < 1 || p > 65535)) { console.error('--port needs a number from 1 to 65535'); return 2 }
  const known = [...KNOWN_PORTS, ...extra.filter((p) => !KNOWN_PORTS.some((k) => k.port === p)).map((port) => ({ port, what: 'added with --port' }))]
  const say = (...a) => { if (!quiet) console.log(...a) }

  const results = scan(known.map((k) => k.port))
  let stopped = 0, left = 0, failed = 0
  for (const r of results) {
    const what = known.find((k) => k.port === r.port).what
    if (!r.holders.length) { say(`  ${String(r.port).padEnd(5)}  free            ${what}`); continue }
    for (const h of r.holders) {
      const node = isNode(h.name, h.cmd)
      const mayStop = !!h.ours || (anyNode && node)
      const label = h.ours ? h.ours : node ? 'other Node.js program' : h.name || 'unknown program'
      if (clean && mayStop) {
        const ok = await stop(h.pid)
        if (ok) { stopped++; console.log(`  ${String(r.port).padEnd(5)}  stopped         ${label} (PID ${h.pid})`) }
        else { failed++; console.log(`  ${String(r.port).padEnd(5)}  COULD NOT STOP  ${label} (PID ${h.pid}): try closing its window, or run this as administrator`) }
      } else {
        left++
        const why = clean ? (node ? ' (not ours: add --any-node to stop it)' : ' (not a Node.js program: left alone)') : ''
        console.log(`  ${String(r.port).padEnd(5)}  in use          ${label} (PID ${h.pid})${why}`)
        if (h.cmd && !quiet) console.log(`         ${short(h.cmd)}`)
      }
    }
  }
  if (clean) say(stopped || failed || left ? `Stopped ${stopped}${failed ? `, could not stop ${failed}` : ''}${left ? `, left ${left} alone` : ''}.` : 'All ports were already free.')
  else if (results.some((r) => r.holders.some((h) => h.ours))) say('Leftovers from an earlier run: `npm run ports:clean` (in the app folder) stops them.')
  return failed ? 1 : 0
}

if (process.argv[1] && fileURLToPath(import.meta.url) === (await import('node:path')).resolve(process.argv[1])) {
  process.exitCode = await main(process.argv.slice(2))
}
