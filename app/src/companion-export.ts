/**
 * Auto-built Bitfocus Companion pages for controlling Cue Card from a Stream Deck.
 * The plan is worked out from the current show, mics, cameras and outputs; toCompanionPage turns one page of it
 * into a Companion "page" export (Generic: HTTP Requests actions). Best effort: Companion changes its import
 * format between releases, so the Setup page also lists every button with its address as a fallback.
 */
import { createHash, randomUUID } from 'node:crypto'

export type Btn = {
  label: string
  /** several requests run in order when one button needs more than one */
  paths: string[]
  color: number
  /** destructive keys fire only after a 1 second hold, so a brush of the key does nothing */
  hold?: boolean
  /** tally key (see tally()); when its value is 1 the key shows the live colour and a mark */
  live?: string
  liveColor?: number
  mark?: string
}
export type PlanPage = { id: string; name: string; buttons: Btn[] }

const WHITE = 0xffffff
/** Short fingerprint of a step. Goto keys carry it so a press made against an old layout is refused, not misfired. */
export const stepStamp = (s: { id?: string; title?: string }) => createHash('sha1').update(`${s.id ?? ''}|${s.title ?? ''}`).digest('hex').slice(0, 6)

export const COLOR = { go: 0x14532d, back: 0x1e3a8a, safe: 0x991b1b, mute: 0x7c2d12, unmute: 0x166534, step: 0x1f2937, cam: 0x312e81, out: 0x374151, mix: 0x155e75 }
const COLS = 8, ROWS = 4, PER_PAGE = COLS * ROWS

type PlanState = {
  show: { steps: { title?: string; id?: string }[] }
  mics: { ch: string; label: string }[]
  cameras: { id: string; label: string; presets: number }[]
  outputs: { id: string; label: string; kind: string }[]
}

const short = (s: string, n = 14) => (s.length > n ? s.slice(0, n - 1) + '\u2026' : s).toUpperCase()

/** Flat state Companion polls (about once a second) into the custom variable `cuecard`, so keys can show what is live. */
export function tally(st: any): Record<string, string | number> {
  const t: Record<string, string | number> = {
    safe: st.show?.safeAt ? 1 : 0,
    started: st.show?.started ? 1 : 0,
    rehearsal: st.show?.rehearsal ? 1 : 0,
    automix: st.autoMix ? 1 : 0,
    step: st.show?.index ?? 0,
    show: st.show?.name ?? '',
  }
  ;(st.show?.steps ?? []).forEach((_: unknown, i: number) => { t[`step_${i}`] = st.show.started && st.show.index === i ? 1 : 0 })
  for (const m of st.mics ?? []) t[`mute_${m.ch}`] = m.muted ? 1 : 0
  for (const o of st.outputs ?? []) t[`out_${o.id}`] = o.state === 'live' ? 1 : 0
  return t
}

export function buildPlan(st: PlanState): PlanPage[] {
  const pages: PlanPage[] = []
  const add = (id: string, name: string, buttons: Btn[]) => {
    for (let i = 0; i < buttons.length; i += PER_PAGE) {
      const n = i / PER_PAGE
      pages.push({ id: n ? `${id}${n + 1}` : id, name: n ? `${name} ${n + 1}` : name, buttons: buttons.slice(i, i + PER_PAGE) })
    }
  }
  // Show flow: the buttons you always want, then one per step
  const show: Btn[] = [
    { label: 'NEXT', paths: ['/api/show/next'], color: COLOR.go },
    { label: 'BACK', paths: ['/api/show/back'], color: COLOR.back },
    { label: 'SAFE', paths: ['/api/safe'], color: COLOR.safe, hold: true, live: 'safe', liveColor: 0xdc2626, mark: '\u25a0' },
    { label: 'RESUME', paths: ['/api/safe/resume'], color: COLOR.back },
    { label: 'REHEARSE ON', paths: ['/api/show/rehearsal/on'], color: COLOR.mix, live: 'rehearsal', liveColor: 0x0e7490, mark: '\u25cf' },
    { label: 'REHEARSE OFF', paths: ['/api/show/rehearsal/off'], color: COLOR.mix },
    { label: 'AUTO-MIX ON', paths: ['/api/auto/on'], color: COLOR.mix, live: 'automix', liveColor: 0x0e7490, mark: '\u25cf' },
    { label: 'AUTO-MIX OFF', paths: ['/api/auto/off'], color: COLOR.mix },
    ...st.show.steps.map((s, i) => ({ label: `${i + 1} ${short(s.title ?? 'Step', 12)}`, paths: [`/api/show/goto/${i}?v=${stepStamp(s)}`], color: COLOR.step, live: `step_${i}`, liveColor: 0x1d5fbf, mark: '\u25cf' })),
  ]
  add('show', 'Cue Card: Show', show)
  // Mics: mute and unmute each, plus all
  const mics: Btn[] = [
    { label: 'MUTE ALL', paths: st.mics.map((m) => `/api/mute/${m.ch}/on`), color: COLOR.mute, hold: true },
    { label: 'UNMUTE ALL', paths: st.mics.map((m) => `/api/mute/${m.ch}/off`), color: COLOR.unmute },
    ...st.mics.flatMap((m) => [
      { label: `${short(m.label, 10)} MUTE`, paths: [`/api/mute/${m.ch}/on`], color: COLOR.mute, live: `mute_${m.ch}`, liveColor: 0xdc2626, mark: '\u25a0' },
      { label: `${short(m.label, 10)} LIVE`, paths: [`/api/mute/${m.ch}/off`], color: COLOR.unmute },
    ]),
  ]
  if (st.mics.length) add('mics', 'Cue Card: Mics', mics)
  // Camera presets, with Home. With several cameras each call names its camera.
  const multi = st.cameras.length > 1
  const cams: Btn[] = st.cameras.flatMap((c) => {
    const q = multi ? `?cam=${encodeURIComponent(c.id)}` : ''
    const tag = multi ? short(c.label, 6) + ' ' : ''
    return [
      { label: `${tag}HOME`.trim().toUpperCase(), paths: [`/api/camera/home${q}`], color: COLOR.cam },
      ...Array.from({ length: Math.min(c.presets, 24) }, (_, i) => ({ label: `${tag}PRESET ${i + 1}`, paths: [`/api/camera/preset/${i + 1}/recall${q}`], color: COLOR.cam })),
    ]
  })
  if (cams.length) add('camera', 'Cue Card: Camera', cams)
  // Outputs
  const outs: Btn[] = [
    { label: 'STOP ALL', paths: ['/api/outputs/stop-all'], color: COLOR.safe, hold: true },
    ...st.outputs.filter((o) => o.kind !== 'manual').flatMap((o) => [
      { label: `${short(o.label, 9)} START`, paths: [`/api/output/${o.id}/start`], color: COLOR.go, hold: true, live: `out_${o.id}`, liveColor: 0xdc2626, mark: '\u25cf' },
      { label: `${short(o.label, 9)} STOP`, paths: [`/api/output/${o.id}/stop`], color: COLOR.out, hold: true },
    ]),
  ]
  add('outputs', 'Cue Card: Outputs', outs)
  return pages
}

/** The custom variable Companion fills from GET /api/companion. */
export const TALLY_VAR = 'cuecard'
const HOLD_MS = 1000

/** One plan page as a Companion page export (importable with Import / Export > Import page). Companion 5.1 format. */
export function toCompanionPage(page: PlanPage, baseUrl: string) {
  const conn = 'cuecard'
  const act = (p: string) => ({
    id: randomUUID(), type: 'action', instance: conn, connectionId: conn, action: 'post', definitionId: 'post',
    options: { url: p, body: '', header: '', jsonResultDataVariable: '', result_stringify: true, statusCodeVariable: '' }, delay: 0,
  })
  const controls: Record<string, Record<string, unknown>> = {}
  page.buttons.forEach((b, i) => {
    const row = String(Math.floor(i / COLS)), col = String(i % COLS)
    const ref = `$(custom:${TALLY_VAR})["${b.live}"]`
    const label = (b.hold ? `${b.label}\nHOLD` : b.label).replace(/ /g, '\\n').replace(/\n/g, '\\n')
    ;(controls[row] ??= {})[col] = {
      type: 'button',
      style: { text: label, size: '14', png: null, alignment: 'center:center', pngalignment: 'center:center', color: WHITE, bgcolor: b.color, show_topbar: 'default' },
      options: { relativeDelay: false, rotaryActions: false, stepProgression: 'auto' },
      feedbacks: b.live ? [{
        id: randomUUID(), type: 'feedback', instance: conn, connectionId: conn, definitionId: 'check_expression',
        options: { expression: `${ref} == 1` },
        style: { bgcolor: b.liveColor ?? b.color, text: `${b.mark ?? ''} ${label}`.trim() },
      }] : [],
      steps: { '0': { action_sets: b.hold
        ? { [String(HOLD_MS)]: b.paths.map(act), down: [], up: [] }
        : { down: b.paths.map(act), up: [] },
        options: { runWhileLocked: false, ...(b.hold ? { runWhileHeld: [HOLD_MS] } : {}) } } },
    }
  })
  const base = baseUrl.replace(/\/$/, '')
  return {
    version: 12,
    type: 'page',
    companionBuild: '5.1.0',
    page: { name: page.name, gridSize: { minColumn: 0, maxColumn: COLS - 1, minRow: 0, maxRow: ROWS - 1 }, controls },
    instances: { [conn]: { moduleVersionId: 'generic-http', instance_type: 'generic-http', label: 'cuecard', enabled: true, sortOrder: 0, lastUpgradeIndex: -1, upgradeIndex: 2, isFirstInit: false, config: { prefix: base } } },
    // Poll the tally into a custom variable once a second. Companion ignores these keys on a page import
    // that has no room for them; the Setup page tells the user how to add the poll by hand in that case.
    custom_variables: { [TALLY_VAR]: { description: 'Cue Card tally', defaultValue: '{}', persistence: 'reset' } },
    tallyUrl: `${base}/api/companion`,
    oldPageNumber: 1,
  }
}
