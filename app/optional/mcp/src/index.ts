#!/usr/bin/env node
/**
 * Optional Claude layer for Cue Card. Deliberately narrow: Claude can read the room and step the run of show
 * (next, back, go to a step). It cannot touch faders, mutes, SAFE, cameras or outputs.
 * It only calls the app's HTTP API, so access rules, preflight and dry-run apply as they do to a button.
 * Remove this folder and the app runs unchanged.
 *
 *   CUECARD_URL=http://192.168.10.20:8080 CUECARD_TOKEN=<token> node dist/index.js   (stdio MCP server)
 *
 * CUECARD_TOKEN is a bearer token from control.tokens in room.json. It limits what this server can do to the scopes
 * named there (read, show.step), and only those tools are offered. Without a token the caller's address decides.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { makeApi, summarizeShow, checkGoto, scopesFor } from './client.js'

const token = process.env.CUECARD_TOKEN?.trim() || undefined
const api = makeApi(process.env.CUECARD_URL ?? process.env.DLZ_APP_URL ?? 'http://127.0.0.1:8080', fetch, token)
const text = (v: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(v, null, 1) }] })

const server = new McpServer({ name: 'cuecard', version: '0.3.0' })

// Offer only the tools the app will let this caller use: its token's scopes, or else what its address may do.
const scopes = scopesFor(await api('/api/whoami'), !!token)
const can = (s: 'read' | 'show.step') => scopes.includes(s)
if (!scopes.length) { console.error('cuecard-mcp: the app did not accept CUECARD_TOKEN (or could not be reached), so no tools are offered. Check CUECARD_URL and the token in control.tokens.'); process.exit(1) }

const show = async () => {
  const room = await api('/api/room')
  return room.ok === false ? room : summarizeShow(room)
}
/** Step the show, then report where it landed. */
const stepped = async (result: any) => (result?.ok === false ? text(result) : text({ result, now: await show() }))

if (can('read')) server.registerTool('get_show', {
  description: 'The run of show now: current step, next step, every step with its readiness light, rehearsal and SAFE state, preflight warnings, and whether OBS, mixer and camera are connected.',
  inputSchema: {},
}, async () => text(await show()))

if (can('read')) server.registerTool('get_mixer_status', {
  description: 'Mixer connection, dry-run state, fader positions (dB), per-mic levels and channels on hands-off hold. Read only.',
  inputSchema: {},
}, async () => text(await api('/api/status')))

if (can('show.step')) server.registerTool('show_next', {
  description: 'Advance the run of show one step (the same as the operator pressing Next). Check get_show first and confirm with the user before going live.',
  inputSchema: {},
}, async () => stepped(await api('/api/show/next', true)))

if (can('show.step')) server.registerTool('show_back', {
  description: 'Go back one step in the run of show (the same as pressing Back).',
  inputSchema: {},
}, async () => stepped(await api('/api/show/back', true)))

if (can('show.step')) server.registerTool('goto_step', {
  description: 'Jump to a step by its 1-based number. Pass expected_title (copied from get_show) so the jump is refused if the show was edited and that number now means something else.',
  inputSchema: { number: z.number().int().min(1).max(200), expected_title: z.string().max(120).optional() },
}, async ({ number, expected_title }) => {
  const room = await api('/api/room')
  if (room.ok === false) return text(room)
  const bad = checkGoto(room, number, expected_title)
  if (bad) return text({ ok: false, reason: bad })
  return stepped(await api(`/api/show/goto/${number - 1}`, true))
})

await server.connect(new StdioServerTransport())
