/**
 * Public demo (DEMO=1) helpers: the supervisor that restarts the program from a clean state, the idle timer that
 * asks for that restart, and the small limits that keep one visitor from spoiling it for the next.
 */
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

export const DEMO = process.env.DEMO === '1'
/** Exit code that means "restore the starting state and start again". */
export const RESET_EXIT = 75
const IDLE_MS = Number(process.env.DEMO_IDLE_MIN ?? 30) * 60_000

/** Puts the shows, presenters, state and room settings back to what the image shipped with. */
export function wipeDemoState(root: string, roomPath: string, defaultsDir = '/defaults') {
  for (const d of ['shows', 'presenters', 'state']) {
    const dir = join(root, d)
    if (existsSync(join(root, d + '.default'))) {
      rmSync(dir, { recursive: true, force: true })
      mkdirSync(dir, { recursive: true })
      cpSync(join(root, d + '.default'), dir, { recursive: true })
    } else if (d === 'state' && existsSync(dir)) {
      for (const f of readdirSync(dir)) rmSync(join(dir, f), { recursive: true, force: true })
    }
  }
  const demoRoom = join(defaultsDir, 'room.demo.json')
  if (existsSync(demoRoom)) cpSync(demoRoom, roomPath)
}

/** The first process in demo mode runs the real program as a child and starts it again after a reset (or a crash). */
export function superviseDemo(root: string, roomPath: string): never {
  for (;;) {
    const r = spawnSync(process.execPath, process.argv.slice(1), { stdio: 'inherit', env: { ...process.env, DEMO_CHILD: '1' } })
    if (r.status === 0) process.exit(0)
    if (r.status === RESET_EXIT) { console.log('demo: resetting to the starting state'); try { wipeDemoState(root, roomPath) } catch (e) { console.error('demo reset:', e) } }
    else { console.error(`demo: program exited (${r.status ?? r.signal}); restarting`); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000) }
  }
}

// ---- activity, idle reset, limits --------------------------------------------------------
let dirty = false, last = Date.now()
export const noteActivity = () => { dirty = true; last = Date.now() }
/** After DEMO_IDLE_MIN minutes (default 30) with no one touching it, restart clean. Nothing happens if nothing was changed. */
export function startIdleReset(reset: () => void) {
  setInterval(() => { if (dirty && Date.now() - last > IDLE_MS) reset() }, 60_000).unref()
}

/** Allows at most `max` POSTs per address per second (the demo is open to everyone). */
export function makeRateLimiter(max = 80) {
  const hits = new Map<string, { n: number; t: number }>()
  return (addr: string, now = Date.now()) => {
    const h = hits.get(addr)
    if (!h || now - h.t >= 1000) { hits.set(addr, { n: 1, t: now }); if (hits.size > 500) for (const [k, v] of hits) if (now - v.t > 5000) hits.delete(k); return true }
    return ++h.n <= max
  }
}

export const MAX_SAVED_SHOWS = 20
export const MAX_PRESENTERS = 20
