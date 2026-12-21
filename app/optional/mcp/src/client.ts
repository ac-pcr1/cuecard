/**
 * Small HTTP client and summarisers for the Cue Card MCP server. Everything goes through the app's HTTP API,
 * so the app's access rules, preflight and dry-run apply to Claude exactly as they do to a button.
 */
export type Api = (path: string, post?: boolean, body?: unknown) => Promise<any>

export function makeApi(base: string, fetchFn: typeof fetch = fetch, token?: string): Api {
  return async (path, post = false, body?: unknown) => {
    try {
      const res = await fetchFn(base.replace(/\/$/, '') + path, { method: post ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: post ? JSON.stringify(body ?? {}) : undefined })
      const j: any = await res.json().catch(() => ({}))
      if (!res.ok) return { ok: false, status: res.status, reason: j.reason ?? `Cue Card answered ${res.status}` }
      return j
    } catch (e) {
      return { ok: false, reason: `Cannot reach Cue Card at ${base}: ${(e as Error).message}` }
    }
  }
}

/** The show as a person would describe it: where we are, what is next, anything that needs attention. */
export function summarizeShow(room: any) {
  const s = room.show ?? {}
  const steps: { title?: string }[] = s.steps ?? []
  const cur = s.started ? steps[s.index] : undefined
  const next = steps[s.started ? s.index + 1 : s.index]
  return {
    show: s.name,
    started: !!s.started,
    rehearsal: !!s.rehearsal,
    safe: !!s.safeAt,
    step: cur ? { number: s.index + 1, of: steps.length, title: cur.title } : null,
    next: next ? { number: (s.started ? s.index + 2 : s.index + 1), title: next.title } : null,
    steps: steps.map((x, i) => ({ number: i + 1, title: x.title, light: s.lights?.[i], current: !!s.started && i === s.index })),
    preflight: s.preflight,
    mixer: room.mixer?.status,
    obs: room.obs?.status,
    camera: room.camera?.status,
    outputsLive: (room.outputs ?? []).filter((o: any) => o.state === 'live').map((o: any) => o.label),
    mode: room.mode,
  }
}

/** Refuse a jump when the caller named a title and step N is not it (the show may have been edited). */
export function checkGoto(room: any, number: number, title?: string): string | null {
  const steps: { title?: string }[] = room.show?.steps ?? []
  if (!Number.isInteger(number) || number < 1 || number > steps.length) return `There is no step ${number}; the show has ${steps.length} steps.`
  if (title && (steps[number - 1].title ?? '').trim().toLowerCase() !== title.trim().toLowerCase())
    return `Step ${number} is "${steps[number - 1].title}", not "${title}". Check get_show and ask the user.`
  return null
}

export type Scope = 'read' | 'show.step' | 'mixer.trim' | 'show.edit' | 'camera.ptz'
const KNOWN: readonly string[] = ['read', 'show.step', 'mixer.trim', 'show.edit', 'camera.ptz']

/**
 * What this server may offer, from the app's own answer to /api/whoami. A token's scopes win; with no token the
 * address decides (control: read and step, otherwise read only). An app that cannot be reached, or one too old to
 * report a scope, gets no more than read, so a tool is never offered that the app would refuse.
 */
export function scopesFor(who: any, hasToken: boolean): Scope[] {
  if (hasToken) {
    const s = who?.token?.scope
    return Array.isArray(s) ? (s.filter((x: unknown) => typeof x === 'string' && KNOWN.includes(x)) as Scope[]) : []
  }
  // No token: a caller the app lets control is offered the stepping tools only; writes need a scoped token.
  return who && who.control === true ? ['read', 'show.step'] : ['read']
}
