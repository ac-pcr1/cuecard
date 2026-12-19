#!/usr/bin/env node
/**
 * Optional Claude layer for dlz-automix. It never talks to the mixer directly:
 * every call goes through the app's local HTTP API, so the app's write guard,
 * dry-run switch and hands-off holds apply to Claude exactly as to a button.
 * Remove this module and the app runs unchanged.
 *
 *   DLZ_APP_URL=http://192.168.10.20:8080 node dist/index.js   (stdio MCP server)
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'

const BASE = process.env.DLZ_APP_URL ?? 'http://127.0.0.1:8080'

async function api(path: string, body?: unknown) {
  const res = await fetch(BASE + path, {
    method: body === undefined && path === '/api/status' ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return res.json()
}
const text = (v: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(v, null, 1) }] })

const CHANNEL = z
  .string()
  .regex(/^(i\.[0-3]|p\.[0-2]|s|m)$/)
  .describe('i.0-i.3 mics 1-4, p.0-p.2 players, s samples, m master')

const server = new McpServer({ name: 'dlz-automix', version: '0.1.0' })

server.registerTool(
  'get_mixer_status',
  {
    description:
      'Connection, dry-run state, fader positions (dB), per-mic speech level averages, channels on hands-off hold, and the last changes the auto-mix loop made.',
    inputSchema: {},
  },
  async () => text(await api('/api/status')),
)

server.registerTool(
  'set_auto_mix',
  { description: 'Turn the auto-mix loop (bed ducking, voice balance, clip guard) on or off.', inputSchema: { on: z.boolean() } },
  async ({ on }) => text(await api(`/api/auto/${on ? 'on' : 'off'}`, {})),
)

server.registerTool(
  'load_profile',
  {
    description: 'Load a show profile from the app (e.g. "default", "two-person"). Sets DSP AutoMix assignment and bed level.',
    inputSchema: { name: z.string().regex(/^[a-z0-9_-]{1,40}$/i) },
  },
  async ({ name }) => text(await api(`/api/profile/${name}`, {})),
)

server.registerTool(
  'nudge_fader',
  {
    description:
      'Move one channel fader by a small amount, e.g. "bring guest 2 up a bit" = i.2 +2. Puts that channel on hands-off hold so the loop leaves it alone.',
    inputSchema: { channel: CHANNEL, delta_db: z.number().min(-6).max(6) },
  },
  async ({ channel, delta_db }) => {
    const s = await api('/api/status')
    const cur = s.faders?.[channel]
    if (typeof cur !== 'number') return text({ ok: false, reason: `no fader reading for ${channel}` })
    return text(await api('/api/set', { key: `${channel}.mix`, value: Math.round((cur + delta_db) * 2) / 2 }))
  },
)

server.registerTool(
  'set_mute',
  { description: 'Mute or unmute a channel.', inputSchema: { channel: CHANNEL, muted: z.boolean() } },
  async ({ channel, muted }) => text(await api('/api/set', { key: `${channel}.mute`, value: muted ? 1 : 0 })),
)

server.registerTool(
  'release_hold',
  { description: 'Hand a channel back to the auto-mix loop after a manual change.', inputSchema: { channel: CHANNEL } },
  async ({ channel }) => text(await api(`/api/release/${channel}`, {})),
)

server.registerTool(
  'recall_snapshot',
  { description: 'Recall a snapshot saved on the mixer, by name.', inputSchema: { name: z.string().min(1).max(64) } },
  async ({ name }) => text(await api(`/api/snapshot/${encodeURIComponent(name)}`, {})),
)

await server.connect(new StdioServerTransport())
