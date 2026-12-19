/** Fake VISCA-over-TCP camera for tests: records every frame it receives and acks it. */
import { createServer } from 'node:net'

export function startFakeBolin(port = 0): Promise<{ port: number; frames: Buffer[]; close(): void }> {
  const frames: Buffer[] = []
  const socks = new Set<import('node:net').Socket>()
  const srv = createServer((s) => {
    socks.add(s)
    s.on('close', () => socks.delete(s))
    s.on('error', () => {})
    let buf = Buffer.alloc(0)
    s.on('data', (d) => {
      buf = Buffer.concat([buf, d])
      let i
      while ((i = buf.indexOf(0xff)) >= 0) {
        frames.push(buf.subarray(0, i + 1))
        buf = buf.subarray(i + 1)
        s.write(Buffer.from([0x90, 0x41, 0xff]))
      }
    })
  })
  return new Promise((resolve) =>
    srv.listen(port, '127.0.0.1', () =>
      resolve({ port: (srv.address() as any).port, frames, close: () => { for (const s of socks) s.destroy(); srv.close() } })))
}
