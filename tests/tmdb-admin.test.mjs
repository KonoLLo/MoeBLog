import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { loadModule } from './load-module.mjs'

const { default: app } = await loadModule('src/index.ts')
const admin = '/api/video/admin/tmdb'
const config = '/api/blog/admin/config'
const key = 'fixture-first-api-key'
const token = 'fixture.second.token'
const workerKey = 'fixture-worker-api-key'
const workerToken = 'fixture-worker-token'
const rejected = 'fixture-invalid-key'
const today = Date.now()
let day = 0

async function fixture(t, secrets = {}) {
  // 每个内存库独立触发一次 Worker 的每日建表检查。
  day++
  t.mock.method(Date, 'now', () => today + day * 86_400_001)
  const sql = new DatabaseSync(':memory:')
  t.after(() => sql.close())
  const DB = {
    prepare(query, args = []) {
      const all = () => {
        const results = sql.prepare(query).all(...args)
        return { results, meta: sql.prepare('SELECT changes() AS changes').get() }
      }
      return { bind: (...params) => DB.prepare(query, params), all, first: () => all().results[0] ?? null, run: all }
    },
    batch(statements) {
      sql.exec('BEGIN')
      try {
        const results = statements.map(stmt => stmt.all())
        sql.exec('COMMIT')
        return results
      } catch (e) { sql.exec('ROLLBACK'); throw e }
    },
  }
  const kv = []
  const env = {
    DB, SESSION_SECRET: 'offline', ADMIN_PASSWORD: 'offline', ...secrets,
    CACHE: { get() {}, put(...values) { kv.push(values) }, delete() {} },
  }
  const edge = new Map()
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'caches')
  Object.defineProperty(globalThis, 'caches', { configurable: true, value: { default: {
    match(id) { return edge.get(id)?.clone() },
    async put(id, response) { edge.set(id, response) },
  } } })
  t.after(() => saved ? Object.defineProperty(globalThis, 'caches', saved) : delete globalThis.caches)
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const target = new URL(url)
    const authorization = new Headers(init.headers).get('Authorization')
    calls.push([target.searchParams.get('api_key'), authorization])
    assert.equal(target.origin + target.pathname, 'https://api.themoviedb.org/3/trending/all/week')
    if (target.searchParams.get('api_key') === rejected) return new Response(rejected, { status: 401 })
    if (target.searchParams.get('api_key') === 'fixture-redirect') return Response.redirect('https://example.invalid/fixture-redirect', 302)
    if (target.searchParams.get('api_key') === 'fixture-unavailable') throw Error(url)
    if (target.searchParams.get('api_key') === 'fixture-no-posters') return Response.json({ results: [] })
    return Response.json({ results: [{
      id: calls.length, media_type: 'movie', adult: false, title: '本周电影', backdrop_path: '/movie.jpg',
    }] })
  })
  const login = await app.request('/api/auth/login', { method: 'POST', body: JSON.stringify({ password: 'offline' }) }, env)
  assert.equal(login.status, 200)
  const cookie = login.headers.get('set-cookie').split(';')[0]
  const stored = () => sql.prepare("SELECT value FROM site_config WHERE key='_video_tmdb'").get()?.value
  async function request(path = admin, method = 'GET', body, status = 200, owner = true) {
    const pending = []
    const response = await app.request(path, {
      method, headers: { cookie: owner ? cookie : '', 'content-type': 'application/json' }, body: JSON.stringify(body),
    }, env, { waitUntil(p) { pending.push(p) } })
    await Promise.all(pending)
    assert.equal(response.status, status, method + ' ' + path)
    if (path === admin) assert.equal(response.headers.get('cache-control'), 'private, no-store')
    const json = await response.json()
    assert.doesNotMatch(JSON.stringify([json, [...response.headers], kv, [...edge.keys()]]), /fixture[-.]|encrypted/)
    return json
  }
  const guest = path => request(path, 'GET', undefined, 200, false)
  const sites = () => guest('/api/video/sites')
  const week = async () => (await guest('/api/video/trending')).items.map(item => item.id)
  function coldStart() {
    // 新的 D1 绑定对象绕过按实例复用的密文，同一内存数据库仍保留之前的配置。
    env.DB = { ...DB }
    edge.clear()
  }
  return { request, stored, guest, sites, week, edge, calls, coldStart }
}

test('TMDB 仅限管理员设置，通用配置隔离密文，校验失败保留原值', async t => {
  const { request, stored, guest, sites, week, calls } = await fixture(t)
  for (const method of ['GET', 'PUT', 'DELETE']) {
    await request(admin, method, method === 'PUT' ? { key } : undefined, 401, false)
  }
  assert.equal((await sites()).trendingEnabled, false)
  assert.deepEqual(await week(), [])
  await request(admin, 'PUT', { key: 'invalid' }, 400)
  assert.equal(calls.length, 0)
  const status = await request(admin, 'PUT', { key })
  assert.deepEqual(status, { source: 'admin', kind: 'key', hasEnv: false, revision: status.revision })
  const before = stored()
  const record = JSON.parse(before)
  assert.deepEqual(Object.keys(record).sort(), ['encrypted', 'kind', 'revision'])
  assert.equal(record.revision, status.revision)
  assert.ok(record.encrypted.length > key.length)
  assert.ok(!before.includes(key) && !Buffer.from(record.encrypted, 'base64').includes(key))
  for (const data of [await request(config), await guest('/api/site-config')]) {
    assert.ok(!JSON.stringify(data).includes('_video_tmdb'))
    assert.ok(!JSON.stringify(data).includes(record.encrypted))
  }
  await request(config + '/_video_tmdb', 'PUT', { value: 'replace' }, 400)
  await request(config, 'PUT', { values: { _video_tmdb: 'replace' } }, 400)
  for (const [bad, code] of [[rejected, 400], ['fixture-unavailable', 502], ['fixture-no-posters', 502]]) {
    await request(admin, 'PUT', { key: bad }, code)
    assert.equal(stored(), before)
    assert.deepEqual(await request(), status)
    assert.deepEqual(await week(), [1])
  }
  assert.equal(calls.length, 4)
  assert.equal((await request(admin, 'DELETE')).source, 'none')
  assert.equal(stored(), undefined)
  assert.equal((await sites()).trendingEnabled, false)
  assert.deepEqual(await week(), [])
  assert.equal(calls.length, 4)
})

test('TMDB 验证遇到跳转不再请求下一站，保留已有密钥和周榜', async t => {
  const { request, stored, calls, week } = await fixture(t)
  await request(admin, 'PUT', { key })
  const before = stored()
  await request(admin, 'PUT', { key: 'fixture-redirect' }, 502)
  assert.equal(stored(), before)
  assert.deepEqual(await week(), [1])
  assert.deepEqual(calls, [[key, null], ['fixture-redirect', null]])
})

test('后台密钥优先，校验复用周榜，更新立即切换缓存，移除恢复 Worker Token', async t => {
  const { request, sites, week, edge, calls, coldStart } = await fixture(t, { TMDB_READ_TOKEN: workerToken, TMDB_API_KEY: workerKey })
  assert.equal((await request()).source, 'env')
  assert.equal((await sites()).trendingEnabled, true)
  assert.deepEqual(await week(), [1])
  const first = await request(admin, 'PUT', { key })
  assert.equal(first.hasEnv, true)
  assert.equal((await sites()).trendingRevision, first.revision)
  assert.deepEqual(await week(), [2])
  const next = await request(admin, 'PUT', { key: ' Bearer ' + token + ' ' })
  assert.equal(next.kind, 'token')
  assert.notEqual(next.revision, first.revision)
  assert.equal((await sites()).trendingRevision, next.revision)
  assert.deepEqual(await week(), [3])
  assert.deepEqual(calls, [[null, 'Bearer ' + workerToken], [key, null], [null, 'Bearer ' + token]])
  assert.equal(edge.size, 3)
  for (const response of edge.values()) {
    assert.equal(response.headers.get('cache-control'), 'public, max-age=10800')
    assert.doesNotMatch(await response.clone().text(), /fixture[-.]|encrypted/)
  }
  // 模拟另一个没有缓存的边缘节点，确认实际能解密并回源。
  coldStart()
  assert.deepEqual(await week(), [4])
  assert.deepEqual(await week(), [4])
  assert.deepEqual(calls.at(-1), [null, 'Bearer ' + token])
  assert.equal((await request(admin, 'DELETE')).source, 'env')
  assert.deepEqual(await week(), [5])
  assert.deepEqual(calls.at(-1), [null, 'Bearer ' + workerToken])
})

test('只设置 Worker API Key 时继续使用旧配置', async t => {
  const { request, week, calls } = await fixture(t, { TMDB_API_KEY: workerKey })
  assert.equal((await request()).kind, 'key')
  assert.deepEqual(await week(), [1])
  assert.deepEqual(calls, [[workerKey, null]])
})
