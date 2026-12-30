import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { loadModule } from './load-module.mjs'

const { default: app, runHealth } = await loadModule('src/modules/maintenance/health.ts')
const { sourcePage } = await loadModule('src/modules/maintenance/healthMedia.ts')
const { ensureSchema } = await loadModule('src/lib/schema.ts')
const { writeState } = await loadModule('src/modules/maintenance/store.ts')
const start = Date.now()
let day = 0

async function fixture(t) {
  const now = start + ++day * 86400001
  t.mock.method(Date, 'now', () => now)
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const DB = {
    prepare(query, args = []) {
      const all = () => ({ results: db.prepare(query).all(...args), meta: db.prepare('SELECT changes() AS changes').get() })
      return { bind: (...params) => DB.prepare(query, params), all, first: () => all().results[0] ?? null, run: all }
    },
    async batch(statements) { return statements.map(s => s.run()) },
  }
  await ensureSchema(DB)
  const heads = []
  const env = {
    DB, CACHE: { get: async () => null }, BACKUP_SECRET: 'a'.repeat(64), BACKUP_WORKFLOW: {},
    IMG_BUCKET: { head: async path => { heads.push(path); return null } },
    ASSETS: { fetch: async () => new Response(null, { headers: { 'content-type': 'image/png' } }) },
  }
  const req = (path, body) => app.request(path, body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : {}, env)
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push({ url, init })
    return new Response(null, { status: url.includes('themoviedb') ? 401 : 200 })
  })
  await writeState(env, 'scheduler:last', now)
  await writeState(env, 'backup:settings', { enabled: true, frequency: 'day' })
  await writeState(env, 'backup:last', { at: now })
  return { req, requests, db, env, heads }
}

test('快速检查仅使用本地绑定，逐项隔离异常，隐藏错误原文和对象名称', async t => {
  const { req, db, env, requests, heads } = await fixture(t)
  const first = await (await req('/check', { mode: 'quick' })).json()
  assert.equal(first.saved, true)
  assert.equal(first.report.items.length, 8)
  assert.ok(first.report.items.every(row => row.status === 'ok' && row.reason && row.ms >= 0))
  assert.deepEqual(heads, ['maintenance-probe'])
  db.exec('DROP TABLE posts_fts; DROP TABLE comments')
  env.CACHE.get = async () => { throw Error('sensitive') }
  await writeState(env, 'backup:last', { at: Date.now() - 48 * 3600000 })
  await writeState(env, 'scheduler:last', Date.now() - 3 * 3600000)
  const failed = await (await req('/check', { mode: 'quick' })).json()
  const items = failed.report.items
  assert.equal(items.filter(row => row.status === 'error').length, 3)
  assert.equal(items.filter(row => row.status === 'warn').length, 2)
  assert.ok(items.filter(row => row.status !== 'ok').every(row => row.advice))
  assert.doesNotMatch(JSON.stringify(failed), /sensitive|maintenance-probe/)
  assert.deepEqual((await (await req('/settings')).json()).latest, failed.report)
  assert.deepEqual(requests, [])
})

test('首次部署尚无调度记录时提示等到下一个整点', async t => {
  const { req, db } = await fixture(t)
  db.exec("DELETE FROM maintenance_state WHERE key='scheduler:last'")
  const { report } = await (await req('/check', { mode: 'quick' })).json()
  const scheduler = report.items.find(row => row.name === '定时任务')
  assert.equal(scheduler.status, 'warn')
  assert.match(scheduler.advice, /整点/)
  assert.doesNotMatch(scheduler.advice, /17/)
})

test('每天北京时间 09:00 自动快速检查一次，默认关闭，支持当日补查', async t => {
  const { req, env, heads, requests } = await fixture(t)
  const tick = time => runHealth(env, new Date('2026-09-' + time + ':00Z'))
  await tick('01T01')
  assert.equal(heads.length, 0)
  assert.equal((await req('/settings', { enabled: 'true' })).status, 400)
  assert.equal((await req('/settings', { enabled: true })).status, 200)
  await tick('01T00')
  assert.equal(heads.length, 0)
  await Promise.all([tick('01T01'), tick('01T01')])
  assert.equal(heads.length, 1)
  await tick('01T15')
  assert.equal(heads.length, 1)
  await tick('02T05')
  assert.equal(heads.length, 2)
  const cfg = await (await req('/settings')).json()
  assert.equal(cfg.latest.mode, 'quick')
  assert.equal(cfg.latest.automatic, true)
  assert.deepEqual(requests, [])
})

test('深度抽查仅使用启用的公网源，跳过 AI、Emby 请求，拒绝外部指定地址', async t => {
  const { db, req, requests, env } = await fixture(t)
  Object.assign(env, {
    GEMINI_API_KEY: 'sensitive', TMDB_READ_TOKEN: 'sensitive',
    OPENLIST_URL: 'https://drive.example/path', OPENLIST_TOKEN: 'sensitive',
  })
  db.exec(`
    INSERT INTO emby_servers VALUES ('1','private','https://emby.example','sensitive',1,1);
    INSERT INTO book_sources(name,source_url,rule_json,created_at) VALUES ('private','http://[::ffff:127.0.0.1]/','{}',1);
    INSERT INTO comic_sources(name,source_key,script,created_at) VALUES ('private','c','baseUrl = "https://comic.example/sensitive"',1);
    INSERT INTO video_sites(name,api_url,enabled,created_at) VALUES
      ('private','https://disabled.example/',0,1), ('private','https://video.example/api?token=sensitive',1,1),
      ('private','https://extra.example/',1,1);
  `)
  assert.equal((await req('/check', { mode: 'deep', url: 'https://other.example' })).status, 400)
  assert.equal((await req('/sources', { kind: '__proto__', after: 0 })).status, 400)
  assert.equal((await req('/sources', { kind: 'comic', after: -1 })).status, 400)
  assert.equal((await req('/sources', { kind: 'book', after: 0, url: 'https://other.example' })).status, 400)
  const data = await (await req('/check', { mode: 'deep' })).json()
  assert.equal(data.report.items.length, 16)
  assert.equal(data.report.items.find(row => row.name === '书源抽查').status, 'warn')
  assert.equal(data.report.items.find(row => row.name === 'TMDB').status, 'ok')
  assert.deepEqual(requests.map(r => r.url).sort(), [
    'https://api.themoviedb.org/3/trending/all/week', 'https://comic.example/', 'https://drive.example/', 'https://video.example/',
  ])
  assert.ok(requests.every(r => r.init.redirect === 'manual' && r.init.method === 'HEAD' && !r.init.headers))
  assert.doesNotMatch(JSON.stringify(data), /private|sensitive|\.example/)
})

test('全量检查按启用源分页，每批最多六个，取消后不再启动下一组', async t => {
  const { db, req, requests, env } = await fixture(t)
  for (let i = 1; i <= 9; i++) {
    db.prepare('INSERT INTO video_sites(name,api_url,enabled,created_at) VALUES (?,?,?,0)')
      .run('private', 'https://s' + i + '.example', Number(i !== 2))
  }
  const first = await (await req('/sources', { kind: 'video', after: 0 })).json()
  assert.equal(first.next, 7)
  assert.equal(requests.length, 6)
  const last = await (await req('/sources', { kind: 'video', after: first.next })).json()
  assert.equal(last.next, null)
  assert.equal(requests.length, 8)
  const controller = new AbortController()
  let started = 0
  t.mock.method(globalThis, 'fetch', async () => {
    if (++started === 3) controller.abort()
    return new Response(null)
  })
  await assert.rejects(sourcePage(env, 'video', 0, controller.signal), { name: 'AbortError' })
  assert.equal(started, 3)
})
