import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { loadModule } from './load-module.mjs'

const { default: app } = await loadModule('src/index.ts')
const migration = readFileSync(new URL('../migrations/0022_source_subscriptions.sql', import.meta.url), 'utf8')
const index = 'https://source.example.org/config/list.json'
const feed = { name: '订阅', url: index }
let day = 0
const today = Date.now()

async function fixture(t) {
  const sql = new DatabaseSync(':memory:')
  t.after(() => sql.close())
  const kv = [], requests = []
  const DB = {
    prepare(query, args = []) {
      const all = () => {
        const results = sql.prepare(query).all(...args)
        const { changes, last_row_id } = sql.prepare('SELECT changes() AS changes, last_insert_rowid() AS last_row_id').get()
        return { results, meta: { changes, last_row_id } }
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
  const env = {
    DB, SESSION_SECRET: 'offline', ADMIN_PASSWORD: 'offline',
    CACHE: { get() {}, put() {}, delete(key) { kv.push(key) } },
  }
  // Each test uses a separate D1 instance. Advance past the daily schema check.
  day++
  t.mock.method(Date, 'now', () => today + day * 86_400_001)
  const login = await app.request('/api/auth/login', { method: 'POST', body: JSON.stringify({ password: 'offline' }) }, env)
  const cookie = login.headers.get('set-cookie').split(';')[0]
  const upstream = new Map()
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push(url)
    const value = upstream.get(url)
    if (!value || options.redirect !== 'manual') throw new Error('unexpected fetch')
    if (typeof value === 'function') return value(options)
    return typeof value === 'string' ? new Response(value) : Response.json(value)
  })
  function request(kind) {
    return async (path = '', body, status = 200, method = body ? 'POST' : 'GET') => {
      const res = await app.request('/api/' + kind + '/admin/subscriptions' + path, {
        method, headers: { cookie }, body: JSON.stringify(body),
      }, env)
      const data = await res.json()
      assert.equal(res.status, status, JSON.stringify(data))
      assert.equal(res.headers.get('Cache-Control'), 'private, no-store')
      return data
    }
  }
  return { read: request('read'), comic: request('comic'), video: request('video'), upstream, sql, kv, requests, env, cookie }
}

test('管理员独享订阅，增改删不影响源缓存，手动迁移可重复运行', async t => {
  const { read, comic, sql, kv, requests, env } = await fixture(t)
  for (const kind of ['read', 'comic']) {
    const res = await app.request('/api/' + kind + '/admin/subscriptions', {}, env)
    assert.equal(res.status, 401)
  }
  const schema = () => sql.prepare("SELECT sql FROM sqlite_master WHERE name IN ('source_subscriptions','book_source_backups','comic_source_backups') ORDER BY name")
    .all().map(row => row.sql.replace(/\s+/g, ' '))
  const initial = schema()
  assert.equal(initial.length, 3)
  sql.exec('DROP TABLE source_subscriptions; DROP TABLE book_source_backups; DROP TABLE comic_source_backups;')
  sql.exec(migration)
  sql.exec(migration)
  assert.deepEqual(schema(), initial)
  for (const url of ['http://127.0.0.1', 'https://user:pass@example.org/', 'file:///test'])
    await read('', { ...feed, url }, 400)
  await read('', feed, 201)
  await read('', feed, 409)
  await comic('/1', feed, 404, 'PUT')
  assert.deepEqual((await comic()).subscriptions, [])
  const edited = { name: '新名称', url: 'https://source.example.org/books' }
  await read('/1', edited, 200, 'PUT')
  assert.deepEqual((await read()).subscriptions, [{ id: 1, ...edited }])
  await read('/1', undefined, 200, 'DELETE')
  assert.deepEqual([kv, requests], [[], []])
})

test('阅读书源按地址选择，仅替换规则，忽略未选中项，回退独立于订阅', async t => {
  const { read, upstream, sql, kv } = await fixture(t)
  const previous = { bookSourceName: '旧名', bookSourceUrl: 'https://old.example.org', ruleContent: { content: 'x' } }
  const changed = { ...previous, bookSourceName: '远程名称', ruleContent: { content: 'y' } }
  const added = { ...previous, bookSourceUrl: 'https://new.example.org', enabled: false }
  sql.prepare(`INSERT INTO book_sources(name,source_url,rule_json,enabled,is_special,sort_order,headers,created_at)
    VALUES('站点名称',?,?,0,1,9,'{}',10)`).run(previous.bookSourceUrl, JSON.stringify(previous))
  const get = () => sql.prepare('SELECT * FROM book_sources WHERE id = 1').get()
  const before = get()
  upstream.set(index, { sources: [changed, added, { ...added, bookSourceType: 1 }, { ...added, bookSourceUrl: 'https://localhost' }] })
  await read('', feed, 201)
  const { items } = await read('/1/check', {})
  assert.deepEqual(items.map(i => i.status), ['changed', 'new', 'invalid', 'invalid'])
  assert.equal(JSON.stringify(items).includes('ruleContent'), false)
  assert.deepEqual(kv, [])
  const apply = items => read('/1/apply', { items })
  assert.equal((await apply([items[0]])).results[0].status, 'updated')
  assert.equal(sql.prepare('SELECT count(*) n FROM book_sources').get().n, 1)
  assert.deepEqual({ ...get() }, { ...before, rule_json: JSON.stringify(changed) })
  assert.deepEqual(kv.splice(0), ['source-config:public-v4:book:1', 'read-sources-public-v4'])
  upstream.set(index, [{ ruleContent: changed.ruleContent, bookSourceUrl: changed.bookSourceUrl, bookSourceName: changed.bookSourceName }, added])
  const unchanged = (await read('/1/check', {})).items[0]
  assert.equal(unchanged.status, 'same')
  assert.equal((await apply([unchanged])).results[0].status, 'same')
  assert.deepEqual(kv, [])
  assert.equal((await apply([items[1]])).results[0].status, 'added')
  assert.equal(sql.prepare('SELECT enabled FROM book_sources WHERE id = 2').get().enabled, 0)
  await read('/1', undefined, 200, 'DELETE')
  assert.equal((await read()).backups[0].name, '站点名称')
  await read('/rollback', { sourceId: 1 })
  assert.deepEqual(get(), before)
  assert.deepEqual((await read()).backups, [])
  await read('/rollback', { sourceId: 1 }, 409)
})

test('订阅或本地规则变化时拒绝过期确认，回退也不能覆盖手动修改', async t => {
  const { read, upstream, sql } = await fixture(t)
  const rule = version => ({ bookSourceName: '甲', bookSourceUrl: 'https://a.example.org', ruleContent: { content: 'x' }, version })
  await read('', feed, 201)
  upstream.set(index, rule(1))
  const check = () => read('/1/check', {})
  const first = await check()
  upstream.set(index, rule(2))
  assert.equal((await read('/1/apply', first)).results[0].status, 'failed')
  await read('/1/apply', await check())
  upstream.set(index, rule(3))
  const before = await check()
  const edit = () => sql.prepare('UPDATE book_sources SET rule_json = ?').run(JSON.stringify(rule(4)))
  edit()
  assert.equal((await read('/1/apply', before)).results[0].status, 'failed')
  await read('/1/apply', await check())
  edit()
  await read('/rollback', { sourceId: 1 }, 409)
  assert.equal(sql.prepare('SELECT rule_json FROM book_sources').get().rule_json, JSON.stringify(rule(4)))
})

test('Venera 清单先比版本，仅下载选中项，批次内失败隔离，保留排序、图片模式及设置', async t => {
  const { comic, upstream, sql, requests } = await fixture(t)
  const script = v => `class MySource extends ComicSource { version = "${v}"; search = {load: async () => []} }`
  const item = (key, version) => ({ key, version, name: key, fileName: key + '.js' })
  const add = sql.prepare(`INSERT INTO comic_sources(name,source_key,script,enabled,is_special,image_mode,sort_order,headers,created_at)
    VALUES('自定义',?,?,0,1,'proxy',8,'{}',10)`)
  for (const key of ['a','b','c','d']) add.run(key, script('1'))
  sql.exec("INSERT INTO site_config VALUES('comic_options:1','{}',0)")
  const get = () => sql.prepare('SELECT * FROM comic_sources ORDER BY id').all().map(row => ({...row}))
  const before = get()
  upstream.set(index, [item('a','2'), item('b','1'), item('c','2'), item('d'), item('e','1'), { name: '公告' }])
  const file = key => new URL(key + '.js', index).href
  upstream.set(file('a'), script('2'))
  upstream.set(file('c'), 'class Bad extends ComicSource { invalid = }')
  upstream.set(file('d'), script('1'))
  upstream.set(file('e'), script('1'))
  await comic('', feed, 201)
  const { items } = await comic('/1/check', {})
  assert.deepEqual(items.map(i => i.status), ['changed','same','changed','compare','new','invalid'])
  assert.deepEqual(requests, [index])
  const result = await comic('/1/apply', { items: items.slice(0, 5) })
  assert.deepEqual(result.results.map(i => i.status), ['updated','same','failed','same','added'])
  assert.equal(requests.includes(file('b')), false)
  assert.deepEqual(get().slice(0,4), [{ ...before[0], script: script('2') }, ...before.slice(1)])
  assert.equal(sql.prepare("SELECT value FROM site_config WHERE key='comic_options:1'").get().value, '{}')
  await comic('/rollback', { sourceId: 1 })
  assert.deepEqual(get().slice(0,4), before)
})

test('限制跳转、响应大小、项目数和批量操作，清单用 ETag 复核', async t => {
  const { comic, upstream, requests, kv } = await fixture(t)
  await comic('', feed, 201)
  upstream.set(index, () => Response.redirect('http://127.0.0.1/secret'))
  await comic('/1/check', {}, 502)
  assert.deepEqual(requests, [index])
  upstream.set(index, () => new Response('[]', { headers: { 'Content-Length': '6000000' } }))
  await comic('/1/check', {}, 502)
  upstream.set(index, Array(1001).fill({}))
  await comic('/1/check', {}, 502)
  const old = globalThis.caches
  t.after(() => old ? globalThis.caches = old : delete globalThis.caches)
  const map = new Map()
  globalThis.caches = { default: { match: key => map.get(key.url)?.clone(), put: (key, value) => map.set(key.url, value) } }
  upstream.set(index, () => Response.json([{ name: '甲', key: 'a', fileName: 'a.js' }], { headers: { ETag: '"abc"' } }))
  const checked = await comic('/1/check', {})
  upstream.set(index, ({ headers }) => {
    assert.equal(headers.get('If-None-Match'), '"abc"')
    return new Response(null, { status: 304 })
  })
  assert.deepEqual(await comic('/1/check', {}), checked)
  await comic('/1/apply', { items: Array(11).fill(checked.items[0]) }, 400)
  assert.deepEqual(kv, [])
})

test('脚本下载期间的本地编辑及 D1 写入失败都不会覆盖当前源和旧备份', async t => {
  const { comic, upstream, sql, kv } = await fixture(t)
  const script = v => `class Local extends ComicSource { version = "${v}" }`
  const file = new URL('demo.js', index).href
  const feedVersion = v => upstream.set(index, [{ key: 'demo', name: 'Demo', version: v, fileName: 'demo.js' }])
  const apply = async () => (await comic('/1/apply', await comic('/1/check', {}))).results[0].status
  const state = () => sql.prepare('SELECT script, previous FROM comic_sources JOIN comic_source_backups ON id = source_id').get()
  sql.prepare("INSERT INTO comic_sources(source_key,name,script,created_at) VALUES('demo','Demo',?,0)").run(script(1))
  await comic('', feed, 201)
  feedVersion('2')
  upstream.set(file, script(2))
  assert.equal(await apply(), 'updated')
  kv.length = 0
  feedVersion('3')
  upstream.set(file, () => {
    sql.prepare('UPDATE comic_sources SET script = ?').run(script(4))
    return new Response(script(3))
  })
  assert.equal(await apply(), 'failed')
  assert.deepEqual({ ...state() }, { script: script(4), previous: script(1) })
  upstream.set(file, script(3))
  sql.exec("CREATE TRIGGER fail BEFORE UPDATE ON comic_sources BEGIN SELECT RAISE(ABORT, 'offline'); END;")
  assert.equal(await apply(), 'failed')
  assert.deepEqual({ ...state() }, { script: script(4), previous: script(1) })
  assert.deepEqual(kv, [])
  sql.exec('DELETE FROM comic_sources')
  assert.equal(sql.prepare('SELECT count(*) n FROM comic_source_backups').get().n, 0)
})

test('视频订阅独立建表，保存和编辑均不检查上游，原有一次性导入兼容数组和去重', async t => {
  const { video, comic, upstream, sql, kv, requests, env, cookie } = await fixture(t)
  const denied = await app.request('/api/video/admin/subscriptions', {}, env)
  assert.equal(denied.status, 401)
  const schema = () => sql.prepare("SELECT sql FROM sqlite_master WHERE name IN ('video_subscriptions','video_subscription_sites','video_source_backups') ORDER BY name")
    .all().map(row => row.sql.replace(/\s+/g, ' '))
  const initial = schema()
  assert.equal(initial.length, 3)
  sql.exec('DROP TABLE video_subscription_sites; DROP TABLE video_subscriptions; DROP TABLE video_source_backups;')
  const migration = readFileSync(new URL('../migrations/0023_video_subscriptions.sql', import.meta.url), 'utf8')
  sql.exec(migration)
  sql.exec(migration)
  assert.deepEqual(schema(), initial)
  await video('', { ...feed, url: 'http://localhost/secret' }, 400)
  await video('', feed, 201)
  await video('', feed, 409)
  await video('/1', { name: '视频', url: index }, 200, 'PUT')
  assert.deepEqual((await video()).subscriptions, [{ id: 1, name: '视频', url: index }])
  assert.deepEqual((await comic()).subscriptions, [])
  assert.deepEqual([kv, requests], [[], []])

  upstream.set(index, { api_site: [
    { key: '甲', url: 'https://a.example.org' }, { api: 'https://a.example.org/' }, { api: 'http://127.0.0.1/' },
  ] })
  const imported = await app.request('/api/video/admin/sites/import', {
    method: 'POST', headers: { cookie }, body: JSON.stringify({ url: index }),
  }, env)
  assert.deepEqual(await imported.json(), { ok: true, added: 1, skipped: 2, total: 3 })
  assert.deepEqual(requests, [index])
  assert.equal(sql.prepare('SELECT name FROM video_sites').get().name, '甲')
  assert.deepEqual(kv.splice(0), ['video-sites-v2', 'video-home'])
  const repeated = await app.request('/api/video/admin/sites/import', {
    method: 'POST', headers: { cookie }, body: JSON.stringify({ url: index }),
  }, env)
  assert.deepEqual(await repeated.json(), { ok: true, added: 0, skipped: 3, total: 3 })
  assert.deepEqual((await video('/1/check', {})).items.map(i => i.status), ['invalid', 'invalid', 'invalid'])
  assert.deepEqual(kv, [])
})

test('视频订阅只更新勾选项，保留本地设置，按稳定标识跟踪换址，删订阅后仍可回退', async t => {
  const { video, upstream, sql, kv, requests } = await fixture(t)
  const first = 'https://a.example.org/api.php'
  const second = 'https://b.example.org/api.php'
  const moved = 'https://c.example.org/api.php'
  sql.prepare(`INSERT INTO video_sites(name,api_url,protocol,enabled,is_special,sort_order,timeout_ms,created_at)
    VALUES('原名',?,'xml',0,1,9,2000,10)`).run(first)
  const get = () => sql.prepare('SELECT * FROM video_sites ORDER BY id').all().map(row => ({ ...row }))
  const before = get()
  await video('', feed, 201)
  const rows = { a: { name: '甲', api: first }, b: { name: '乙', api: second }, c: { name: '丙', api: 'file:///x' } }
  upstream.set(index, { api_site: rows })
  const check = async () => (await video('/1/check', {})).items
  const apply = async items => (await video('/1/apply', { items })).results
  const items = await check()
  assert.deepEqual(items.map(i => i.status), ['changed', 'new', 'invalid'])
  assert.match(items[0].localVersion, /原名 · XML/)
  assert.match(items[0].remoteVersion, /甲 · XML/)
  assert.deepEqual(kv, [])
  assert.deepEqual(get(), before)
  assert.equal((await apply([items[0]]))[0].status, 'updated')
  assert.deepEqual(get(), [{ ...before[0], name: '甲' }])
  assert.deepEqual(kv.splice(0), ['video-sites-v2', 'video-home'])
  assert.equal((await apply([items[1]]))[0].status, 'added')
  assert.equal(get()[1].timeout_ms, 6000)
  assert.equal(get()[1].enabled, 1)
  kv.length = 0
  assert.deepEqual((await check()).map(i => i.status), ['same', 'same', 'invalid'])
  rows.a = { name: '新甲', api: moved, protocol: 'json' }
  const changed = await check()
  assert.equal(changed[0].status, 'changed')
  assert.match(changed[0].remoteVersion, /新甲 · JSON · https:\/\/c\.example\.org/)
  assert.deepEqual(kv, [])
  assert.equal((await apply([changed[0]]))[0].status, 'updated')
  assert.deepEqual(get()[0], { ...before[0], name: '新甲', api_url: moved, protocol: 'json' })
  assert.equal(get().length, 2)
  await video('/1', undefined, 200, 'DELETE')
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM video_subscription_sites').get().n, 0)
  assert.equal((await video()).backups[0].name, '新甲')
  sql.exec('UPDATE video_sites SET timeout_ms = 9000 WHERE id = 1')
  await video('/rollback', { sourceId: 1 })
  assert.deepEqual(get()[0], { ...before[0], name: '甲', timeout_ms: 9000 })
  assert.deepEqual((await video()).backups, [])
  await video('/rollback', { sourceId: 1 }, 409)
  assert.ok(requests.every(url => url === index))
})

test('视频订阅拒绝过期确认、重复标识和有冲突的回退，失败批次不改缓存', async t => {
  const { video, upstream, sql, kv } = await fixture(t)
  await video('', feed, 201)
  const entry = { key: 'a', name: '甲', api: 'https://a.example.org/', type: 1 }
  upstream.set(index, { sites: [entry, { ...entry, type: 3, api: 'csp_Script' }] })
  const check = async () => (await video('/1/check', {})).items[0]
  const apply = async item => (await video('/1/apply', { items: [item] })).results[0].status
  const stale = await check()
  entry.name = '乙'
  assert.equal(await apply(stale), 'failed')
  assert.deepEqual(kv, [])
  assert.equal(await apply(await check()), 'added')
  entry.name = '丙'
  const changed = await check()
  sql.exec("UPDATE video_sites SET name = '手动修改'")
  assert.equal(await apply(changed), 'failed')
  assert.equal(await apply(await check()), 'updated')
  kv.length = 0
  sql.exec("UPDATE video_sites SET name = '已另改'")
  await video('/rollback', { sourceId: 1 }, 409)
  assert.equal(sql.prepare('SELECT name FROM video_sites').get().name, '已另改')
  sql.exec("CREATE TRIGGER fail BEFORE UPDATE ON video_sites BEGIN SELECT RAISE(ABORT, 'offline'); END;")
  assert.equal(await apply(await check()), 'failed')
  assert.equal(JSON.parse(sql.prepare('SELECT previous FROM video_source_backups').get().previous)[0], '手动修改')
  upstream.set(index, { sites: [entry, { ...entry, api: 'https://b.example.org/' }] })
  assert.equal((await check()).status, 'invalid')
  upstream.set(index, () => Response.redirect('http://127.0.0.1/private'))
  await video('/1/check', {}, 502)
  assert.deepEqual(kv, [])
})

test('显式关联相同视频站只记录标识，换订阅地址原子解绑，重名标识不覆盖旧站', async t => {
  const { video, upstream, sql, kv } = await fixture(t)
  const api = 'https://same.example.org/'
  const url = 'https://another.example.org/video.json'
  sql.prepare("INSERT INTO video_sites(name,api_url,created_at) VALUES('甲',?,1)").run(api)
  const site = () => sql.prepare('SELECT * FROM video_sites WHERE id = 1').get()
  const linkCount = () => sql.prepare('SELECT COUNT(*) n FROM video_subscription_sites').get().n
  const before = site()
  const first = { name: '甲', api }
  upstream.set(index, { api_site: { abc: first } })
  upstream.set(url, { api_site: { abc: { name: '完全不同的站', api: 'https://unrelated.example.org/' } } })
  await video('', feed, 201)
  const check = async () => (await video('/1/check', {})).items[0]
  const apply = async item => (await video('/1/apply', { items: [item] })).results[0]
  const match = await check()
  assert.equal(match.status, 'compare')
  assert.equal(linkCount(), 0)
  assert.match((await apply(match)).reason, /已关联/)
  assert.equal(linkCount(), 1)
  assert.equal((await check()).status, 'same')
  assert.deepEqual((await video()).backups, [])
  assert.deepEqual(site(), before)
  assert.deepEqual(kv, [])
  first.api = 'https://moved.example.org/'
  await video('/1', { ...feed, name: '只改名称' }, 200, 'PUT')
  assert.equal(linkCount(), 1)
  const changed = await check()
  assert.equal(changed.status, 'changed')
  assert.equal((await apply(changed)).status, 'updated')
  const updated = site()
  await video('', { ...feed, url }, 201)
  await video('/1', { ...feed, url }, 409, 'PUT')
  assert.equal(linkCount(), 1)
  await video('/2', undefined, 200, 'DELETE')
  kv.length = 0
  await video('/1', { ...feed, url }, 200, 'PUT')
  assert.equal(linkCount(), 0)
  assert.equal((await check()).status, 'new')
  assert.equal((await apply(changed)).status, 'failed')
  assert.deepEqual(kv, [])
  assert.deepEqual(site(), updated)
  await video('/rollback', { sourceId: 1 })
  assert.deepEqual(site(), before)
})

test('视频启停和超时只改单个字段，旧页面不覆盖订阅更新后的网站配置', async t => {
  const { video, upstream, sql, env, cookie } = await fixture(t)
  const api = 'https://changed.example.org/'
  const entry = { name: '旧站', api: 'https://old.example.org/' }
  upstream.set(index, { api_site: { stable: entry } })
  await video('', feed, 201)
  const apply = async () => video('/1/apply', await video('/1/check', {}))
  await apply()
  Object.assign(entry, { name: '新站', api })
  await apply()
  const change = async (path, body, status = 200) => {
    const res = await app.request('/api/video/admin/sites/' + path, {
      method: path === 'batch' ? 'POST' : 'PUT', headers: { cookie }, body: JSON.stringify(body),
    }, env)
    assert.equal(res.status, status)
  }
  await change('batch', { ids: [1], action: 'disable' })
  await change('1/timeout', { timeoutMs: 5000, enabled: true, name: '旧站', apiUrl: 'https://old.example.org/', protocol: 'xml' })
  for (const timeoutMs of [0, 10001, 1000.5, '9000']) await change('1/timeout', { timeoutMs }, 400)
  await change('999/timeout', { timeoutMs: 5000 }, 404)
  const get = () => ({ ...sql.prepare('SELECT name,api_url,protocol,enabled,timeout_ms FROM video_sites').get() })
  assert.deepEqual(get(), { name: '新站', api_url: api, protocol: 'json', enabled: 0, timeout_ms: 5000 })
  await video('/rollback', { sourceId: 1 })
  assert.deepEqual(get(), { name: '旧站', api_url: 'https://old.example.org/', protocol: 'json', enabled: 0, timeout_ms: 5000 })
})

test('订阅检查和一次性导入都跳过明确标注的 XML 站，其他 JSON 项仍可用', async t => {
  const { video, upstream, sql, env, cookie } = await fixture(t)
  await video('', feed, 201)
  upstream.set(index, { api_site: [
    { protocol: 'XML', api: 'https://one.example.org/' }, { type: 0, api: 'https://two.example.org/' },
    { format: 'xml', api: 'https://three.example.org/' }, { protocol: 'JSON', api: 'https://four.example.org/' },
  ] })
  const { items } = await video('/1/check', {})
  assert.deepEqual(items.map(i => i.status), ['invalid', 'invalid', 'invalid', 'new'])
  assert.ok(items.slice(0, 3).every(i => i.reason.includes('XML') && !i.token))
  const imported = await app.request('/api/video/admin/sites/import', {
    method: 'POST', headers: { cookie }, body: JSON.stringify({ url: index }),
  }, env)
  assert.deepEqual(await imported.json(), { ok: true, added: 1, skipped: 3, total: 4 })
  assert.equal(sql.prepare('SELECT api_url FROM video_sites').get().api_url, 'https://four.example.org/')
  upstream.set(index, { sites: [{ type: 1, protocol: 'xml', api: 'https://one.example.org/' }] })
  assert.equal((await video('/1/check', {})).items[0].status, 'invalid')
})
