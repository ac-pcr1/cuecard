import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'

/** Starts and stops the bundled MediaMTX (local test stream server). Windows program only; elsewhere run it yourself. */
export class TestStream {
  private child: ChildProcess | null = null
  constructor(private readonly candidates: string[], private readonly enabled = process.platform === 'win32') {}
  private exe(): string | null { return this.candidates.find((p) => existsSync(p)) ?? null }
  get canStart(): boolean { return this.enabled && !!this.exe() }
  get managed(): boolean { return !!this.child }
  start(): { ok: boolean; reason?: string } {
    if (this.child) return { ok: true }
    const exe = this.exe()
    if (!this.enabled || !exe) return { ok: false, reason: 'MediaMTX is not bundled here. Start it yourself (see Help).' }
    try {
      const dir = exe.replace(/[\\/][^\\/]+$/, '')
      const c = spawn(exe, [], { cwd: dir, stdio: 'ignore', windowsHide: true })
      c.on('error', () => { if (this.child === c) this.child = null })
      c.on('exit', () => { if (this.child === c) this.child = null })
      this.child = c
      return { ok: true }
    } catch (e) { return { ok: false, reason: (e as Error).message } }
  }
  stop(): { ok: boolean } { try { this.child?.kill() } catch { /* already gone */ } this.child = null; return { ok: true } }
}
