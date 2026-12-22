import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { Hono } from 'hono'
const hook = registerHooks({
  resolve(specifier, context, next) {
    return context.parentURL?.endsWith('.ts') && specifier.startsWith('.') && !specifier.endsWith('.ts') ? next(specifier + '.ts', context) : next(specifier, context)
  },
})
const { getSecret } = await import('../src/lib/secret.ts')
const { verifyPassword } = await import('../src/lib/auth.ts')
const { readBoundedBody } = await import('../src/lib/net.ts')
const { makeFetchKey, handleFetch } = await import('../src/modules/proxy/fetch.ts')
const { sourceProxyOrigins, isHostAllowed } = await import('../src/lib/sourceConfig.ts')
const { normalizePath, publicDrivePath, resolveConfig } = await import('../src/modules/drive/openlist.ts')
const { default: read } = await import('../src/modules/read/index.ts')
const { default: img } = await import('../src/modules/img/index.ts')
hook.deregister()

const base = 'https://book.example.org'
const noSecrets = { headers: null, cookie: null, token: null, account: null, password: null }
const row = { id: 3, source_url: base, rule_json: JSON.stringify({ url: base }), ...noSecrets }
function dbFor(source = row, cfg = noSecrets) {
  return { prepare(sql) {
    return { bind() { return this }, async first() {
      if (sql.includes('rule_json FROM book_sources')) return source
      if (sql.includes('FROM book_sources')) { assert.match(sql, /enabled = 1/); return cfg }
      return null
    }}
  }}
}
const envFor = (db) => ({ STREAM_SECRET: 'fixture-only-signing-key', SESSION_SECRET: 'fixture-only-session-key', DB: db })
const app = new Hono()
app.all('/proxy/fetch', handleFetch)
function proxyRequest(key, url, env, opts = {}) {
  const query = new URLSearchParams({ k: key, u: url })
  return app.request('/proxy/fetch?' + query, opts, env)
}

test('新部署必须显式配置后台密码，已设置环境密码仍可登录', async () => {
  const db = dbFor()
  assert.equal(await verifyPassword({}, db, 'admin'), false)
  assert.equal(await verifyPassword({ ADMIN_PASSWORD: 'fixture-password' }, db, 'fixture-password'), true)
  assert.equal(await verifyPassword({ ADMIN_PASSWORD: 'fixture-password' }, db, 'wrong'), false)
  // 明确配置的旧环境变量仍有效；仅去掉无配置时的固定密码 fallback。
  assert.equal(await verifyPassword({ ADMIN_PASSWORD: 'admin' }, db, 'admin'), true)
})

test('冷启动并发密钥读取胜出的 D1 权威值', async () => {
  let persisted = null, initialReads = 0, release
  const gate = new Promise(resolve => { release = resolve })
  const db = { prepare(sql) {
    let values
    return { bind(...args) { values = args; return this },
      async first() {
        if (++initialReads <= 2) { if (initialReads === 2) release(); await gate; return null }
        return { value: persisted }
      },
      async run() { assert.match(sql, /INSERT OR IGNORE/); persisted ??= values[1] },
    }
  } }
  const out = await Promise.all([getSecret({}, db, 'stream'), getSecret({}, db, 'stream')])
  assert.equal(out[0], out[1]); assert.equal(out[0], persisted)
  assert.equal(await getSecret({ STREAM_SECRET: 'new-explicit' }, db, 'stream'), 'new-explicit')
})

test('源签名严格按已启用源的 origin，动态域名可显式添加', async () => {
  const env = envFor(dbFor())
  const sign = (body, bindings = env) => read.request('/sign', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, bindings)
  assert.equal((await sign({ base: 'https://unrelated.example.org' })).status, 403)
  assert.equal((await sign({ base: 'https://unrelated.example.org', sourceId: 3 })).status, 403)
  assert.equal((await sign({ base: 'http://book.example.org', sourceId: 3 })).status, 403)
  assert.equal((await sign({ base, sourceId: 3 })).status, 200)
  assert.equal((await sign({ base: 'https://img.cuoceng.com/a.webp' })).status, 200)
  const origins = sourceProxyOrigins({ SOURCE_PROXY_ORIGINS: '{"book:3":["https://cdn.example.org:8443"]}' }, 'book', 3, row)
  assert.equal(isHostAllowed('https://cdn.example.org:8443/a', origins), true)
  assert.equal(isHostAllowed('https://cdn.example.org/a', origins), false)
})

test('代理不能改变已签名协议，停用源不发网络请求，可信正文仍可读取且隔离', async (t) => {
  const orig = globalThis.fetch
  t.after(() => { globalThis.fetch = orig })
  let calls = 0
  globalThis.fetch = async () => { calls++; return new Response('<html><p>' + '正文'.repeat(100) + '</p></html>', { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private' } }) }
  const env = envFor(dbFor())
  const key = await makeFetchKey(env, env.DB, base, '', 60, { kind: 'book', id: 3 })
  assert.equal((await proxyRequest(key, 'http://book.example.org/1', env)).status, 403)
  assert.equal((await proxyRequest(key, base + '/1', envFor(dbFor(row, null)))).status, 403)
  assert.equal(calls, 0)
  const res = await proxyRequest(key, base + '/1', env)
  assert.equal(res.status, 200)
  assert.match(await res.text(), /正文/)
  assert.match(res.headers.get('Content-Security-Policy'), /sandbox/)
  assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff')
  assert.match(res.headers.get('Cache-Control'), /no-store/)
})

test('凭据源禁止跨源重定向且配置变更后不能向旧 origin 转发', async (t) => {
  const orig = globalThis.fetch
  t.after(() => { globalThis.fetch = orig })
  let calls = 0
  globalThis.fetch = async (url, init) => {
    calls++
    assert.equal(url, base + '/chapter')
    assert.equal(init.headers.get('authorization'), 'Bearer fixture-token')
    return new Response(null, { status: 307, headers: { Location: 'https://other.example.org/' } })
  }
  const cfg = { ...noSecrets, token: 'fixture-token', source_url: base, policy_rule: row.rule_json }
  const env = { ...envFor(dbFor(row, cfg)), SOURCE_PROXY_POLICIES: JSON.stringify({ 'book:3': [{ origin: base, path: '/chapter', methods: ['GET'], credentials: true, headers: ['authorization'] }] }) }
  const key = await makeFetchKey(env, env.DB, base, '', 60, { kind: 'book', id: 3 })
  assert.equal((await proxyRequest(key, base + '/chapter', env)).status, 403)
  assert.equal(calls, 1)
  const updated = { ...cfg, source_url: 'https://new.example.org', policy_rule: '{}' }
  assert.equal((await proxyRequest(key, base + '/chapter', envFor(dbFor(row, updated)))).status, 403)
  assert.equal(calls, 1)
})

test('未知大小的响应按实际字节检查，悬停响应按期限停止', async () => {
  const big = new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(6)); c.close() } }))
  await assert.rejects(readBoundedBody(big, 5), /响应过大/)
  let cancelled = false
  const stalled = new Response(new ReadableStream({ cancel() { cancelled = true } }))
  await assert.rejects(readBoundedBody(stalled, 10, 10), /响应超时/)
  assert.equal(cancelled, true)
  assert.deepEqual([...new Uint8Array(await readBoundedBody(new Response('abc'), 3))], [97, 98, 99])
})

test('网盘路径必须留在公开目录，保留合法中文和空格路径；KV 故障能登录', async (t) => {
  for (const path of ['/../private', '/%2e%2e/private', '/%252e%252e/private', '/a\\..\\b', '/some/./dir']) assert.equal(normalizePath(path), null, path)
  assert.equal(publicDrivePath({ root: '/published' }, '/漫画/第一页 1.jpg'), '/published/漫画/第一页 1.jpg')
  assert.equal(publicDrivePath({ root: '/published' }, '/'), '/published')
  const orig = globalThis.fetch
  t.after(() => { globalThis.fetch = orig })
  globalThis.fetch = async (_url, init) => {
    assert.equal(init.redirect, 'manual')
    return Response.json({ data: { token: 'fixture-token' } })
  }
  const db = { prepare() { return { async all() { return { results: [
    { key: 'openlist_url', value: 'https://drive.example.org' },
    { key: 'openlist_user', value: 'fixture-user' },
    { key: 'openlist_pass', value: 'fixture-pass' },
    { key: 'openlist_public_root', value: '/published' }
  ] } } } } }
  const result = await resolveConfig({ CACHE: { async get() { throw Error('quota') }, async put() { throw Error('quota') } } }, db)
  assert.equal(result.cfg.root, '/published')
  assert.equal(result.cfg.token, 'fixture-token')
})

test('R2 与 Telegram 不读取未登记的资源', async () => {
  const db = dbFor()
  const env = { DB: db, IMG_BUCKET: { get() { assert.fail('未知资源不触发存储请求') } } }
  const mounted = new Hono()
  mounted.route('/api/img', img)
  assert.equal((await mounted.request('/api/img/r2/202601/abcdef.jpg', {}, env)).status, 404)
  assert.equal((await mounted.request('/api/img/tg/unknown', {}, env)).status, 404)
})


test('显式批准 CDN 的匿名 GET 可安全跨源，不传 Referer 或自定义请求头', async (t) => {
  const orig = globalThis.fetch
  t.after(() => { globalThis.fetch = orig })
  const env = { ...envFor(dbFor()), SOURCE_PROXY_ORIGINS: '{"book:3":["https://cdn.example.org"]}' }
  const key = await makeFetchKey(env, env.DB, base, base, 60, { kind: 'book', id: 3 })
  let calls = 0
  globalThis.fetch = async (url, init) => {
    calls++
    if (calls === 1) return new Response(null, { status: 302, headers: { Location: 'https://cdn.example.org/content' } })
    assert.equal(url, 'https://cdn.example.org/content')
    assert.equal(init.headers.has('referer'), false)
    assert.equal(init.headers.has('authorization'), false)
    return new Response('fixture', { headers: { 'Content-Type': 'text/plain' } })
  }
  const res = await proxyRequest(key, base + '/chapter', env)
  assert.equal(res.status, 200)
  assert.equal(await res.text(), 'fixture')
  assert.equal(calls, 2)
})
