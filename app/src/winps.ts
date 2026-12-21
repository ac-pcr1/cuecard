/** Windows program only: run one of the PowerShell scripts that ship with it and return what it printed. */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'

export type PsResult = { ok: boolean; out: string; reason?: string }

export function findScript(paths: string[]): string | undefined { return paths.find((p) => existsSync(p)) }

export function runPowerShell(script: string, args: string[] = [], timeoutMs = 15000): Promise<PsResult> {
  return new Promise((resolve) => {
    let out = '', done = false
    const finish = (r: PsResult) => { if (!done) { done = true; resolve(r) } }
    const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, ...args], { windowsHide: true })
    const timer = setTimeout(() => { p.kill(); finish({ ok: false, out, reason: 'PowerShell took too long' }) }, timeoutMs)
    p.stdout.on('data', (d) => { out += d })
    p.stderr.on('data', (d) => { out += d })
    p.on('error', (e) => { clearTimeout(timer); finish({ ok: false, out, reason: e.message }) })
    p.on('close', (code) => { clearTimeout(timer); finish(code === 0 ? { ok: true, out } : { ok: false, out, reason: out.trim().split(/\r?\n/).pop() || `PowerShell exited with ${code}` }) })
  })
}
