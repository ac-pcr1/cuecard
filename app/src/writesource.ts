/**
 * Where a mixer write came from, carried through the call (and any timer or promise it starts) with AsyncLocalStorage, so the
 * source is what the caller declared, not something guessed from the stack. The app log line then reads
 *   write [source=page:/console ip=127.0.0.1 route=/api/set] {"i.0.aux.0.value":-57}
 * Sources: page:<path> (the app's own pages), api (any other REST caller, e.g. Companion), cue:<text> (a show step's mixer cue),
 * profile:<name> (a mix profile load), engine (auto-mix: ducking, voice balance, levelling, clip guard), startup, internal.
 */
import { AsyncLocalStorage } from 'node:async_hooks'

const store = new AsyncLocalStorage<string>()

/** Run fn with `label` as the write source. A nested label is appended to the outer one: "startup > profile:default". */
export function withSource<T>(label: string, fn: () => T): T {
  const outer = store.getStore()
  return store.run(outer ? `${outer} > ${label}` : label, fn)
}
export const currentSource = (): string | undefined => store.getStore()

/** Make a source label safe for one log line: no control characters, no brackets that would end the tag early, bounded length. */
export function cleanLabel(s: string, max = 160): string {
  return s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/[\[\]]/g, '').trim().slice(0, max)
}

/** The source label of an HTTP request: page:<path of the page that sent it> if the Referer is one of our own pages, else api. */
export function requestSource(req: { headers: Record<string, string | string[] | undefined>; method?: string; socket?: { remoteAddress?: string } }, path: string): string {
  const ref = String(req.headers.referer ?? '')
  const host = String(req.headers.host ?? '')
  let page: string | null = null
  try {
    const u = new URL(ref)
    if (host && u.host === host) page = u.pathname
  } catch { /* no or bad referer */ }
  const ip = (req.socket?.remoteAddress ?? '').replace(/^::ffff:/, '')
  return cleanLabel(`${page ? 'page:' + page : 'api'} ip=${ip || '?'} route=${path}`)
}

/** One tag for a batch: the distinct sources of its keys, in order. */
export function sourcesFor(keys: string[], bySource: Map<string, string>): string {
  const seen: string[] = []
  for (const k of keys) { const s = bySource.get(k) ?? 'internal'; if (!seen.includes(s)) seen.push(s) }
  return seen.join(' | ') || 'internal'
}
