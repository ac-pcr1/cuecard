/** Fake Bolin HTTP API v2 for tests: checks the login signature, then records every ptzctrl call. */
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'

export function startFakeBolinHttp(opts: { password?: string; port?: number; refusePreset?: number } = {}): Promise<{ port: number; calls: any[]; logins: number; expireToken(): void; close(): void }> {
  const password = opts.password ?? 'secret'
  const calls: any[] = []
  const store: Record<string, any> = {
    ExposureInfo: { Mode: 0, Gain: 4, ExCompLevel: 5, SmartExposure: false },
    SRTInfo: [{ Channel: 0, Enable: false, Port: 8001, Passphrase: '' }, { Channel: 1, Enable: false, Port: 8002, Passphrase: '' }],
  }
  const caps = { ExposureInfo: { Mode: { Type: 'enum', Data: [{ Value: 0, Description: 'Auto' }, { Value: 1, Description: 'Manual' }] }, Gain: { Type: 'range', Readonly: true, Data: { Min: 1, Max: 255 } }, ExCompLevel: { Type: 'range', Data: { Min: -50, Max: 50 } } } }
  let pos = { PanPosition: 0, TiltPosition: 0, ZoomPosition: 0 }
  let token = ''
  const st = { logins: 0 }
  const srv = createServer((req, res) => {
    let raw = ''
    req.on('data', (d) => (raw += d))
    req.on('end', () => {
      const b = JSON.parse(raw || '{}')
      const reply = (Content: object) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ Cmd: 'Asw' + String(b.Cmd).slice(3), Version: '2.00.000', Content })) }
      if (req.url === '/apiv2/login') {
        const li = b.Content?.LoginInfo
        const want = createHash('md5').update((createHash('sha256').update(password).digest('hex') + li?.Salt).toUpperCase()).digest('hex')
        if (li?.Sign !== want) return reply({ Status: 155 })
        st.logins++
        token = 'tok' + st.logins
        return reply({ Status: 0, Token: { Value: token } })
      }
      if (/^\/apiv2\/(ptzctrl|image|av)$/.test(req.url ?? '')) {
        if (!String(req.headers.cookie).includes(`Token=${token}`) || !token) return reply({ Status: 37 })
        calls.push({ cmd: b.Cmd, content: b.Content })
        let m: RegExpExecArray | null
        if (b.Cmd === 'ReqGetImageCapabilities') return reply({ Status: 0, ...caps })
        if (b.Cmd === 'ReqGetPTZFPresetSpeed') return reply({ Status: 0, PTZFPresetSpeed: store.PTZFPresetSpeed ?? (store.PTZFPresetSpeed = { PresetSpeed: 3, PresetZoomSpeed: 4 }) })
        if (b.Cmd === 'ReqSetPTZFPresetSpeed') { store.PTZFPresetSpeed = b.Content.PTZFPresetSpeed; return reply({ Status: 0 }) }
        if (b.Cmd === 'ReqSetPTZFPreset' && b.Content?.PresetInfo?.Action === 'Call' && b.Content.PresetInfo.Number === opts.refusePreset) return reply({ Status: -1 })
        if (b.Cmd === 'ReqGetPTZFPreset') return reply({ Status: 0, PresetInfo: [{ Number: 2, Name: 'Wide' }] })
        if ((m = /^ReqGet(\w+Info)$/.exec(b.Cmd)) && store[m[1]]) return reply({ Status: 0, [m[1]]: store[m[1]] })
        if ((m = /^ReqSet(\w+Info)$/.exec(b.Cmd)) && store[m[1]]) {
          const v = b.Content[m[1]]
          if (Array.isArray(store[m[1]])) for (const row of v) Object.assign(store[m[1]].find((r: any) => r.Channel === row.Channel), row)
          else Object.assign(store[m[1]], v)
          return reply({ Status: 0 })
        }
        // Like the real N2-210XW: a position read reports tilt with the opposite sign to the one a position set takes.
        if (b.Cmd === 'ReqSetPTZFPosition') { const p = b.Content.PTZFPosition; pos = { PanPosition: p.PanPosition, TiltPosition: 0 - p.TiltPosition, ZoomPosition: p.ZoomPosition } }
        return reply(b.Cmd === 'ReqGetPTZFPosition' ? { Status: 0, PTZFPosition: pos } : { Status: 0 })
      }
      res.statusCode = 404; res.end('{}')
    })
  })
  return new Promise((resolve) =>
    srv.listen(opts.port ?? 0, '127.0.0.1', () =>
      resolve({ port: (srv.address() as any).port, calls, get logins() { return st.logins }, expireToken: () => { token = 'expired' }, close: () => { srv.closeAllConnections(); srv.close() } })))
}
