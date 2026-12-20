/**
 * "Is there a newer release?" Asks GitHub for the latest release of the project and compares it with
 * the running version. Off until someone turns it on (Devices > Backup > Updates). Sends nothing about
 * the room, never installs anything, and stays quiet when offline. A manual "Check now" always works.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export type UpdateState = {
  enabled: boolean
  current: string
  latest: string
  url: string
  newer: boolean
  checkedAt: number
  error: string
}

type Fetch = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>

const DAY = 24 * 3600_000

/** True when `latest` is a higher version than `current` ("v0.7.1" vs "0.7.0"). Anything that is not numbers is never newer. */
export function isNewer(latest: string, current: string): boolean {
  const nums = (v: string) => /^v?(\d+)\.(\d+)\.(\d+)/.exec(v.trim())?.slice(1).map(Number)
  const a = nums(latest), b = nums(current)
  if (!a || !b) return false
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]
  return false
}

export class UpdateCheck {
  private enabled = false
  private latest = ''
  private url = ''
  private checkedAt = 0
  private error = ''
  private current = ''
  private timer?: NodeJS.Timeout

  constructor(
    private path: string,
    private repo = process.env.UPDATE_REPO || 'ac-pcr1/cuecard',
    private fetchFn: Fetch = (u, i) => fetch(u, i) as unknown as ReturnType<Fetch>,
    private log: (m: string) => void = () => {},
  ) {
    try {
      const j = JSON.parse(readFileSync(path, 'utf8'))
      this.enabled = j.enabled === true
      this.latest = typeof j.latest === 'string' ? j.latest : ''
      this.url = typeof j.url === 'string' ? j.url : ''
      this.checkedAt = Number(j.checkedAt) || 0
    } catch {
      /* first run: off */
    }
  }

  state(): UpdateState {
    return { enabled: this.enabled, current: this.current, latest: this.latest, url: this.url, newer: isNewer(this.latest, this.current), checkedAt: this.checkedAt, error: this.error }
  }

  /** Remember the running version and, if turned on, check now (when it is due) and then every few hours. */
  start(current: string) {
    this.current = current
    const tick = () => { if (this.enabled && Date.now() - this.checkedAt > DAY) void this.check() }
    tick()
    this.timer = setInterval(tick, 6 * 3600_000)
    this.timer.unref()
  }

  setEnabled(on: boolean) {
    this.enabled = on
    this.save()
    if (on && Date.now() - this.checkedAt > DAY) void this.check()
  }

  async check(): Promise<UpdateState> {
    try {
      const r = await this.fetchFn(`https://api.github.com/repos/${this.repo}/releases/latest`, {
        headers: { accept: 'application/vnd.github+json', 'user-agent': 'cuecard-update-check' },
        signal: AbortSignal.timeout(8000),
      })
      if (r.status === 404) { this.latest = ''; this.url = ''; this.error = 'No release published yet' }
      else if (!r.ok) throw new Error('HTTP ' + r.status)
      else {
        const j = (await r.json()) as { tag_name?: unknown; html_url?: unknown }
        this.latest = typeof j.tag_name === 'string' ? j.tag_name.replace(/^v/, '') : ''
        this.url = typeof j.html_url === 'string' && j.html_url.startsWith('https://github.com/') ? j.html_url : ''
        this.error = ''
      }
      this.checkedAt = Date.now()
      this.save()
    } catch (e) {
      this.error = 'Could not reach GitHub'
      this.log('update check: ' + (e as Error).message)
    }
    return this.state()
  }

  private save() {
    try {
      mkdirSync(dirname(this.path), { recursive: true })
      writeFileSync(this.path, JSON.stringify({ enabled: this.enabled, latest: this.latest, url: this.url, checkedAt: this.checkedAt }) + '\n')
    } catch {
      /* not persisted; still applies until restart */
    }
  }
}
