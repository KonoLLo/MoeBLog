import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { compileScript, parse } from 'vue/compiler-sfc'
import { loadModule } from './load-module.mjs'

const { normalizeEmbyUrl } = await loadModule('shared/media/emby.ts')
const { default: app } = await loadModule('src/index.ts')
const endpoint = '/api/video/admin/emby'
const home = { name: '家庭', url: 'https://private.example.org/media', enabled: true }
const other = { name: '备用', url: 'https://other.example.org', enabled: true }
const grant = { userId: 'fixture-user', name: '测试观众', token: 'fixture-access-token', url: home.url }
const today = Date.now()
let day = 0

test('Emby 只保留 HTTPS 基地址及反代子路径，HTTP 限本机开发', () => {
  for (const [value, expected] of [
    [' https://Private.example.org:443/media/Emby/// ', home.url],
    ['https://private.example.org/media/', home.url],
    ['https://other.example.org/emby', other.url],
    ['http://localhost:8096/emby/', 'http://localhost:8096'],
    ['http://127.0.0.1:8096', 'http://127.0.0.1:8096'],
    ['http://[::1]/emby', 'http://[::1]'],
  ]) assert.equal(normalizeEmbyUrl(value), expected)
  for (const value of [null, false, {}, '/relative', '//localhost', 'https:///example.org', 'file:///folder',
    'http://192.168.0.1', 'http://localhost.example.org', 'http://127.1', 'http://[::2]', 'https://a:b@example.org',
    'https://@example.org', 'https://example.org?', 'https://example.org#', 'https://example.org/emby?api_key=x',
    'https://example.org/#token', 'https://example.org/\npath', 'https://example.org/' + 'x'.repeat(2048),
  ]) assert.equal(normalizeEmbyUrl(value), '', String(value))
})

async function fixture(t) {
  // 每个用例使用独立的内存库，跨过 Worker 每日一次的建表检查。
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
    DB, SESSION_SECRET: 'offline', ADMIN_PASSWORD: 'offline',
    CACHE: { get() {}, put(...values) { kv.push(values) }, delete() {} },
  }
  const upstream = t.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected fetch') })
  async function login() {
    const res = await app.request('/api/auth/login', { method: 'POST', body: JSON.stringify({ password: 'offline' }) }, env)
    assert.equal(res.status, 200)
    return res.headers.get('set-cookie').split(';')[0]
  }
  const cookie = await login()
  t.after(() => {
    assert.equal(upstream.mock.callCount(), 0)
    assert.doesNotMatch(JSON.stringify(kv), /private\.example|other\.example|fixture-access-token|fixture-user|测试观众/)
  })
  const as = session => async (method = 'GET', suffix = '', data, status = 200, contentType = 'application/json') => {
    const res = await app.request(endpoint + suffix, {
      method, headers: { cookie: session, 'Content-Type': contentType },
      body: JSON.stringify(data),
    }, env)
    assert.equal(res.headers.get('cache-control'), 'private, no-store')
    const json = await res.json()
    assert.equal(res.status, status, JSON.stringify(json))
    if (status !== 200 || (!suffix.endsWith('/access') && suffix.split('?')[0] !== '/session'))
      assert.doesNotMatch(JSON.stringify(json), /fixture-access-token|fixture-user|测试观众/)
    return json.servers ?? json
  }
  return { sql, request: as(cookie), guest: as(''), as, cookie, login, env }
}

test('后台 Emby 服务器独立建表，管理员才能读写，切换、停用或删除时始终保留唯一适用的默认项', async t => {
  const { sql, request, guest, env } = await fixture(t)
  const migration = readFileSync(new URL('../migrations/0024_emby_servers.sql', import.meta.url), 'utf8')
  const schema = () => sql.prepare("SELECT sql FROM sqlite_master WHERE name = 'emby_servers'").get().sql.replace(/\s+/g, ' ')
  const initial = schema()
  sql.exec('DROP TABLE emby_servers')
  sql.exec(migration)
  sql.exec(migration)
  assert.equal(schema(), initial)
  for (const [method, suffix] of [['GET', ''], ['POST', ''], ['PUT', '/abc'], ['DELETE', '/abc'], ['PUT', '/abc/default']])
    await guest(method, suffix, undefined, 401)
  await request('POST', '', home, 415, 'text/plain')
  for (const bad of [{ name: ' ' }, { name: 'x'.repeat(41) }, { enabled: 'false' }, { url: 'http://bad.example' },
    { url: home.url + '?api_key=private' }, { password: 'private' }, { token: 'private' }, { apiKey: 'private' },
    { bound: true }, { credential: 'private' }])
    await request('POST', '', { ...home, ...bad }, 400)
  assert.deepEqual(await request(), [])
  const [first] = await request('POST', '', { ...home, url: home.url + '/emby/' }, 201)
  assert.ok(first.id)
  assert.deepEqual(first, { ...home, id: first.id, isDefault: true, bound: false })
  await request('POST', '', home, 409)
  const [, second] = await request('POST', '', other, 201)
  assert.deepEqual(second, { ...other, id: second.id, isDefault: false, bound: false })
  const defaults = rows => rows.filter(s => s.isDefault).map(s => s.id)
  const a = '/' + first.id, b = '/' + second.id
  await request('POST', a + '/bind', grant)
  assert.deepEqual(await request(), [{ ...first, bound: true }, second])
  assert.deepEqual(defaults(await request('PUT', b + '/default')), [second.id])
  await request('PUT', b, home, 409)
  assert.deepEqual(defaults(await request('PUT', b, { ...other, enabled: false })), [first.id])
  await request('PUT', b + '/default', {}, 404)
  assert.deepEqual(defaults(await request('PUT', a, { ...home, enabled: false })), [])
  assert.deepEqual(defaults(await request('PUT', b, other)), [second.id])
  assert.deepEqual(defaults(await request('PUT', a, { ...home, name: '改名' })), [second.id])
  assert.deepEqual(defaults(await request('DELETE', b)), [first.id])
  assert.deepEqual(await request(), [{ ...first, name: '改名', bound: true }])
  assert.deepEqual(await request('GET', a + '/access'), { ...grant, id: first.id })
  const [changed] = await request('PUT', a, other)
  assert.notEqual(changed.id, first.id)
  assert.deepEqual(await request(), [{ ...other, id: changed.id, isDefault: true, bound: false }])
  assert.equal(sql.prepare('SELECT credential FROM emby_servers').get().credential, null)
  await request('GET', a + '/access', undefined, 404)
  await request('GET', '/' + changed.id + '/access', undefined, 404)
  await request('POST', a + '/bind', grant, 409)
  await request('POST', '/' + changed.id + '/bind', grant, 409)
  await request('DELETE', a, undefined, 404)
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM site_config WHERE value LIKE '%example.org%'").get().n, 0)
  for (const path of ['/api/site-config', '/api/video/home']) {
    const res = await app.request(path, {}, env, { waitUntil() {} })
    assert.equal(res.status, 200)
    assert.doesNotMatch(await res.text(), /private\.example|other\.example/)
  }
  assert.deepEqual(await request('DELETE', '/' + changed.id), [])
})

test('后台最多保存 20 台服务器，拒绝超额添加且保留已有配置', async t => {
  const { request } = await fixture(t)
  for (let i = 0; i < 20; i++) await request('POST', '', { ...home, url: home.url + '/' + i }, 201)
  const before = await request()
  assert.equal(before.length, 20)
  await request('POST', '', other, 409)
  assert.deepEqual(await request(), before)
})

test('视频页首次连接只返回一个已启用并绑定的服务器，优先选本标签指定项', async t => {
  const { request, guest } = await fixture(t)
  const load = (preferred = '') => request('GET', '/session' + (preferred ? '?preferred=' + preferred : ''))
  await guest('GET', '/session', undefined, 401)
  assert.deepEqual(await load(), { server: null })
  const [first] = await request('POST', '', home, 201)
  const [, second] = await request('POST', '', other, 201)
  assert.deepEqual(await load(), { server: null })
  const secondGrant = { ...grant, url: other.url, userId: 'other-user', token: 'fixture-access-token-2' }
  const primary = { server: { ...first, bound: true }, access: { ...grant, id: first.id } }
  const backup = { server: { ...second, bound: true }, access: { ...secondGrant, id: second.id } }
  await request('POST', '/' + second.id + '/bind', secondGrant)
  assert.deepEqual(await load(first.id), backup)
  await request('POST', '/' + first.id + '/bind', grant)
  assert.deepEqual(await load(), primary)
  assert.deepEqual(await load('missing'), primary)
  assert.deepEqual(await load(second.id), backup)
  await guest('GET', '/session?preferred=' + first.id, undefined, 401)
  await request('GET', '/session?preferred=not%20an%20id', undefined, 400)
  await request('GET', '/session?preferred=a&preferred=b', undefined, 400)
  await request('PUT', '/' + second.id, { ...other, enabled: false })
  assert.deepEqual(await load(second.id), primary)
  await request('DELETE', '/' + first.id + '/bind')
  assert.deepEqual(await load(first.id), { server: null })
})

test('Emby 绑定仅接受启用服务器的授权，单独读取，停用时不可用，解除后清空', async t => {
  const { request, guest, sql } = await fixture(t)
  const [server] = await request('POST', '', home, 201)
  const path = '/' + server.id
  const bind = path + '/bind', access = path + '/access'
  const credential = () => sql.prepare('SELECT credential FROM emby_servers WHERE id = ?').get(server.id).credential
  await guest('POST', bind, grant, 401)
  await request('GET', access, undefined, 404)
  await request('POST', bind, grant, 415, 'text/plain')
  for (const invalid of [{ password: 'mock-password' }, { userId: '' }, { token: '' }, { name: ' ' }])
    await request('POST', bind, { ...grant, ...invalid }, 400)
  await request('POST', bind, { ...grant, url: other.url }, 409)
  assert.equal(credential(), null)
  assert.deepEqual(await request('POST', bind, grant), { ok: true })
  assert.ok(credential())
  assert.doesNotMatch(credential(), /fixture-access-token|fixture-user|测试观众/)
  assert.deepEqual(await request(), [{ ...server, bound: true }])
  await guest('GET', access, undefined, 401)
  await guest('DELETE', bind, undefined, 401)
  assert.deepEqual(await request('GET', access), { id: server.id, ...grant })
  await request('PUT', path, { ...home, enabled: false })
  await request('GET', access, undefined, 404)
  await request('POST', bind, grant, 409)
  await request('PUT', path, home)
  assert.deepEqual(await request('GET', access), { id: server.id, ...grant })
  const updated = { ...grant, token: 'fixture-access-token-2' }
  await request('POST', bind, updated)
  assert.deepEqual(await request('GET', access), { id: server.id, ...updated })
  await request('PUT', path, { ...home, enabled: false })
  assert.deepEqual(await request('DELETE', bind), { ok: true })
  assert.equal(credential(), null)
  assert.deepEqual(await request('PUT', path, home), [server])
  await request('GET', access, undefined, 404)
})

test('站点更换会话密钥后，旧授权提示重新绑定，重新绑定后可用', async t => {
  const { env, as, login, request } = await fixture(t)
  const [{ id }] = await request('POST', '', home, 201)
  const bind = '/' + id + '/bind', access = '/' + id + '/access'
  await request('POST', bind, grant)
  env.SESSION_SECRET = 'offline-rotated'
  await request('GET', access, undefined, 401)
  const fresh = as(await login())
  assert.match((await fresh('GET', access, undefined, 409)).error, /重新绑定/)
  assert.match((await fresh('GET', '/session', undefined, 409)).error, /重新绑定/)
  await fresh('POST', bind, grant)
  assert.deepEqual(await fresh('GET', access), { id, ...grant })
  assert.deepEqual((await fresh('GET', '/session')).access, { id, ...grant })
})

test('访客和退出后台的旧会话不能访问 Emby 页面或读取及变更授权', async t => {
  const { env, request, cookie } = await fixture(t)
  const [{ id }] = await request('POST', '', home, 201)
  const bind = '/' + id + '/bind', access = '/' + id + '/access'
  await request('POST', bind, grant)
  assert.deepEqual(await request('GET', access), { id, ...grant })
  const logout = await app.request('/api/auth/logout', { method: 'POST', headers: { cookie } }, env)
  assert.equal(logout.status, 200)
  // 继续使用登出前的 Cookie，确保服务端也撤销了会话。
  await request('GET', '', undefined, 401)
  await request('GET', '/session', undefined, 401)
  await request('GET', access, undefined, 401)
  await request('POST', bind, grant, 401)
  await request('DELETE', bind, undefined, 401)
  for (const path of ['/video/emby/', '/video/emby']) {
    for (const headers of [{}, { cookie }]) {
      const res = await app.request(path, { headers }, env)
      assert.equal(res.status, 302)
      assert.equal(res.headers.get('location'), '/video/')
      assert.equal(res.headers.get('cache-control'), 'private, no-store')
    }
  }
})

test('视频页首次连接只请求一次，退出取消迟到会话，独立影库仍按列表切换', async t => {
  const { outputFiles } = await build({
    stdin: { resolveDir: fileURLToPath(new URL('../', import.meta.url)), contents: `
      export { createRenderer, ref } from 'vue'
      export { useEmbySession } from './web/src/features/emby/useEmbySession'
    ` },
    alias: { '@': './web/src', '@shared': './shared' }, bundle: true, platform: 'node', format: 'esm', write: false,
  })
  const { createRenderer, ref, useEmbySession } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))
  let ui
  t.after(() => ui?.unmount())
  for (const key of ['window', 'document']) {
    const saved = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value: new EventTarget() })
    t.after(() => saved ? Object.defineProperty(globalThis, key, saved) : delete globalThis[key])
  }
  const primary = { ...home, id: 'first', isDefault: true, bound: true }
  const backup = { ...other, id: 'second', isDefault: false, bound: true }
  const access = server => ({ ...grant, id: server.id, url: server.url })
  const calls = []
  const late = Promise.withResolvers()
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    assert.equal(options.cache, 'no-store')
    const suffix = path.slice(endpoint.length)
    calls.push(suffix)
    if (calls.length === 1) return late.promise
    if (!suffix) return Response.json({ servers: [primary, backup] })
    if (suffix.endsWith('/access')) return Response.json(access(suffix.includes('/first/') ? primary : backup))
    const server = suffix.endsWith('?preferred=second') ? backup : primary
    return Response.json({ server, access: access(server) })
  })
  const renderer = createRenderer({ createComment: () => ({}), insert() {}, remove() {} })
  const enabled = ref(false), libraryEnabled = ref(false)
  let video, library
  ui = renderer.createApp({ setup() {
    video = useEmbySession(enabled, true)
    library = useEmbySession(libraryEnabled)
    return () => null
  } })
  ui.mount({})
  assert.deepEqual(calls, [])
  enabled.value = true
  enabled.value = false
  late.resolve(Response.json({ server: primary, access: access(primary) }))
  await setImmediate()
  assert.equal(video.client.value, undefined)
  enabled.value = true
  await setImmediate()
  assert.equal(video.client.value.base, home.url)
  assert.deepEqual(calls, ['/session', '/session'])
  enabled.value = false
  assert.equal(video.client.value, undefined)
  libraryEnabled.value = true
  await setImmediate()
  library.changeServer({ target: { value: backup.id } })
  await setImmediate()
  assert.equal(library.client.value.base, other.url)
  assert.deepEqual(calls.slice(2), ['', '/first/access', '/second/access'])
  enabled.value = true
  await setImmediate()
  assert.equal(video.client.value.base, other.url)
  assert.deepEqual(calls.slice(5), ['/session?preferred=second'])
  await video.verify(true)
  assert.deepEqual(calls.slice(6), [''])
})

test('面板按需直连测连，密码只发给 Emby，绑定变更只广播时间戳', async t => {
  const file = new URL('../web/src/features/admin/EmbyServers.vue', import.meta.url)
  const script = compileScript(parse(readFileSync(file, 'utf8')).descriptor, { id: 'emby' })
  const { outputFiles } = await build({
    stdin: { contents: script.content + `
      export { createRenderer } from 'vue'
      export { toasts } from '@/lib/toast'
      export { answerConfirm } from '@/lib/confirm'`,
      resolveDir: fileURLToPath(new URL('.', file)), loader: 'ts' },
    loader: { '.vue': 'empty' },
    alias: { '@': './web/src', '@shared': './shared' }, bundle: true, platform: 'node', format: 'esm', write: false,
  })
  const panel = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))
  let model
  const requests = [], changes = []
  const storage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, value: { setItem: (...args) => changes.push(args) },
  })
  t.after(() => storage ? Object.defineProperty(globalThis, 'localStorage', storage) : delete globalThis.localStorage)
  let info = { Id: 'offline', ServerName: '家庭', Version: '4.9' }
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push({ url: String(url), init })
    return Response.json(url === endpoint ? { servers: [] } : info)
  })
  const renderer = panel.createRenderer({ createComment: () => ({}), insert() {}, remove() {} })
  const ui = renderer.createApp({ setup(props, ctx) {
    model = panel.default.setup(props, ctx)
    return () => null
  } })
  ui.mount({})
  t.after(() => ui.unmount())
  await setImmediate()
  assert.deepEqual(requests.map(r => r.url), [endpoint])
  await model.check(home.url + '/emby/', 'draft')
  assert.equal(panel.toasts.value.at(-1).kind, 'ok')
  assert.equal(requests[1].url, home.url + '/emby/System/Info/Public')
  const { init } = requests[1]
  assert.equal(init.method ?? 'GET', 'GET')
  assert.equal(init.credentials, 'omit')
  assert.equal(init.referrerPolicy, 'no-referrer')
  assert.equal(init.redirect, 'error')
  assert.equal(init.cache, 'no-store')
  info = { ok: true }
  await model.check(other.url, 'draft')
  assert.equal(panel.toasts.value.at(-1).kind, 'err')
  await model.check(other.url + '?api_key=x', 'draft')
  assert.equal(requests.length, 3)
  const server = { ...home, id: 'one', bound: false, isDefault: true }
  model.showBinding(server)
  model.username.value = 'offline'
  model.password.value = 'fixture'
  model.showBinding()
  assert.equal(model.password.value, '')
  assert.equal(model.username.value, '')
  assert.equal(requests.length, 3)
  assert.deepEqual(changes, [])

  info = { User: { Id: 'mock-user' }, AccessToken: 'mock-authorization' }
  model.showBinding(server)
  model.username.value = 'offline'
  model.password.value = 'mock-password'
  const pending = model.bind()
  assert.equal(model.password.value, '')
  await pending
  assert.equal(model.binding.value, undefined)
  assert.equal(requests[3].url, home.url + '/emby/Users/AuthenticateByName')
  assert.equal(JSON.parse(requests[3].init.body).Pw, 'mock-password')
  assert.equal(requests[4].url, endpoint + '/one/bind')
  assert.doesNotMatch(requests[4].init.body, /mock-password/)
  assert.equal(requests[5].url, endpoint)
  const unlink = model.unbind({ ...server, bound: true })
  panel.answerConfirm(true)
  await unlink
  assert.equal(requests[6].init.method, 'DELETE')
  assert.equal(requests[7].url, endpoint)
  assert.equal(changes.length, 2)
  for (const [key, value] of changes) {
    assert.equal(key, 'moe.emby.changed')
    assert.match(value, /^\d+$/)
  }
})
