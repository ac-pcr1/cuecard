#!/usr/bin/env node
/**
 * Optional Claude layer for Cue Card. Deliberately narrow: Claude can read the room and step the run of show
 * (next, back, go to a step), and with a scoped token also trim or mute mics, create shows, and (camera.ptz) recall a
 * camera preset, go home or nudge the camera a little. It cannot touch SAFE, outputs or devices, or save presets or
 * change camera settings, whatever the token.
 * It only calls the app's HTTP API, so access rules, preflight and dry-run apply as they do to a button.
 * Remove this folder and the app runs unchanged.
 *
 *   CUECARD_URL=http://192.168.10.20:8080 CUECARD_TOKEN=<token> node dist/index.js   (stdio MCP server)
 *
 * CUECARD_TOKEN is a bearer token from control.tokens in room.json. It limits what this server can do to the scopes
 * named there (read, show.step, mixer.trim, show.edit, camera.ptz), and only those tools are offered. Without a token the caller's address decides.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { makeApi, summarizeShow, checkGoto, scopesFor, type Scope } from './client.js'

const token = process.env.CUECARD_TOKEN?.trim() || undefined
const api = makeApi(process.env.CUECARD_URL ?? process.env.DLZ_APP_URL ?? 'http://127.0.0.1:8080', fetch, token)
const text = (v: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(v, null, 1) }] })

const server = new McpServer({ name: 'cuecard', version: '0.3.0' })

// Offer only the tools the app will let this caller use: its token's scopes, or else what its address may do.
const scopes = scopesFor(await api('/api/whoami'), !!token)
const can = (s: Scope) => scopes.includes(s)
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

const mic = z.number().int().min(1).max(4).describe('Mic number 1-4 (Host is usually 1)')

if (can('read')) server.registerTool('get_show_definition', {
  description: 'The full definition of the current show (steps with notes, scenes, cameras, durations), the shape save_show_as takes. Read only.',
  inputSchema: {},
}, async () => {
  const r = await api('/api/show/export')
  return text(r?.ok === false ? r : (r.show ?? r))
})

if (can('mixer.trim')) {
  server.registerTool('set_mic_mute', {
    description: 'Mute or unmute one mic (1-4). Goes through the mixer write guard. Confirm with the user before unmuting a mic in a live show.',
    inputSchema: { mic, muted: z.boolean() },
  }, async ({ mic, muted }) => text(await api(`/api/mute/i.${mic - 1}/${muted ? 'on' : 'off'}`, true)))

  server.registerTool('set_mic_level', {
    description: 'Set one mic fader (1-4) in dB, from -60 to +6. It is a trim: use small moves, and confirm with the user before changing a level in a live show. The mixer write guard still applies.',
    inputSchema: { mic, db: z.number().min(-60).max(6) },
  }, async ({ mic, db }) => text(await api('/api/set', true, { key: `i.${mic - 1}.mix`, value: db })))
}

if (can('camera.ptz')) {
  const cam = z.string().regex(/^[a-z0-9_-]{1,20}$/i).optional().describe('Camera id; leave out for the first camera')
  const q = (camera?: string) => (camera ? `?cam=${encodeURIComponent(camera)}` : '')

  server.registerTool('get_camera', {
    description: 'Where the camera is pointing now (pan and tilt in degrees, zoom 0-16384) and its saved presets by number and name, plus whether it is connected and in dry run.',
    inputSchema: { camera: cam },
  }, async ({ camera }) => {
    const [status, position, presets] = await Promise.all([api(`/api/camera${q(camera)}`), api(`/api/camera/position${q(camera)}`), api(`/api/camera/presets${q(camera)}`)])
    return text({ status, position, presets })
  })

  server.registerTool('camera_recall_preset', {
    description: 'Move the camera to a saved preset (1-255). It moves for real, and viewers see it if this camera is on air: confirm with the user first when the show is live. Check get_camera for the preset names.',
    inputSchema: { preset: z.number().int().min(1).max(255), camera: cam },
  }, async ({ preset, camera }) => text(await api(`/api/camera/preset/${preset}/recall${q(camera)}`, true)))

  server.registerTool('camera_nudge', {
    description: 'Move the camera a little from where it is now: pan and tilt in degrees (positive is right and up, at most 20 per call), zoom in camera units (positive is in, at most 3000 per call). Use small steps and check get_camera after. Confirm with the user before moving a camera that is on air.',
    inputSchema: { pan: z.number().min(-20).max(20).optional(), tilt: z.number().min(-20).max(20).optional(), zoom: z.number().min(-3000).max(3000).optional(), camera: cam },
  }, async ({ pan, tilt, zoom, camera }) => {
    const body = { ...(pan !== undefined ? { pan } : {}), ...(tilt !== undefined ? { tilt } : {}), ...(zoom !== undefined ? { zoom } : {}) }
    if (!Object.keys(body).length) return text({ ok: false, reason: 'give pan, tilt or zoom' })
    return text(await api(`/api/camera/nudge${q(camera)}`, true, body))
  })

  server.registerTool('camera_home', {
    description: 'Send the camera to its home position. It moves for real: confirm with the user first when the camera is on air.',
    inputSchema: { camera: cam },
  }, async ({ camera }) => text(await api(`/api/camera/home${q(camera)}`, true)))
}

if (can('show.edit')) {
  const step = z.object({
    title: z.string().min(1).max(80),
    notes: z.string().max(2000).optional(),
    scene: z.string().max(80).optional().describe('OBS scene name for this step'),
    camera: z.number().int().min(1).max(255).optional().describe('Camera preset number'),
    tracking: z.boolean().optional().describe('Face tracking filter on the camera source: true follows the face, false holds still, left out leaves it as it is'),
    durationMin: z.number().positive().max(600).optional(),
    message: z.string().max(200).optional().describe('Shown to viewers on the countdown page'),
  })
  server.registerTool('save_show_as', {
    description: 'Create a show with its own name and make it the current show (not started). Steps carry title, notes, OBS scene, camera preset, face tracking on/off, duration and message only: mixer cues, Companion presses and auto-start are not allowed from this server. Confirm with the user before replacing a show that is on air.',
    inputSchema: { name: z.string().min(1).max(60), steps: z.array(step).min(1).max(60) },
  }, async ({ name, steps }) => text(await api('/api/show/saveas', true, { name, show: { name, steps } })))

  server.registerTool('rehearsal_on', {
    description: 'Turn rehearsal mode on: stepping the show then sends nothing to OBS, the mixer or cameras. (It can only be turned off at the console.)',
    inputSchema: {},
  }, async () => text(await api('/api/show/rehearsal/on', true)))
}

await server.connect(new StdioServerTransport())
