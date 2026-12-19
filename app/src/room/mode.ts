/** Simple or Advanced: what the app shows. Remembered across restarts; never touches a device. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export type Mode = 'simple' | 'advanced'

export class ModeStore {
  private mode: Mode = 'simple'

  constructor(private path: string) {
    try {
      const m = JSON.parse(readFileSync(path, 'utf8')).mode
      if (m === 'advanced' || m === 'simple') this.mode = m
    } catch {
      /* missing or corrupt: stay simple */
    }
  }

  get(): Mode {
    return this.mode
  }

  set(m: Mode) {
    this.mode = m
    try {
      mkdirSync(dirname(this.path), { recursive: true })
      writeFileSync(this.path, JSON.stringify({ mode: m }) + '\n')
    } catch {
      /* not persisted; still applies until restart */
    }
  }
}
