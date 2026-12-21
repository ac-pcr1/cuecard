/**
 * Windows program only: close the room-screen windows OBS opened (OBS has no request for it).
 * Runs scripts/close-room-screens.ps1, which sends a normal close to OBS's "Projector" windows and nothing else.
 * "Close when End show runs" is a setting, off until someone turns it on.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { runPowerShell } from './winps.js'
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

  async close(): Promise<{ ok: boolean; closed: number; reason?: string }> {
    const script = this.script()
    if (!this.available || !script) return { ok: false, closed: 0, reason: 'Only in the Windows program' }
    const r = await runPowerShell(script)
    const m = /closed=(\d+)/.exec(r.out)
    return m ? { ok: true, closed: Number(m[1]) } : { ok: false, closed: 0, reason: r.reason || 'No answer from the script' }
  }
}
