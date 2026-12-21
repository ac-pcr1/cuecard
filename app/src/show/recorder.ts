/**
 * Show recording: a timed log of what actually happened during a show (or rehearsal): each step and what it fired,
 * SAFE, outputs going live or off, the OBS program scene, moves made on the desk by hand, and operator notes.
 * One file per run in state/show-runs/ (JSON lines, so a crash loses nothing). Read back as a timeline or CSV.
 * Separate from ShowHistory, which keeps versions of the show *definition*.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export type RunMeta = { type: 'run'; id: string; show: string; startedAt: string; rehearsal: boolean; steps: Array<{ title: string; durationMin?: number }> }
export type RunEvent = { type: string; ms: number; at: string; [k: string]: unknown }
export type RunSummary = { id: string; show: string; startedAt: string; rehearsal: boolean; events: number; durationMs: number; ended: string }

const MAX_RUNS = 60
const CH_NAMES: Record<string, string> = { 'i.0': 'mic1', 'i.1': 'mic2', 'i.2': 'mic3', 'i.3': 'mic4', 'p.0': 'player1', 'p.1': 'player2', 'p.2': 'player3', s: 'samples', m: 'main' }

/** One line of plain text for an event, for the timeline and the CSV. */
export function describeEvent(e: RunEvent, meta?: RunMeta): string {
  const fired = (e.fired as Array<{ what: string; ok: boolean; reason?: string }> | undefined) ?? []
  const firedTxt = fired.length ? ' (' + fired.map((f) => `${f.what} ${f.ok ? 'ok' : 'FAILED' + (f.reason ? ': ' + f.reason : '')}`).join(', ') + ')' : ''
  switch (e.type) {
    case 'step': { const planned = meta?.steps[Number(e.index)]?.durationMin; return `Step ${Number(e.index) + 1}: ${e.title}${planned ? ` (planned ${planned} min)` : ''}${firedTxt}` }
    case 'safe': return 'SAFE pressed' + firedTxt
    case 'resume': return 'SAFE ended, resumed the step' + firedTxt
    case 'output': return `${e.label}: ${e.state}`
    case 'scene': return `OBS program scene: ${e.name}`
    case 'mark': return `Note: ${e.text}`
    case 'end': return `Show ended (${e.reason})`
    case 'desk': {
      const key = String(e.key), m = /^(.+)\.(mute|mix)$/.exec(key), ch = m ? CH_NAMES[m[1]] ?? m[1] : key
      if (m?.[2] === 'mute') return `Desk: ${ch} ${Number(e.value) === 1 ? 'muted' : 'unmuted'}`
      if (m?.[2] === 'mix') return `Desk: ${ch} fader ${Number(e.value) <= -90 ? 'off' : Number(e.value).toFixed(1) + ' dB'}`
      return `Desk: ${key} = ${e.value}`
    }
    default: return String(e.type)
  }
}

export class ShowRecorder {
  private id: string | null = null
  private t0 = 0
  private faders = new Map<string, { timer: NodeJS.Timeout; value: number; prev: number }>()
  /** Recording is a choice: off until somebody switches it on (and the choice is remembered across restarts). */
  enabled = false
  constructor(private dir: string, private now: () => number = Date.now, private prefFile?: string) {
    if (prefFile) { try { this.enabled = JSON.parse(readFileSync(prefFile, 'utf8')).enabled === true } catch { /* no choice saved: off */ } }
  }

  /** Switch recording on or off. Returns true when the choice was saved. */
  setEnabled(on: boolean): boolean {
    this.enabled = on
    if (!on) this.end('recording switched off')
    if (!this.prefFile) return true
    try { mkdirSync(dirname(this.prefFile), { recursive: true }); writeFileSync(this.prefFile + '.tmp', JSON.stringify({ enabled: on }) + '\n'); renameSync(this.prefFile + '.tmp', this.prefFile); return true } catch { return false }
  }

  get current(): string | null { return this.id }

  begin(show: { name: string; steps: Array<{ title: string; durationMin?: number }> }, rehearsal: boolean) {
    this.end('a new run started')
    if (!this.enabled) return
    try {
      mkdirSync(this.dir, { recursive: true })
      const d = new Date(this.now())
      const stamp = d.toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-')
      const slug = show.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'show'
      const id = `${stamp}-${slug}${rehearsal ? '-rehearsal' : ''}`
      const meta: RunMeta = { type: 'run', id, show: show.name, startedAt: d.toISOString(), rehearsal, steps: show.steps.map((s) => ({ title: s.title, durationMin: s.durationMin })) }
      appendFileSync(join(this.dir, id + '.jsonl'), JSON.stringify(meta) + '\n')
      this.id = id; this.t0 = this.now()
      this.prune()
    } catch { this.id = null /* recording is a convenience: never break the show over it */ }
  }

  event(type: string, data: Record<string, unknown> = {}) {
    if (!this.id) return
    try {
      const n = this.now()
      appendFileSync(join(this.dir, this.id + '.jsonl'), JSON.stringify({ type, ms: n - this.t0, at: new Date(n).toISOString(), ...data }) + '\n')
    } catch { /* ignore */ }
  }

  /** A change made on the desk itself. Mutes are logged at once; a fader is logged where it settles. */
  desk(key: string, value: number, prev: number | undefined) {
    if (!this.id) return
    if (!key.endsWith('.mix')) { this.event('desk', { key, value, prev }); return }
    const f = this.faders.get(key)
    if (f) clearTimeout(f.timer)
    const first = f?.prev ?? prev ?? value
    const timer = setTimeout(() => { this.faders.delete(key); this.event('desk', { key, value, prev: first }) }, 1000)
    timer.unref?.()
    this.faders.set(key, { timer, value, prev: first })
  }

  end(reason: string) {
    if (!this.id) return
    for (const [key, f] of [...this.faders]) { clearTimeout(f.timer); this.event('desk', { key, value: f.value, prev: f.prev }) }
    this.faders.clear()
    this.event('end', { reason })
    this.id = null
  }

  private files(): string[] { try { return readdirSync(this.dir).filter((f) => /^[a-z0-9-]+\.jsonl$/.test(f)).sort().reverse() } catch { return [] } }
  private prune() { for (const f of this.files().slice(MAX_RUNS)) rmSync(join(this.dir, f), { force: true }) }

  private read(id: string): { meta: RunMeta; events: RunEvent[] } | null {
    if (!/^[a-z0-9-]+$/.test(id) || !existsSync(join(this.dir, id + '.jsonl'))) return null
    try {
      const lines = readFileSync(join(this.dir, id + '.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
      const meta = lines[0] as RunMeta
      if (meta?.type !== 'run') return null
      return { meta, events: lines.slice(1) as RunEvent[] }
    } catch { return null }
  }

  list(): RunSummary[] {
    const out: RunSummary[] = []
    for (const f of this.files()) {
      const r = this.read(f.replace(/\.jsonl$/, '')); if (!r) continue
      const last = r.events.at(-1), end = r.events.find((e) => e.type === 'end')
      out.push({ id: r.meta.id, show: r.meta.show, startedAt: r.meta.startedAt, rehearsal: r.meta.rehearsal, events: r.events.length, durationMs: last?.ms ?? 0, ended: end ? String(end.reason) : r.meta.id === this.id ? 'running now' : 'no end recorded' })
    }
    return out
  }

  get(id: string) {
    const r = this.read(id); if (!r) return null
    return { meta: r.meta, events: r.events.map((e) => ({ ...e, text: describeEvent(e, r.meta) })) }
  }

  csv(id: string): string | null {
    const r = this.read(id); if (!r) return null
    const q = (s: unknown) => '"' + String(s ?? '').replace(/"/g, '""') + '"'
    const mm = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`
    return ['elapsed,time,type,what', ...r.events.map((e) => [mm(e.ms), e.at, e.type, q(describeEvent(e, r.meta))].join(','))].join('\n') + '\n'
  }

  remove(id: string): boolean {
    if (!/^[a-z0-9-]+$/.test(id) || id === this.id) return false
    rmSync(join(this.dir, id + '.jsonl'), { force: true }); return true
  }
}
