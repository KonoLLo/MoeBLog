import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const dir = mkdtempSync(join(tmpdir(), 'moeblog-cache-test-'))
after(() => rmSync(dir, { recursive: true, force: true }))
// Compile just the dependency-free cache modules for Node 20 compatibility.
execFileSync(process.execPath, [
  require.resolve('typescript/bin/tsc'),
  '--target', 'ES2022', '--module', 'commonjs', '--skipLibCheck',
  '--outDir', dir, fileURLToPath(new URL('../web/src/lib/sessionCache.ts', import.meta.url)),
], { stdio: 'inherit' })

const { cacheGet, cacheSet, cacheDelete, cacheDeletePrefix, cacheClear, cached } =
  require(join(dir, 'sessionCache.js'))

beforeEach(cacheClear)
const ttl = 60_000
function deferred() {
  let resolve
  const promise = new Promise(r => { resolve = r })
  return { resolve, promise }
}

test('normal concurrent reads share a request and reuse its result', async () => {
  let calls = 0
  const pending = deferred()
  const loader = () => { calls++; return pending.promise }
  const first = cached('read', ttl, loader)
  const second = cached('read', ttl, loader)
  pending.resolve('result')
  assert.deepEqual(await Promise.all([first, second]), ['result', 'result'])
  assert.equal(await cached('read', ttl, loader), 'result')
  assert.equal(calls, 1)
})

test('refresh starts a new request; late older result cannot overwrite it', async () => {
  const old = deferred()
  const initial = cached('read', ttl, () => old.promise)
  cacheDelete('read')
  let called = false
  const refreshed = cached('read', ttl, async () => { called = true; return 'new' })
  assert.equal(called, true)
  assert.equal(await refreshed, 'new')
  old.resolve('old')
  assert.equal(await initial, 'old')
  assert.equal(cacheGet('read'), 'new')
})

test('one cancelled waiter does not interrupt the other', async () => {
  const pending = deferred()
  const ctrl = new AbortController()
  let shared
  const first = cached('read', ttl, signal => { shared = signal; return pending.promise }, ctrl.signal)
  const second = cached('read', ttl, () => assert.fail('unexpected second loader'))
  ctrl.abort()
  await assert.rejects(first, { name: 'AbortError' })
  assert.equal(shared.aborted, false)
  pending.resolve('result')
  assert.equal(await second, 'result')
  assert.equal(cacheGet('read'), 'result')
})

test('prefix invalidation does not rejoin old matching requests', async () => {
  const old = deferred()
  const initial = cached('comic:source', ttl, () => old.promise)
  cacheSet('video:other', 'keep', ttl)
  cacheDeletePrefix('comic:')
  assert.equal(cacheGet('video:other'), 'keep')
  assert.equal(await cached('comic:source', ttl, async () => 'new'), 'new')
  old.resolve('old')
  await initial
  assert.equal(cacheGet('comic:source'), 'new')
})

test('clear prevents old in-flight results from repopulating the cache', async () => {
  const old = deferred()
  const initial = cached('read', ttl, () => old.promise)
  cacheClear()
  old.resolve('old')
  await initial
  assert.equal(cacheGet('read'), undefined)
})

test('aborted requests whose loaders ignore cancellation do not write stale results', async () => {
  const old = deferred()
  const ctrl = new AbortController()
  const initial = cached('read', ttl, () => old.promise, ctrl.signal)
  ctrl.abort()
  await assert.rejects(initial, { name: 'AbortError' })
  await cached('read', ttl, async () => 'new')
  old.resolve('old')
  await old.promise
  assert.equal(cacheGet('read'), 'new')
})

test('cache preserves recently used entries under capacity pressure', () => {
  for (let i = 0; i < 500; i++) cacheSet('key' + i, i, ttl)
  assert.equal(cacheGet('key0'), 0)
  cacheSet('extra', 500, ttl)
  assert.equal(cacheGet('key0'), 0)
  assert.equal(cacheGet('key1'), undefined)
})

test('expired entries are removed before evicting still-valid items', () => {
  const originalNow = Date.now
  try {
    let now = 0
    Date.now = () => now
    cacheSet('keep', 'valid', ttl)
    for (let i = 0; i < 499; i++) cacheSet('old' + i, i, 1)
    now = 2
    cacheSet('extra', 'new', ttl)
    assert.equal(cacheGet('keep'), 'valid')
    assert.equal(cacheGet('old0'), undefined)
  } finally {
    Date.now = originalNow
  }
})

test('reading a cached entry does not extend its expiration', () => {
  const originalNow = Date.now
  try {
    let now = 0
    Date.now = () => now
    cacheSet('key', 'value', 10)
    now = 9
    assert.equal(cacheGet('key'), 'value')
    now = 10
    assert.equal(cacheGet('key'), undefined)
  } finally {
    Date.now = originalNow
  }
})
