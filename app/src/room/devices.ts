/**
 * Device registry: the one list of everything the room talks to. Drivers (DLZ, OBS, Companion,
 * and later camera / wireless drivers) register a DeviceSource; the /devices page and the API
 * read only this list, so swapping a make or model means writing a driver, not changing the page.
 */
import { createConnection } from 'node:net'

export type DeviceKind = 'mixer' | 'obs' | 'companion' | 'camera' | 'wireless' | 'dante'
/** manual: recorded by hand, not monitored or controlled by the app (Dante routing). */
export type DeviceStatus = 'connected' | 'connecting' | 'down' | 'not-configured' | 'manual'

export type DeviceSource = {
  id: string
  kind: DeviceKind
  label: string
  address: () => string
  status: () => DeviceStatus
  dryRun?: () => boolean
  error?: () => string
  /** One line of extra detail for the page. */
  info?: () => string
  /** Has no address to connect to; status() is trusted as is. */
  manual?: boolean
  /** Address can be edited on the devices page. */
  editable?: boolean
}

export type DeviceInfo = {
  id: string
  kind: DeviceKind
  label: string
  address: string
  status: DeviceStatus
  simulated: boolean
  dryRun: boolean
  error: string
  info: string
  editable: boolean
}

export function isSimulatedAddress(addr: string): boolean {
  const host = addr.replace(/^[a-z]+:\/\//i, '').replace(/[/?#].*$/, '').replace(/^\[([^\]]+)\].*$/, '$1').replace(/:\d+$/, '')
  return host === '127.0.0.1' || host === 'localhost' || host === '::1'
}

export class DeviceRegistry {
  private sources: DeviceSource[] = []

  register(s: DeviceSource) {
    this.sources.push(s)
  }

  list(): DeviceInfo[] {
    return this.sources.map((s) => {
      const address = s.address()
      return {
        id: s.id,
        kind: s.kind,
        label: s.label,
        address,
        status: address || s.manual ? s.status() : 'not-configured',
        simulated: isSimulatedAddress(address),
        dryRun: s.dryRun?.() ?? false,
        error: s.error?.() ?? '',
        info: s.info?.() ?? '',
        editable: s.editable ?? false,
      }
    })
  }
}

/** One-off TCP connect, for the Test button. Never throws. */
export function testConnect(host: string, port: number, timeoutMs = 2500): Promise<{ ok: boolean; reason?: string }> {
  if (!host || /[\s/]/.test(host)) return Promise.resolve({ ok: false, reason: 'enter a host name or IP address' })
  if (!Number.isInteger(port) || port < 1 || port > 65535) return Promise.resolve({ ok: false, reason: 'port must be 1-65535' })
  return new Promise((resolve) => {
    const sock = createConnection({ host, port })
    const done = (r: { ok: boolean; reason?: string }) => { sock.destroy(); resolve(r) }
    sock.setTimeout(timeoutMs, () => done({ ok: false, reason: 'no answer (timed out)' }))
    sock.once('connect', () => done({ ok: true }))
    sock.once('error', (e) => done({ ok: false, reason: (e as NodeJS.ErrnoException).code ?? e.message }))
  })
}
