import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { loadModule } from './load-module.mjs'

const { default: app } = await loadModule('src/index.ts')
const { videoShelfKey } = await loadModule('shared/media/videoShelf.ts')
const path = '/api/media-progress/video'
const item = {
  siteId: 1, vodId: '001-"a"', name: '海岛 第二季', siteName: '🌊 小站', year: '2025',
  pic: null, episodeCount: 15, newEpisodes: 3, status: 'watching', group: '周末', addedAt: 5, updatedAt: 9,
}
const target = { ...item, siteId: 8 }

async function fixture(t) {
  const sql = new DatabaseSync(':memory:')
  t.after(() => sql.close())
  for (const file of ['0001_init.sql', '0019_owner_media_progress.sql']) {
    sql.exec(readFileSync(new URL('../migrations/' + file, import.meta.url), 'utf8'))
  }
  sql.exec('ALTER TABLE video_sites ADD COLUMN is_special INTEGER NOT NULL DEFAULT 0')
  const DB = {
    prepare(query, args = []) {
      const all = () => {
        const results = sql.prepare(query).all(...args)
        return { results, meta: sql.prepare('SELECT changes() AS changes').get() }
      }
      return { bind: (...values) => DB.prepare(query, values), all, run: all, first: () => all().results[0] ?? null }
    },
    batch(statements) { return statements.map(statement => statement.all()) },
  }
  const env = { DB, SESSION_SECRET: 'offline', ADMIN_PASSWORD: 'offline', CACHE: { get() {}, put() {} } }
  const login = await app.request('/api/auth/login', { method: 'POST', body: JSON.stringify({ password: 'offline' }) }, env)
  assert.equal(login.status, 200)
  const cookie = login.headers.get('set-cookie').split(';')[0]
  function post(patch = {}, headers = {}) {
    return app.request(path, {
      method: 'POST', headers: { cookie, 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ op: 'relinkVideo', generation: 0, item, siteId: target.siteId, ...patch }),
    }, env)
  }
  function site(id, enabled = 1, special = 0, name = item.siteName) {
    sql.prepare('INSERT INTO video_sites (id,name,enabled,is_special,api_url,created_at) VALUES (?,?,?,?,?,0)')
      .run(id, name, enabled, special, 'https://example.org/' + id)
  }
  function bookmark(row) {
    sql.prepare("INSERT INTO owner_media_progress VALUES ('video','shelf',?,?,88,0)")
      .run(videoShelfKey(row), JSON.stringify(row))
  }
  const snapshot = () => sql.prepare('SELECT rowid,* FROM owner_media_progress ORDER BY rowid').all()
  site(target.siteId)
  // 模拟不同版本写入的 JSON，字段次序与当前序列化次序不同。
  bookmark(Object.fromEntries(Object.entries(item).reverse()))
  const history = { site_name: item.siteName, video_id: item.vodId, episode: '03', title: item.name,
    position_sec: 12, duration_sec: 600 }
  sql.prepare("INSERT INTO owner_media_progress VALUES ('video','recent',?,?,99,0)")
    .run(JSON.stringify([item.siteName, item.vodId, history.episode]), JSON.stringify(history))
  async function reject(patch, status = 409, headers) {
    const before = snapshot()
    assert.equal((await post(patch, headers)).status, status)
    assert.deepEqual(snapshot(), before)
  }
  return { sql, post, site, bookmark, reject, snapshot }
}

test('已删除的站点可关联到唯一同名普通站，原行仅变更收藏键和站点编号，保留历史', async t => {
  const { post, snapshot, reject } = await fixture(t)
  const [old, history] = snapshot()
  const res = await post()
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { ok: true })
  const [saved, recent] = snapshot()
  assert.deepEqual({ ...saved, payload: JSON.parse(saved.payload) },
    { ...old, item_key: videoShelfKey(target), payload: target })
  assert.deepEqual(recent, history)
  await reject() // 旧键已失效，不能重放。
})

test('原站仍存在、目标不是唯一同名普通站、目标编号不符时拒绝重关联', async t => {
  const { site, sql, reject } = await fixture(t)
  for (const [enabled, special] of [[1, 0], [0, 0], [1, 1]]) {
    site(item.siteId, enabled, special)
    await reject()
    sql.exec('DELETE FROM video_sites WHERE id = 1')
  }
  await reject({ siteId: 99 })
  site(9)
  await reject()
  sql.exec('DELETE FROM video_sites WHERE id = 9')
  for (const change of ['enabled = 0', 'enabled = 1, is_special = 1', "is_special = 0, name = '小站'"]) {
    sql.exec('UPDATE video_sites SET ' + change + ' WHERE id = 8')
    await reject()
  }
})

test('目标键已被占用、收藏内容变更或代次过期不会丢失任何一行', async t => {
  const { bookmark, reject } = await fixture(t)
  await reject({ generation: 1 })
  for (const patch of [{ name: '海岛 第一季' }, { group: '工作日' }, { newEpisodes: 0 },
    { status: 'finished' }, { addedAt: 6 }, { pic: 'https://example.org/poster.jpg' }]) {
    await reject({ item: { ...item, ...patch } })
  }
  bookmark({ ...target, group: '已有收藏' })
  await reject()
})

test('请求期间另一设备清空历史会阻止旧代次写入，保留的收藏仍能按新代次关联', async t => {
  const { sql, post, reject } = await fixture(t)
  const original = sql.prepare.bind(sql)
  let advanced = false
  t.mock.method(sql, 'prepare', query => {
    if (!advanced && /UPDATE OR IGNORE owner_media_progress/i.test(query)) {
      advanced = true
      sql.exec("INSERT INTO owner_media_progress_epoch VALUES ('video',1)")
    }
    return original(query)
  })
  await reject()
  assert.equal(advanced, true)
  assert.equal((await post({ generation: 1 })).status, 200)
})

test('沿用管理员、同源与 JSON 检查，拒绝无效站点和收藏格式', async t => {
  const { reject } = await fixture(t)
  await reject({}, 401, { cookie: '' })
  await reject({}, 403, { origin: 'https://other.example' })
  await reject({}, 403, { 'content-type': 'text/plain' })
  for (const siteId of [0, -1, 8.5, '8', null]) await reject({ siteId }, 400)
  await reject({ item: { ...item, episodeCount: 0 } }, 400)
  await reject({ item: null }, 400)
})
