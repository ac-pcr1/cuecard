/**
 * Keeps a copy of the app's log lines in state/app.log (one old file kept), so what the camera, cues and mixer did
 * can be read afterwards without the console window. GET /api/log?lines=200 returns the tail as plain text.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs'
import { dirname } from 'node:path'

const MAX_BYTES = 1_000_000
let file = ''
let writes = 0

export function initLogFile(path: string) {
  file = path
  try { mkdirSync(dirname(path), { recursive: true }) } catch { /* logging must never stop the app */ }
}

export function appendLog(line: string) {
  if (!file) return
  try {
    appendFileSync(file, line + '\n')
    if (++writes % 200 === 0 && statSync(file).size > MAX_BYTES) renameSync(file, file + '.1')
  } catch { /* ignore */ }
}

export function tailLog(lines = 200): string {
  if (!file || !existsSync(file)) return ''
  const n = Math.max(1, Math.min(2000, Math.floor(lines) || 200))
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).slice(-n).join('\n') + '\n'
}
