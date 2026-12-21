import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { UpdateCheck, isNewer } from '../src/update.js'

const reply = (status: number, body: unknown) => async () => ({ ok: status >= 200 && status < 300, status, json: async () => body })

test('isNewer compares version numbers, not text', () => {
  assert.equal(isNewer('v0.7.1', '0.7.0'), true)
  assert.equal(isNewer('0.10.0', '0.9.9'), true)
  assert.equal(isNewer('0.7.0', '0.7.0'), false)
  assert.equal(isNewer('0.6.2', '0.7.0'), false)
  assert.equal(isNewer('nightly', '0.7.0'), false)
  assert.equal(isNewer('', '0.7.0'), false)
})

test('a check records the latest release and says when it is newer', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'upd-')), 'update.json')
  const u = new UpdateCheck(path, 'o/r', reply(200, { tag_name: 'v0.8.0', html_url: 'https://github.com/o/r/releases/tag/v0.8.0' }))
  u.start('0.7.0')
  const s = await u.check()
  assert.equal(s.latest, '0.8.0'); assert.equal(s.newer, true); assert.equal(s.error, '')
  assert.equal(s.enabled, false, 'off until turned on')
  assert.equal(JSON.parse(readFileSync(path, 'utf8')).latest, '0.8.0')
})

test('no release yet, a server error and a bad link are all handled quietly', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'upd-'))
  const none = new UpdateCheck(join(dir, 'a.json'), 'o/r', reply(404, {})); none.start('0.7.0')
  assert.equal((await none.check()).error, 'No release published yet')
  const down = new UpdateCheck(join(dir, 'b.json'), 'o/r', async () => { throw new Error('offline') }); down.start('0.7.0')
  assert.equal((await down.check()).error, 'Could not reach GitHub')
  const odd = new UpdateCheck(join(dir, 'c.json'), 'o/r', reply(200, { tag_name: 'v9.0.0', html_url: 'http://evil.example/x' })); odd.start('0.7.0')
  assert.equal((await odd.check()).url, '', 'only github.com links are kept')
})

test('the on/off choice is remembered', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'upd-')), 'update.json')
  const u = new UpdateCheck(path, 'o/r', reply(404, {})); u.setEnabled(true)
  assert.equal(new UpdateCheck(path).state().enabled, true)
})
