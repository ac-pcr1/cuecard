/**
 * Windows program only: "quiet mode" for the show computer. Mutes Windows sounds and pop-up notifications
 * (current user only, no admin) and puts everything back when turned off. The work is in scripts/quiet-mode.ps1.
 */
import { findScript, runPowerShell } from './winps.js'

export class QuietMode {
  constructor(private scriptPaths: string[], private platform: string = process.platform, private docker = process.env.ROOM_CONFIG === '/config/room.json') {}

  get available(): boolean { return this.platform === 'win32' && !this.docker && !!findScript(this.scriptPaths) }

  private async run(action: 'On' | 'Off' | 'Status'): Promise<{ ok: boolean; on?: boolean; reason?: string }> {
    const script = findScript(this.scriptPaths)
    if (!this.available || !script) return { ok: false, reason: 'Only in the Windows program' }
    const r = await runPowerShell(script, ['-Action', action])
    const m = /quiet=(on|off)/.exec(r.out)
    if (m) return { ok: r.ok || action === 'Status', on: m[1] === 'on', ...(r.ok ? {} : { reason: r.reason }) }
    return { ok: false, reason: r.reason || 'No answer from the script' }
  }

  status() { return this.run('Status') }
  set(on: boolean) { return this.run(on ? 'On' : 'Off') }
}
