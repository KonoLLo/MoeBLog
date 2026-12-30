import assert from 'node:assert/strict'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { loadModule } from './load-module.mjs'

const { default: app } = await loadModule('src/index.ts')
const route = '/api/monitor/report'
const now = Date.now()
let day = 0

async function fixture(t) {
  const timestamp = now + ++day * 86400001
  t.mock.method(Date, 'now', () => timestamp)
  const sql = new DatabaseSync(':memory:')
  t.after(() => sql.close())
  const reads = [], kv = []
  let batches = 0
  const DB = {
    prepare(query, args = []) {
      function all() {
        reads.push(query)
        return { results: sql.prepare(query).all(...args), meta: sql.prepare('SELECT changes() AS changes').get() }
      }
      return {
        bind: (...values) => DB.prepare(query, values), all, first: () => all().results[0] ?? null,
        run: async () => all(),
      }
    },
    async batch(statements) {
      batches++
      sql.exec('BEGIN')
      try {
        const result = statements.map(s => s.all())
        sql.exec('COMMIT')
        return result
      } catch (e) {
        sql.exec('ROLLBACK')
        throw e
      }
    },
  }
  const env = {
    DB, ADMIN_PASSWORD: 'fixture-password', SESSION_SECRET: 'fixture-session',
    CACHE: {
      async get(key) { kv.push(['get', key]); return null },
      async put(key) { kv.push(['put', key]) },
    },
  }
  const request = (path, options) => app.request(path, options, env, { waitUntil() {} })
  const login = await request('/api/auth/login', { method: 'POST', body: JSON.stringify({ password: env.ADMIN_PASSWORD }) })
  assert.equal(login.status, 200)
  const cookie = login.headers.get('set-cookie').split(';')[0]
  sql.exec("INSERT INTO monitor_nodes(name,token,created_at) VALUES ('test','probe',0)")
  const configure = (enabled, message = '  即将恢复  ') => {
    sql.prepare("INSERT OR REPLACE INTO site_config(key,value,updated_at) VALUES ('maintenance_enabled',?,0),('maintenance_message',?,0)").run(enabled, message)
  }
  const report = (token = 'probe', admin = false, body = '{"cpu":12.5,"interval_sec":90}') => request(route, {
    method: 'POST', body, headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(admin ? { cookie } : {}) },
  })
  reads.length = 0
  batches = 0
  return { sql, kv, reads, report, configure, request, batches: () => batches }
}

test('正常上报只做一次鉴权与开关查询，无站点 KV 读写，保留探针节流和鉴权', async t => {
  const { sql, kv, report, reads, batches } = await fixture(t)
  assert.deepEqual(await (await report()).json(), { ok: true })
  assert.equal(reads.filter(q => /^\s*SELECT/i.test(q)).length, 1)
  assert.match(reads[0], /maintenance_enabled/)
  assert.match(reads[0], /monitor_nodes/)
  assert.equal(batches(), 1)
  assert.equal(sql.prepare('SELECT cpu FROM monitor_records').get().cpu, 12.5)
  assert.equal(sql.prepare('SELECT interval_sec FROM monitor_nodes').get().interval_sec, 90)
  assert.deepEqual(await (await report()).json(), { ok: true, throttled: true })
  assert.equal((await report('probe', false, '{')).status, 400)
  for (const [token, message] of [['', '缺少密钥'], ['bad', '密钥无效']]) {
    const response = await report(token)
    assert.equal(response.status, 401)
    assert.equal((await response.json()).error, message)
  }
  assert.equal(batches(), 1)
  assert.deepEqual(kv, [])
})

test('维护开启优先返回自定义 503，管理员仍需探针密钥，开关变化即时生效', async t => {
  const { sql, kv, report, configure } = await fixture(t)
  configure('true')
  for (const token of ['', 'bad', 'probe']) {
    const res = await report(token, false, '{')
    assert.equal(res.status, 503)
    assert.equal(res.headers.get('cache-control'), 'no-store')
    assert.deepEqual(await res.json(), { maintenance: true, error: '即将恢复' })
  }
  assert.equal((await report('bad', true)).status, 401)
  assert.equal(sql.prepare('SELECT count(*) n FROM monitor_records').get().n, 0)
  assert.deepEqual(await (await report('probe', true)).json(), { ok: true })
  configure('1', '   ')
  assert.deepEqual(await (await report()).json(), { maintenance: true, error: '站点正在维护升级，请稍后再来。' })
  configure('0')
  assert.deepEqual(await (await report()).json(), { ok: true, throttled: true })
  assert.deepEqual(kv, [])
})

test('只分流精确 POST 上报，同路径其他方法、相邻接口继续使用全站维护检查', async t => {
  const { configure, request, kv } = await fixture(t)
  configure('1')
  for (const [path, method] of [[route, 'GET'], [route + '/', 'POST'], ['/api/monitor/nodes', 'GET']]) {
    const res = await request(path, { method })
    assert.equal(res.status, 503)
    assert.deepEqual(await res.json(), { maintenance: true, error: '即将恢复' })
  }
  assert.ok(kv.some(([op, key]) => op === 'get' && key === 'site-config'))
})

test('原有 API 限流先于探针查询执行', async t => {
  const { report, reads, kv } = await fixture(t)
  for (let i = 0; i < 60; i++) assert.equal((await report('bad')).status, 401)
  const res = await report('bad')
  assert.equal(res.status, 429)
  assert.ok(res.headers.get('retry-after'))
  assert.equal(reads.length, 60)
  assert.deepEqual(kv, [])
})

test('还原写锁阻止上报时整批回滚，解除后可再次上报', async t => {
  const { sql, report, kv } = await fixture(t)
  sql.exec("CREATE TRIGGER guard BEFORE UPDATE ON monitor_nodes BEGIN SELECT RAISE(ABORT,'maintenance restore in progress'); END")
  const res = await report()
  assert.equal(res.status, 503)
  assert.equal((await res.json()).maintenance, true)
  assert.equal(sql.prepare('SELECT count(*) n FROM monitor_records').get().n, 0)
  assert.equal(sql.prepare('SELECT last_seen FROM monitor_nodes').get().last_seen, null)
  sql.exec('DROP TRIGGER guard')
  assert.deepEqual(await (await report()).json(), { ok: true })
  assert.deepEqual(kv, [])
})

test('维护查询失败时不放行写入，不暴露数据库错误', async t => {
  const { sql, report, kv } = await fixture(t)
  t.mock.method(console, 'error', () => {})
  sql.exec('DROP TABLE site_config')
  const res = await report()
  assert.equal(res.status, 500)
  assert.deepEqual(await res.json(), { error: '服务器内部错误' })
  assert.equal(sql.prepare('SELECT count(*) n FROM monitor_records').get().n, 0)
  assert.deepEqual(kv, [])
})
