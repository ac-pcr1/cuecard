/**
 * Auto-built Bitfocus Companion pages for controlling Cue Card from a Stream Deck.
 * The plan is worked out from the current show, mics, cameras and outputs; toCompanionPage turns one page of it
 * into a Companion "page" export (Generic: HTTP Requests actions). Best effort: Companion changes its import
 * format between releases, so the Setup page also lists every button with its address as a fallback.
 */
import { randomUUID } from 'node:crypto'

export type Btn = { label: string; /** several requests run in order when one button needs more than one */ paths: string[]; color: number }
export type PlanPage = { id: string; name: string; buttons: Btn[] }

const WHITE = 0xffffff
export const COLOR = { go: 0x14532d, back: 0x1e3a8a, safe: 0x991b1b, mute: 0x7c2d12, unmute: 0x166534, step: 0x1f2937, cam: 0x312e81, out: 0x374151, mix: 0x155e75 }
const COLS = 8, ROWS = 4, PER_PAGE = COLS * ROWS

type PlanState = {
  show: { steps: { title?: string; id?: string }[] }
  mics: { ch: string; label: string }[]
  cameras: { id: string; label: string; presets: number }[]
  outputs: { id: string; label: string; kind: string }[]
}

const short = (s: string, n = 14) => (s.length > n ? s.slice(0, n - 1) + '\u2026' : s)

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
    { label: 'SAFE', paths: ['/api/safe'], color: COLOR.safe },
    { label: 'RESUME after SAFE', paths: ['/api/safe/resume'], color: COLOR.back },
    { label: 'Rehearse ON', paths: ['/api/show/rehearsal/on'], color: COLOR.mix },
    { label: 'Rehearse OFF', paths: ['/api/show/rehearsal/off'], color: COLOR.mix },
    { label: 'Auto-mix ON', paths: ['/api/auto/on'], color: COLOR.mix },
    { label: 'Auto-mix OFF', paths: ['/api/auto/off'], color: COLOR.mix },
    ...st.show.steps.map((s, i) => ({ label: `${i + 1} ${short(s.title ?? 'Step', 12)}`, paths: [`/api/show/goto/${i}`], color: COLOR.step })),
  ]
  add('show', 'Cue Card: Show', show)
  // Mics: mute and unmute each, plus all
  const mics: Btn[] = [
    { label: 'MUTE ALL', paths: st.mics.map((m) => `/api/mute/${m.ch}/on`), color: COLOR.mute },
    { label: 'UNMUTE ALL', paths: st.mics.map((m) => `/api/mute/${m.ch}/off`), color: COLOR.unmute },
    ...st.mics.flatMap((m) => [
      { label: `${short(m.label, 10)} MUTE`, paths: [`/api/mute/${m.ch}/on`], color: COLOR.mute },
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
      { label: `${tag}HOME`.trim(), paths: [`/api/camera/home${q}`], color: COLOR.cam },
      ...Array.from({ length: Math.min(c.presets, 24) }, (_, i) => ({ label: `${tag}Preset ${i + 1}`, paths: [`/api/camera/preset/${i + 1}/recall${q}`], color: COLOR.cam })),
    ]
  })
  if (cams.length) add('camera', 'Cue Card: Camera', cams)
  // Outputs
  const outs: Btn[] = [
    { label: 'STOP ALL outputs', paths: ['/api/outputs/stop-all'], color: COLOR.safe },
    ...st.outputs.filter((o) => o.kind !== 'manual').flatMap((o) => [
      { label: `${short(o.label, 9)} START`, paths: [`/api/output/${o.id}/start`], color: COLOR.go },
      { label: `${short(o.label, 9)} STOP`, paths: [`/api/output/${o.id}/stop`], color: COLOR.out },
    ]),
  ]
  add('outputs', 'Cue Card: Outputs', outs)
  return pages
}

/** One plan page as a Companion page export (importable with Import / Export > Import page). */
export function toCompanionPage(page: PlanPage, baseUrl: string) {
  const conn = 'cuecard-http'
  const controls: Record<string, Record<string, unknown>> = {}
  page.buttons.forEach((b, i) => {
    const row = String(Math.floor(i / COLS)), col = String(i % COLS)
    ;(controls[row] ??= {})[col] = {
      type: 'button',
      style: { text: b.label.replace(/ /g, '\\n'), size: 'auto', png: null, alignment: 'center:center', pngalignment: 'center:center', color: WHITE, bgcolor: b.color, show_topbar: 'default' },
      options: { relativeDelay: false, rotaryActions: false, stepProgression: 'auto' },
      feedbacks: [],
      steps: { '0': { action_sets: { down: b.paths.map((p) => ({
        id: randomUUID(), type: 'action', instance: conn, connectionId: conn, action: 'post', definitionId: 'post',
        options: { url: p, body: '', header: '', jsonResultDataVariable: '', result_stringify: true, statusCodeVariable: '' }, delay: 0,
      })), up: [] }, options: { runWhileLocked: false } } },
    }
  })
  return {
    version: 4,
    type: 'page',
    companionBuild: '3.5.0',
    page: { name: page.name, gridSize: { minColumn: 0, maxColumn: COLS - 1, minRow: 0, maxRow: ROWS - 1 }, controls },
    instances: { [conn]: { moduleVersionId: 'generic-http', instance_type: 'generic-http', label: 'Cue Card', enabled: true, sortOrder: 0, lastUpgradeIndex: -1, isFirstInit: false, config: { prefix: baseUrl.replace(/\/$/, '') } } },
    oldPageNumber: 1,
  }
}
