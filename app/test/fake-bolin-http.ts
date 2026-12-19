/** Fake Bolin HTTP API v2 for tests: checks the login signature, then records every ptzctrl call. */
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'

export function startFakeBolinHttp(opts: { password?: string; port?: number } = {}): Promise<{ port: number; calls: any[]; logins: number; expireToken(): void; close(): void }> {
  const password = opts.password ?? 'secret'
  const calls: any[] = []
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
      if (req.url === '/apiv2/ptzctrl') {
        if (!String(req.headers.cookie).includes(`Token=${token}`) || !token) return reply({ Status: 37 })
        calls.push({ cmd: b.Cmd, content: b.Content })
        return reply(b.Cmd === 'ReqGetPTZFPosition' ? { Status: 0, PTZFPosition: { PanPosition: 0, TiltPosition: 0, ZoomPosition: 0 } } : { Status: 0 })
      }
      res.statusCode = 404; res.end('{}')
    })
  })
  return new Promise((resolve) =>
    srv.listen(opts.port ?? 0, '127.0.0.1', () =>
      resolve({ port: (srv.address() as any).port, calls, get logins() { return st.logins }, expireToken: () => { token = 'expired' }, close: () => { srv.closeAllConnections(); srv.close() } })))
}
