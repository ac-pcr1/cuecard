/** Fake Shure receiver (command strings over TCP) for tests. */
import { createServer, type Socket } from 'node:net'

export function startFakeShure(port = 0, channels = 2): Promise<{ port: number; received: string[]; sample(ch: number, ant: string, rf: number, audio: number): void; raw(s: string): void; close(): void }> {
  const received: string[] = []
  const socks = new Set<Socket>()
  const st = Array.from({ length: channels }, (_, i) => ({ name: `Ch ${i + 1}`, mute: 'OFF', batt: i === 0 ? 4 : 255, freq: i === 0 ? '597500' : '541600', gain: 6, tx: i === 0 ? 'ULXD1' : 'UNKN', run: i === 0 ? 370 : 65535 }))
  const srv = createServer((s) => {
    socks.add(s)
    s.on('close', () => socks.delete(s))
    s.on('error', () => {})
    let buf = ''
    s.on('data', (d) => {
      buf += d.toString()
      let m
      while ((m = /<\s*(.*?)\s*>/.exec(buf))) {
        buf = buf.slice(m.index + m[0].length)
        received.push(`< ${m[1]} >`)
        const [op, c, key, ...rest] = m[1].split(' ')
        const ch = Number(c)
        if (!st[ch - 1]) continue
        if (op === 'SET' && key === 'AUDIO_MUTE') { st[ch - 1].mute = rest[0]; s.write(`< REP ${ch} AUDIO_MUTE ${rest[0]} >`) }
        if (op === 'SET' && key === 'AUDIO_GAIN') { st[ch - 1].gain = Number(rest[0]); s.write(`< REP ${ch} AUDIO_GAIN ${rest[0]} >`) }
        if (op === 'GET' && key === 'CHAN_NAME') s.write(`< REP ${ch} CHAN_NAME {${st[ch - 1].name}} >`)
        if (op === 'GET' && key === 'AUDIO_MUTE') s.write(`< REP ${ch} AUDIO_MUTE ${st[ch - 1].mute} >`)
        if (op === 'GET' && key === 'FREQUENCY') s.write(`< REP ${ch} FREQUENCY ${st[ch - 1].freq} >`)
        if (op === 'GET' && key === 'AUDIO_GAIN') s.write(`< REP ${ch} AUDIO_GAIN ${String(st[ch - 1].gain).padStart(3, '0')} >`)
        if (op === 'GET' && key === 'BATT_RUN_TIME') s.write(`< REP ${ch} BATT_RUN_TIME ${String(st[ch - 1].run).padStart(5, '0')} >`)
        if (op === 'GET' && key === 'GROUP_CHAN') s.write(`< REP ${ch} GROUP_CHAN 01,${ch === 1 ? '65' : '11'} >`)
        if (op === 'GET' && key === 'RF_INT_DET') s.write(`< REP ${ch} RF_INT_DET NONE >`)
        if (op === 'GET' && key === 'TX_TYPE') s.write(`< REP ${ch} TX_TYPE ${st[ch - 1].tx} >`)
        if (op === 'GET' && key === 'BATT_BARS') s.write(`< REP ${ch} BATT_BARS ${String(st[ch - 1].batt).padStart(3, '0')} >`)
      }
    })
  })
  const all = (t: string) => { for (const s of socks) s.write(t) }
  return new Promise((resolve) =>
    srv.listen(port, '127.0.0.1', () =>
      resolve({
        port: (srv.address() as any).port,
        received,
        sample: (ch, ant, rf, audio) => all(`< SAMPLE ${ch} ALL ${ant} ${String(rf).padStart(3, '0')} ${String(audio).padStart(3, '0')} >`),
        raw: all,
        close: () => { for (const s of socks) s.destroy(); srv.close() },
      })))
}
