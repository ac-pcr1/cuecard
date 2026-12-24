/** What to tell the operator when the web page's port cannot be opened. Looks, never stops anything. */
import { execFileSync, spawn } from 'node:child_process'
import { get } from 'node:http'

/** The version of a Cue Card already answering on this port, or null. */
function runningCopy(port: number): Promise<string | null> {
  return new Promise((resolve) => {
    const req = get({ host: '127.0.0.1', port, path: '/api/about', timeout: 1500 }, (res) => {
      let b = ''
      res.on('data', (d) => (b += d))
      res.on('end', () => {
        try { const j = JSON.parse(b); resolve(typeof j.name === 'string' && typeof j.version === 'string' ? j.version : null) } catch { resolve(null) }
      })
    })
    req.on('timeout', () => req.destroy())
    req.on('error', () => resolve(null))
  })
}

/** Windows only: "node.exe (PID 1234)" for whoever listens on the port. */
function holder(port: number): { name: string; pid: number } | null {
  if (process.platform !== 'win32') return null
  try {
    const run = (cmd: string, args: string[]) => execFileSync(cmd, args, { encoding: 'utf8', timeout: 4000, windowsHide: true })
    const line = run('netstat', ['-ano', '-p', 'tcp']).split(/\r?\n/).map((l) => l.trim().split(/\s+/)).find((c) => c[1]?.endsWith(`:${port}`) && /:0$/.test(c[2] ?? ''))
    const pid = Number(line?.at(-1))
    if (!pid) return null
    const name = /^"([^"]+)"/.exec(run('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH']))?.[1] ?? 'a program'
    return { name, pid }
  } catch { return null }
}

export async function portBusyMessage(port: number, code: string): Promise<{ text: string; running: string | null }> {
  const other = `  Use another port:  $env:HTTP_PORT="8090"   then start Cue Card from that same PowerShell window\n` +
    `                     (in start.bat: add the line  set HTTP_PORT=8090  above cuecard.exe)`
  if (code === 'EACCES') {
    return { running: null, text: `Cue Card can't start: port ${port} is not allowed. Windows may have reserved it (Hyper-V and Docker do this).\n` +
      `  See reserved ports:  netsh interface ipv4 show excludedportrange protocol=tcp\n${other}` }
  }
  const running = await runningCopy(port)
  if (running) {
    return { running, text: `Cue Card ${running} is already running on this computer: open http://localhost:${port}/\n` +
      `  To start this copy instead, stop that one first (close its server window, or run stop-cuecard.bat).` }
  }
  const h = holder(port)
  return { running: null, text: `Cue Card can't start: port ${port} is already in use by ${h ? `${h.name} (PID ${h.pid})` : 'another program'}.\n` +
    (h ? `  If you know what it is, stop it:  Stop-Process -Id ${h.pid}\n` : `  Find it:  Get-NetTCPConnection -LocalPort ${port} -State Listen | Select-Object OwningProcess\n`) + other }
}

export function openBrowser(url: string) {
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]]
  try { const c = spawn(cmd, args, { detached: true, stdio: 'ignore' }); c.on('error', () => {}); c.unref() } catch { /* no browser available */ }
}
