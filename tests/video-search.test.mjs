import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { setImmediate } from 'node:timers/promises'
import test from 'node:test'
import { loadModule } from './load-module.mjs'

const { default: video } = await loadModule('src/modules/video/index.ts')
const { aggregateSearch, loadVideoSearchScope } = await loadModule('web/src/features/video/videoSearch.ts')

function replace(t, name, value) {
  const old = Object.getOwnPropertyDescriptor(globalThis, name)
  Object.defineProperty(globalThis, name, { configurable: true, value })
  t.after(() => old ? Object.defineProperty(globalThis, name, old) : delete globalThis[name])
}

function fixture(t) {
  const sql = new DatabaseSync(':memory:')
  t.after(() => sql.close())
  sql.exec(`CREATE TABLE video_sites (id INTEGER PRIMARY KEY, name TEXT, api_url TEXT, protocol TEXT,
      enabled INTEGER, timeout_ms INTEGER, is_special INTEGER, sort_order INTEGER)`)
  for (let i = 1; i <= 9; i++) {
    sql.prepare("INSERT INTO video_sites VALUES (?, ?, ?, 'json', ?, ?, ?, NULL)")
      .run(i, '站' + i, 'https://s' + i + '.example/secret', +(i !== 9), i === 4 ? 20 : 5000, +(i === 8))
  }
  const DB = { prepare(query, args = []) {
    return { bind: (...params) => DB.prepare(query, params), all: () => ({ results: sql.prepare(query).all(...args) }) }
  } }
  const request = path => video.request(path, {}, { DB }, { waitUntil() {} })
  const edge = new Map()
  replace(t, 'caches', { default: {
    match: req => edge.get(req.url)?.clone(),
    put: async (req, res) => edge.set(req.url, res),
  } })
  const store = new Map()
  replace(t, 'sessionStorage', { getItem: key => store.get(key), setItem: (key, value) => store.set(key, value) })
  return { sql, request, edge, store }
}

test('同批快源先到，超时与错误不缓存，浏览器只重试失败源，实时配置变化使缓存失效', async t => {
  const { sql, request, edge, store } = fixture(t)
  const batches = []
  const calls = []
  const slow = Promise.withResolvers()
  const fast = Promise.withResolvers()
  let recovered = false
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.startsWith('/api/video')) {
      if (url.includes('/search?')) batches.push(new URL(url, 'https://app.example').searchParams.get('ids'))
      return request(url.slice('/api/video'.length))
    }
    const id = Number(new URL(url).hostname[1])
    calls.push(id)
    if (id === 1) await slow.promise
    if (id === 3) return Response.json({ list: [] })
    if (!recovered && id === 4) await new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(Error(url))))
    if (!recovered && id === 5) return Response.json({ code: 0, msg: '接口关闭 ' + url })
    return Response.json({ list: [{ vod_name: '影片', vod_id: id }] })
  })
  const { ids, levels, version } = await loadVideoSearchScope()
  assert.deepEqual(ids, [1,2,3,4,5,6,7])
  assert.equal(levels.get(8), true)
  assert.ok(version)
  const snapshots = []
  let issues
  const options = { version, onIssues: rows => { issues = rows } }
  const search = aggregateSearch('影片', ids, (_, done, total, raw) => {
    snapshots.push({ done, total, raw })
    if (raw.some(row => row.siteId === 2)) fast.resolve()
  }, undefined, options)
  await fast.promise
  assert.equal(snapshots.at(-1).raw.some(row => row.siteId === 1), false)
  slow.resolve()
  const results = await search
  assert.deepEqual(batches, ['1,2,3,4,5,6', '7'])
  assert.deepEqual(calls.toSorted(), ids)
  assert.equal(results[0].sources.length, 4)
  assert.deepEqual(snapshots.map(row => row.done), ids)
  assert.equal(snapshots.at(-1).total, 7)
  assert.equal(edge.size, 5)
  assert.deepEqual(issues.sort((a,b) => a.siteId - b.siteId).map(i => i.reason), ['empty', 'timeout', 'unavailable'])
  assert.equal(JSON.stringify([...store]).includes('secret'), false)
  recovered = true
  const retried = await aggregateSearch('影片', [4,5], undefined, undefined, { ...options, retry: true })
  assert.equal(retried[0].sources.length, 2)
  assert.equal(batches[2], '4,5')
  assert.deepEqual(calls.slice(7).toSorted(), [4,5])
  const cached = await aggregateSearch('影片', ids, undefined, undefined, options)
  assert.equal(cached[0].sources.length, 6)
  assert.equal(batches.length, 3)
  assert.deepEqual(issues, [{ siteId: 3, siteName: '站3', reason: 'empty' }])

  sql.exec("UPDATE video_sites SET api_url = 'https://s2.example/new-secret' WHERE id = 2")
  const changed = await loadVideoSearchScope()
  assert.notEqual(changed.version, version)
  const before = calls.length
  await aggregateSearch('影片', ids, undefined, undefined, changed)
  assert.deepEqual(calls.slice(before), [2])
  sql.exec('UPDATE video_sites SET is_special = 1 WHERE id = 2')
  assert.notEqual((await loadVideoSearchScope()).version, changed.version)
  assert.doesNotMatch(await (await request('/source-levels')).text(), /secret/)
  const json = await (await request('/search?q=影片&ids=2,8,9,3,1,4,5')).json()
  assert.deepEqual(json.sites.map(row => row.siteId), [1,3,4])
  assert.deepEqual(json.items.map(row => row.siteId), [1,4])
  assert.equal(json.query, '影片')
  assert.equal(calls.length, before + 1)
})

test('UTF-8 拆包、重复行、越界行和断流不丢失成功结果，也不会自动补搜失败站', async t => {
  const item = { siteId: 1, siteName: '甲', name: '测试片', vodId: '1' }
  const row = { siteId: 1, site: '甲', ok: true, items: [item] }
  const bytes = new TextEncoder().encode([row, row, { ...row, siteId: 9 }].map(x => JSON.stringify(x)).join('\n') + '\n{')
  const calls = []
  t.mock.method(globalThis, 'fetch', async path => {
    calls.push(path)
    return new Response(new ReadableStream({ start(ctrl) {
      for (const byte of bytes) ctrl.enqueue(Uint8Array.of(byte))
      ctrl.close()
    } }), { headers: { 'content-type': 'application/x-ndjson' } })
  })
  let issues
  const rows = await aggregateSearch('测 试片', [1,2], undefined, undefined, { onIssues: value => { issues = value } })
  assert.equal(calls.length, 1)
  assert.deepEqual(issues, [{ siteId: 2, siteName: '', reason: 'unavailable' }])
  assert.equal(rows[0].name, '测试片')
})

test('兼容旧批量响应，补搜只查成功站且仅保留标准化片名完全匹配项', async t => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(new URL(url, 'https://app.example').searchParams.get('ids'))
    if (calls.length === 1) return Response.json({ items: [], sites: [
      { siteId: 1, site: '甲', ok: true }, { siteId: 2, site: '乙', ok: false, reason: 'timeout' },
    ] })
    return Response.json({ items: ['动作片','动片'].map(name => ({ siteId: 1, siteName: '甲', vodId: name, name })) })
  })
  let issues
  const rows = await aggregateSearch('动作 片', [1,2], undefined, undefined, { onIssues: value => { issues = value } })
  assert.deepEqual(calls, ['1,2', '1'])
  assert.deepEqual(rows.map(row => row.name), ['动作片'])
  assert.deepEqual(issues, [{ siteId: 2, siteName: '乙', reason: 'timeout' }])
})

test('取消搜索后禁止继续回调和写缓存', async t => {
  const { store } = fixture(t)
  const ctrl = new AbortController()
  const response = Promise.withResolvers()
  t.mock.method(globalThis, 'fetch', () => response.promise)
  let count = 0
  const search = aggregateSearch('甲', [1], () => count++, ctrl.signal, { version: 'abc' })
  await setImmediate()
  ctrl.abort()
  response.resolve(Response.json({ items: [] }))
  await assert.rejects(search, { name: 'AbortError' })
  assert.equal(count, 0)
  assert.equal(store.size, 0)
})

test('会话缓存只返回本次指定的源，过期或缺少版本时重新请求', async t => {
  fixture(t)
  const calls = []
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  t.mock.method(globalThis, 'fetch', async url => {
    const ids = new URL(url, 'https://app.example').searchParams.get('ids')
    calls.push(ids)
    return Response.json({ items: ids.split(',').map(id => ({
      siteId: Number(id), siteName: id, vodId: id, name: '影片',
    })) })
  })
  const run = (ids, version) => aggregateSearch('影片', ids, undefined, undefined, { version })
  await run([1,2], 'v1')
  const cached = await run([2], 'v1')
  assert.deepEqual(cached[0].sources.map(src => src.siteId), [2])
  assert.deepEqual(calls, ['1,2'])
  now += 120_001
  await run([2], 'v1')
  await run([2])
  assert.deepEqual(calls, ['1,2', '2', '2'])
})

test('大量视频源并发最多三批，取消时不再发送排队的请求', async t => {
  const ids = Array.from({ length: 37 }, (_, i) => i + 1)
  const ctrl = new AbortController()
  const release = Promise.withResolvers()
  const calls = []
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(new URL(url, 'https://app.example').searchParams.get('ids'))
    await release.promise
    return Response.json({ items: [] })
  })
  const pending = aggregateSearch('片名', ids, undefined, ctrl.signal)
  await setImmediate()
  assert.deepEqual(calls, ['1,2,3,4,5,6', '7,8,9,10,11,12', '13,14,15,16,17,18'])
  ctrl.abort()
  release.resolve()
  await assert.rejects(pending, {name:'AbortError'})
  assert.equal(calls.length, 3)
})

test('列表增量回调在命中会话缓存时仍可按原始来源筛选', async t => {
  fixture(t)
  const calls = []
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(url)
    return Response.json({ items: [1, 2].map(siteId => ({
      siteId, siteName: '站' + siteId, name: '山海', vodId: String(siteId),
    })) })
  })
  const snapshots = []
  const options = { version: 'a', onRows: (rows, done, total) => snapshots.push([rows.length, done, total]) }
  for (let i = 0; i < 2; i++) await aggregateSearch('山海', [1, 2], undefined, undefined, options)
  assert.equal(calls.length, 1)
  assert.deepEqual(snapshots, [[1,1,2],[2,2,2],[1,1,2],[2,2,2]])
})
