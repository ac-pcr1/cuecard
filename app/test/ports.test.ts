import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'

// tools/ports.mjs is plain JS (not compiled): dist/test -> ../../tools
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ports: any = await import(new URL('../../tools/ports.mjs', import.meta.url).href)

/** A node process that listens on a free port; `tag` ends up in its command line. */
async function listener(tag: string): Promise<{ child: ChildProcess; port: number }> {
  const code = "const s=require('net').createServer().listen(0,'127.0.0.1',()=>console.log(s.address().port))"
  const child = spawn(process.execPath, ['-e', code, tag], { stdio: ['ignore', 'pipe', 'ignore'] })
  const port = await new Promise<number>((r) => child.stdout!.once('data', (d) => r(Number(String(d).trim()))))
  return { child, port }
}
const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }

test('ports: knows our processes by command line, and only node ones', () => {
  assert.equal(ports.ours({ name: 'node.exe', cmd: '"C:\\Program Files\\nodejs\\node.exe" dist\\src\\main.js' }), 'room-control app')
  assert.equal(ports.ours({ name: 'node', cmd: 'node fake-dlz.mjs --zoom' }), 'fake DLZ')
  assert.equal(ports.ours({ name: 'node', cmd: 'node fake-obs.mjs' }), 'fake OBS')
  assert.equal(ports.ours({ name: 'obs64.exe', cmd: '"C:\\Program Files\\obs-studio\\bin\\64bit\\obs64.exe"' }), null)
  assert.equal(ports.ours({ name: 'chrome.exe', cmd: 'chrome.exe fake-dlz.mjs' }), null, 'not node: never ours')
  assert.equal(ports.ours({ name: 'node', cmd: 'node server.js' }), null)
})

test('ports: finds what listens on a port and stops a leftover of ours', async () => {
  const mine = await listener('fake-dlz.mjs')
  const other = await listener('someone-else.js')
  try {
    const [a, b] = ports.scan([mine.port, other.port])
    assert.equal(a.holders[0]?.pid, mine.child.pid)
    assert.equal(a.holders[0]?.ours, 'fake DLZ')
    assert.equal(b.holders[0]?.pid, other.child.pid)
    assert.equal(b.holders[0]?.ours, null)
    assert.match(ports.describeHolder(mine.port), /older fake DLZ/)
    assert.equal(await ports.stop(mine.child.pid), true)
    assert.equal(alive(mine.child.pid!), false)
    assert.equal(ports.scan([mine.port])[0].holders.length, 0)
  } finally {
    mine.child.kill(); other.child.kill()
  }
})

test('ports: reads Windows netstat output', () => {
  const sample = [
    'Active Connections',
    '',
    '  Proto  Local Address          Foreign Address        State           PID',
    '  TCP    0.0.0.0:8080           0.0.0.0:0              LISTENING       4120',
    '  TCP    127.0.0.1:8089         0.0.0.0:0              LISTENING       7344',
    '  TCP    127.0.0.1:52011        127.0.0.1:8089         ESTABLISHED     4120',
    '  TCP    [::]:4455              [::]:0                 LISTENING       912',
    '  TCP    [::1]:8080             [::]:0                 LISTENING       4120',
  ].join('\r\n')
  const m = ports.parseNetstat(sample)
  assert.deepEqual([...m.get(8080)], [4120])
  assert.deepEqual([...m.get(8089)], [7344])
  assert.deepEqual([...m.get(4455)], [912])
  assert.equal(m.has(52011), false, 'connections are not listeners')
})
