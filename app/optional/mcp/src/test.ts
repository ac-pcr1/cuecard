import { test } from 'node:test'
import assert from 'node:assert/strict'
import { summarizeShow, checkGoto, makeApi, scopesFor } from './client.js'

const room = { show: { name: 'Demo', started: true, index: 1, rehearsal: false, safeAt: 0, steps: [{ title: 'Open' }, { title: 'Welcome' }, { title: 'Q&A' }], lights: ['green', 'green', 'amber'] }, obs: { status: 'connected' }, outputs: [{ label: 'Zoom', state: 'live' }, { label: 'NDI', state: 'off' }] }

test('summary says where the show is and what is live', () => {
  const s = summarizeShow(room)
  assert.deepEqual(s.step, { number: 2, of: 3, title: 'Welcome' })
  assert.deepEqual(s.next, { number: 3, title: 'Q&A' })
  assert.deepEqual(s.outputsLive, ['Zoom'])
  assert.equal(s.steps[1].current, true)
})

test('a jump is refused when the number is out of range or the title no longer matches', () => {
  assert.match(checkGoto(room, 9)!, /no step 9/)
  assert.match(checkGoto(room, 3, 'Welcome')!, /not "Welcome"/)
  assert.equal(checkGoto(room, 3, ' q&a '), null)
  assert.equal(checkGoto(room, 3), null)
})

test('a refusal from the app comes back with its reason, and an unreachable app says so', async () => {
  const refuse = makeApi('http://x', (async () => new Response(JSON.stringify({ ok: false, reason: 'Watch only' }), { status: 403 })) as any)
  assert.deepEqual(await refuse('/api/show/next', true), { ok: false, status: 403, reason: 'Watch only' })
  const down = makeApi('http://x', (async () => { throw new Error('ECONNREFUSED') }) as any)
  assert.match((await down('/api/room')).reason, /Cannot reach Cue Card/)
})

test('the token goes out as a bearer header, and only when there is one', async () => {
  let seen: any
  const spy = (async (_u: string, init: any) => { seen = init.headers; return new Response('{}') }) as any
  await makeApi('http://x', spy, 'tok-123')('/api/room')
  assert.equal(seen.authorization, 'Bearer tok-123')
  await makeApi('http://x', spy)('/api/room')
  assert.equal(seen.authorization, undefined)
})

test('a POST sends its JSON body', async () => {
  let seen: any
  const spy = (async (_u: string, init: any) => { seen = init; return new Response('{}') }) as any
  await makeApi('http://x', spy)('/api/set', true, { key: 'i.0.mix', value: -3 })
  assert.equal(seen.body, '{"key":"i.0.mix","value":-3}')
  await makeApi('http://x', spy)('/api/show/next', true)
  assert.equal(seen.body, '{}')
})

test('tools follow the token scopes, and fail closed when the app says nothing', () => {
  assert.deepEqual(scopesFor({ token: { name: 'c', scope: ['read'] } }, true), ['read'])
  assert.deepEqual(scopesFor({ token: { name: 'c', scope: ['read', 'show.step', 'x'] } }, true), ['read', 'show.step'])
  assert.deepEqual(scopesFor({ token: { name: 'c', scope: ['read', 'mixer.trim', 'show.edit'] } }, true), ['read', 'mixer.trim', 'show.edit'])
  assert.deepEqual(scopesFor({ token: { name: 'c', scope: ['read', 'mixer.trim', 'show.edit'] } }, true), ['read', 'mixer.trim', 'show.edit'])
  assert.deepEqual(scopesFor({ control: true }, true), [], 'a token the app did not recognise gets nothing')
  assert.deepEqual(scopesFor({ control: true }, false), ['read', 'show.step'], 'writes need a scoped token, never just an address')
  assert.deepEqual(scopesFor({ control: false }, false), ['read'])
  assert.deepEqual(scopesFor({ ok: false, reason: 'down' }, false), ['read'])
})
