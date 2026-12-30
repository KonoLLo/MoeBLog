import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { mockD1 } from './fixtures/d1.mjs'
import { loadModule } from './load-module.mjs'

const { default: app } = await loadModule('src/index.ts')

test('三类来源的管理接口各自鉴权，批量更新只清除对应缓存', async t => {
  const sql = new DatabaseSync(':memory:')
  t.after(() => sql.close())
  const cleared = []
  const env = {
    DB: mockD1(sql), SESSION_SECRET: 'offline', ADMIN_PASSWORD: 'offline',
    CACHE: { get() {}, put() {}, delete(key) { cleared.push(key) } },
  }
  const login = await app.request('/api/auth/login', { method: 'POST', body: JSON.stringify({ password: 'offline' }) }, env)
  assert.equal(login.status, 200)
  const cookie = login.headers.get('set-cookie').split(';')[0]
  sql.exec(`
    INSERT INTO book_sources(id,name,source_url,rule_json,enabled,created_at) VALUES
      (1,'文字','https://text.example.org','{}',0,0),
      (2,'有声','https://audio.example.org','{"bookSourceType":1}',0,0);
    INSERT INTO comic_sources(id,name,source_key,script,enabled,created_at) VALUES (1,'漫画','comic','',0,0);
    INSERT INTO video_sites(id,name,api_url,enabled,created_at) VALUES (1,'视频','https://video.example.org',0,0);
  `)
  const cases = [
    ['read/admin/sources', 'book_sources', ['source-config:public-v4:book:1', 'read-sources-public-v4']],
    ['comic/admin/sources', 'comic_sources', ['comic-sources-public-v5']],
    ['video/admin/sites', 'video_sites', ['video-sites-v2', 'video-home']],
  ]
  for (const [path, table, keys] of cases) {
    const request = (body, headers) => app.request('/api/' + path + '/batch', {
      method: 'POST', body: JSON.stringify(body), headers,
    }, env)
    const payload = { ids: [1], action: 'enable' }
    assert.equal((await request(payload)).status, 401)
    assert.equal((await request({ ...payload, ids: [] }, { cookie })).status, 400)
    assert.equal(sql.prepare('SELECT enabled FROM ' + table + ' WHERE id=1').get().enabled, 0)
    assert.deepEqual(cleared, [])
    assert.equal((await request(payload, { cookie })).status, 200)
    assert.equal(sql.prepare('SELECT enabled FROM ' + table + ' WHERE id=1').get().enabled, 1)
    assert.deepEqual(cleared.splice(0), keys)
  }
  const result = await app.request('/api/read/admin/sources/batch', {
    method: 'POST', headers: { cookie }, body: JSON.stringify({ ids: [2], action: 'enable' }),
  }, env)
  assert.equal(result.status, 200)
  assert.equal(sql.prepare('SELECT enabled FROM book_sources WHERE id=2').get().enabled, 0)
})
