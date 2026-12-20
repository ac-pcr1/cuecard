import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brandName, brandScript, DEFAULT_BRAND } from '../src/brand.js'

test('brand: env wins, then brand.json, then the default', () => {
  const dir = mkdtempSync(join(tmpdir(), 'brand-'))
  const saved = process.env.APP_NAME
  delete process.env.APP_NAME
  try {
    assert.equal(brandName(dir), DEFAULT_BRAND)
    writeFileSync(join(dir, 'brand.json'), JSON.stringify({ name: 'Digicart' }))
    assert.equal(brandName(dir), 'Digicart')
    process.env.APP_NAME = 'Other'
    assert.equal(brandName(dir), 'Other')
  } finally { if (saved === undefined) delete process.env.APP_NAME; else process.env.APP_NAME = saved }
})

test('brand: the served script carries the name safely', () => {
  const js = brandScript('A"B</script>')
  assert.ok(js.includes('window.BRAND'))
  assert.ok(js.includes(JSON.stringify('A"B</script>')))
})
