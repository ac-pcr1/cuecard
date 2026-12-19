#!/usr/bin/env node
/**
 * ports: see what is holding a TCP port, free it, or find the next free one.
 * No dependencies. Node 18+. Windows, macOS, Linux. Not tied to any project.
 *
 *   node ports.mjs list [port...]          who is listening (all ports if none given)
 *   node ports.mjs free <port...> [--yes]  stop whatever is listening on those ports (asks first)
 *   node ports.mjs next <port>             print the first free port at or above <port>
 *
 * Exit codes: 0 ok, 1 something could not be freed / nothing free, 2 bad usage.
 */
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:net'
import { createInterface } from 'node:readline/promises'

const WIN = process.platform === 'win32'
const run = (cmd, args) => {
  try { return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 16 << 20 }) } catch { return '' }
}

/** @returns {Map<number, {port:number, pid:number}[]>} listening TCP sockets, keyed by port */
function listeners() {
  const found = []
  if (WIN) {
    for (const line of run('netstat', ['-ano', '-p', 'tcp']).split(/\r?\n/)) {
      const m = /^\s*TCP\s+\S+:(\d+)\s+\S+\s+LISTENING\s+(\d+)/i.exec(line)
      if (m) found.push({ port: +m[1], pid: +m[2] })
    }
  } else {
    // -F gives one field per line: p<pid>, n<addr:port>
    let pid = 0
    for (const line of run('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-Fpn']).split('\n')) {
      if (line[0] === 'p') pid = +line.slice(1)
      else if (line[0] === 'n') { const m = /:(\d+)$/.exec(line); if (m) found.push({ port: +m[1], pid }) }
    }
  }
  const seen = new Set()
  const byPort = new Map()
  for (const f of found) {
    const k = `${f.port}:${f.pid}`
    if (seen.has(k)) continue // same process on IPv4 + IPv6
    seen.add(k)
    if (!byPort.has(f.port)) byPort.set(f.port, [])
    byPort.get(f.port).push(f)
  }
  return byPort
}

function describe(pid) {
  if (WIN) {
    const name = run('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH']).split(',')[0]?.replace(/"/g, '').trim() || '?'
    const cmd = run('powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`]).trim()
    return { name, cmd }
  }
  return { name: run('ps', ['-p', String(pid), '-o', 'comm=']).trim() || '?', cmd: run('ps', ['-p', String(pid), '-o', 'args=']).trim() }
}

// never kill ourselves, our parent shell, or Windows' System / Idle (pids 0, 4)
const protectedPid = (pid) => pid === process.pid || pid === process.ppid || pid <= 4

function stop(pid) {
  if (WIN) { run('taskkill', ['/PID', String(pid), '/T', '/F']); return }
  try { process.kill(pid, 'SIGTERM') } catch { return }
}
const alive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function freePort(port) {
  const holders = (listeners().get(port) ?? [])
  if (!holders.length) return true
  for (const { pid } of holders) {
    stop(pid)
    for (let i = 0; i < 20 && alive(pid); i++) await sleep(100)
    if (!WIN && alive(pid)) { try { process.kill(pid, 'SIGKILL') } catch {} await sleep(300) }
  }
  await sleep(200)
  return !(listeners().get(port)?.length)
}

function canBind(port) {
  return new Promise((resolve) => {
    const s = createServer()
    s.once('error', () => resolve(false))
    s.listen(port, '0.0.0.0', () => s.close(() => resolve(true)))
  })
}

const [cmd, ...rest] = process.argv.slice(2)
const yes = rest.includes('--yes') || rest.includes('-y')
const ports = rest.filter((a) => !a.startsWith('-')).map(Number)
if (ports.some((p) => !Number.isInteger(p) || p < 1 || p > 65535)) { console.error('Ports must be numbers 1-65535.'); process.exit(2) }

if (cmd === 'list') {
  const all = listeners()
  const want = ports.length ? ports : [...all.keys()].sort((a, b) => a - b)
  let any = false
  for (const p of want) {
    for (const { pid } of all.get(p) ?? []) {
      any = true
      const d = describe(pid)
      console.log(`${String(p).padEnd(6)} pid ${String(pid).padEnd(7)} ${d.name}${d.cmd ? `  ${d.cmd.slice(0, 100)}` : ''}`)
    }
  }
  if (!any) console.log(ports.length ? `Nothing is listening on ${ports.join(', ')}.` : 'Nothing is listening.')
} else if (cmd === 'free' && ports.length) {
  const all = listeners()
  let failed = false
  for (const p of ports) {
    const holders = all.get(p) ?? []
    if (!holders.length) { console.log(`${p}: already free`); continue }
    for (const { pid } of holders) {
      const d = describe(pid)
      console.log(`${p}: pid ${pid} ${d.name}${d.cmd ? `  ${d.cmd.slice(0, 100)}` : ''}`)
      if (protectedPid(pid)) { console.log(`${p}: refusing to stop pid ${pid} (system or this shell)`); failed = true }
    }
    if (holders.some((h) => protectedPid(h.pid))) continue
    if (!yes) {
      if (!process.stdin.isTTY) { console.error(`${p}: not a terminal, re-run with --yes to stop it`); failed = true; continue }
      const rl = createInterface({ input: process.stdin, output: process.stdout })
      const a = (await rl.question(`Stop ${holders.length > 1 ? 'these' : 'it'}? [y/N] `)).trim().toLowerCase()
      rl.close()
      if (a !== 'y' && a !== 'yes') { console.log(`${p}: left alone`); failed = true; continue }
    }
    if (await freePort(p)) console.log(`${p}: freed`)
    else { console.log(`${p}: still in use (may need an administrator / sudo shell)`); failed = true }
  }
  process.exit(failed ? 1 : 0)
} else if (cmd === 'next' && ports.length === 1) {
  for (let p = ports[0]; p <= 65535; p++) if (await canBind(p)) { console.log(p); process.exit(0) }
  console.error('No free port found.'); process.exit(1)
} else {
  console.error('Usage:\n  ports list [port...]\n  ports free <port...> [--yes]\n  ports next <port>')
  process.exit(2)
}
