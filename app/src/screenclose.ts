/**
 * Windows program only: close the room-screen windows OBS opened (OBS has no request for it).
 * Runs scripts/close-room-screens.ps1, which sends a normal close to OBS's "Projector" windows and nothing else.
 * "Close when End show runs" is a setting, off until someone turns it on.
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export class ScreenCloser {
  autoClose = false

  /** scriptPaths: where close-room-screens.ps1 might be (next to the program, or in scripts/). */
  constructor(private settingsPath: string, private scriptPaths: string[], private platform: string = process.platform, private docker = process.env.ROOM_CONFIG === '/config/room.json') {
    try { this.autoClose = JSON.parse(readFileSync(settingsPath, 'utf8')).autoClose === true } catch { /* first run: off */ }
  }

  private script(): string | undefined { return this.scriptPaths.find((p) => existsSync(p)) }

  /** True where it can work: a Windows program or Windows Node on the OBS PC, with the script present. Not in Docker. */
  get available(): boolean { return this.platform === 'win32' && !this.docker && !!this.script() }

  setAutoClose(on: boolean) {
    this.autoClose = on
    try { mkdirSync(dirname(this.settingsPath), { recursive: true }); writeFileSync(this.settingsPath, JSON.stringify({ autoClose: on }) + '\n') } catch { /* applies until restart */ }
  }

  close(): Promise<{ ok: boolean; closed: number; reason?: string }> {
    const script = this.script()
    if (!this.available || !script) return Promise.resolve({ ok: false, closed: 0, reason: 'Only in the Windows program' })
    return new Promise((resolve) => {
      let out = '', done = false
      const finish = (r: { ok: boolean; closed: number; reason?: string }) => { if (!done) { done = true; resolve(r) } }
      const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], { windowsHide: true })
      const timer = setTimeout(() => { p.kill(); finish({ ok: false, closed: 0, reason: 'PowerShell took too long' }) }, 15000)
      p.stdout.on('data', (d) => { out += d })
      p.on('error', (e) => { clearTimeout(timer); finish({ ok: false, closed: 0, reason: e.message }) })
      p.on('close', (code) => {
        clearTimeout(timer)
        const m = /closed=(\d+)/.exec(out)
        finish(m ? { ok: true, closed: Number(m[1]) } : { ok: false, closed: 0, reason: `PowerShell exited with ${code}` })
      })
    })
  }
}
