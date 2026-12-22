import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { pinProductionBindings } from '../scripts/pin-production-bindings.mjs'

const template = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8')
const d1 = '11111111-1111-1111-1111-111111111111'
const kv = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'

test('production config pins explicitly supplied dummy IDs while preserving the portable template', () => {
  const output = pinProductionBindings(template, d1, kv)
  assert.match(output, new RegExp('database_id = "' + d1 + '"'))
  assert.match(output, new RegExp('binding = "CACHE"\\nid = "' + kv + '"'))
  assert.equal(output.replace('database_id = "' + d1 + '"\n', '').replace('id = "' + kv + '"\n',''), template)
})

test('rejects missing, malformed, duplicated or previously pinned production bindings', () => {
  for (const [a,b] of [['bad',kv],[d1,'bad'],[undefined,kv],[d1,undefined]]) assert.throws(()=>pinProductionBindings(template,a,b))
  for (const source of [
    template.replace('name = "moeblog"', 'name = "wrong"'),
    template.replace('database_name = "moeblog"', 'database_name = "wrong"'),
    template.replace('binding = "DB"', 'binding = "WRONG"'),
    template.replace('binding = "CACHE"', ''),
    template.replace('binding = "DB"', 'binding = "DB"\nbinding = "DB"'),
    template + '\n[[kv_namespaces]]\nbinding="CACHE"',
    template.replace('binding = "CACHE"', 'binding = "CACHE"\nid = "stale"'),
    template.replace('binding = "DB"', 'binding = "DB"\npreview_database_id = "stale"'),
    template + '\n[[env.preview.kv_namespaces]]\nbinding="CACHE"',
  ]) assert.throws(()=>pinProductionBindings(source,d1,kv))
})
