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
  return { read: request('read'), comic: request('comic'), upstream, sql, kv, requests, env }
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
