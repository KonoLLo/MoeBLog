import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { loadModule } from './load-module.mjs'

// 让真实路由的 SQL 在内存库执行，同时记录 D1 返回给 Worker 的字段。
function fixture(t) {
  const sql = new DatabaseSync(':memory:')
  t.after(() => sql.close())
  const queries = []
  const DB = {
    prepare(query, args = []) {
      const all = () => {
        const results = sql.prepare(query).all(...args)
        queries.push({ query, results })
        return { results }
      }
      return {
        bind: (...params) => DB.prepare(query, params),
        first: () => all().results[0] ?? null, all, run: all,
      }
    },
    batch: statements => statements.map(stmt => stmt.all()),
  }
  const kv = new Map()
  const ttl = new Map()
  const CACHE = {
    get: key => kv.has(key) ? JSON.parse(kv.get(key)) : null,
    put: (key, value, options) => {
      kv.set(key, value)
      ttl.set(key, options?.expirationTtl)
    },
    list: ({ prefix }) => ({
      list_complete: true,
      keys: [...kv.keys()].filter(key => key.startsWith(prefix)).map(name => ({ name })),
    }),
    delete: async key => { kv.delete(key) },
  }
  return { sql, queries, kv, ttl, env: { DB, CACHE, SESSION_SECRET: 'offline', ADMIN_PASSWORD: 'offline' } }
}

test('缺失或禁用的源只短暂记在内存，正常源继续使用 KV', async t => {
  const { env, queries, kv, sql } = fixture(t)
  sql.exec("CREATE TABLE comic_sources (id INTEGER, headers TEXT, script TEXT, enabled INTEGER)")
  sql.exec("INSERT INTO comic_sources VALUES (1, NULL, '', 0), (2, NULL, '', 1)")
  const { loadSourceConfig } = await loadModule('src/lib/sourceConfig.ts')
  for (const id of [1, 1, 3, 3]) assert.equal(await loadSourceConfig(env, 'comic', id), null)
  assert.equal(queries.length, 2)
  assert.equal(kv.size, 0)
  assert.equal((await loadSourceConfig(env, 'comic', 2)).headers, '{}')
  assert.equal(kv.size, 1)
})

test('博客与后台在内存库复用统计、分页和维护配置', async t => {
  const { default: app } = await loadModule('src/index.ts')
  const { env, queries, kv, ttl, sql } = fixture(t)
  kv.set('site-config', JSON.stringify({ site_name: '自定义', music_sources: 'retired', posts_per_page: '2' }))
  const request = (path, options) => {
    queries.length = 0
    return app.request(path, options, env, { waitUntil() {} })
  }
  const login = await request('/api/auth/login', { method: 'POST', body: JSON.stringify({ password: env.ADMIN_PASSWORD }) })
  assert.equal(login.status, 200)
  const headers = { cookie: login.headers.get('set-cookie').split(';')[0] }

  await t.test('按小时缓存相册和封面，后台写操作清除对应键，保留无关配置', async () => {
    for (const path of ['/api/cover-list', '/api/extra/albums']) {
      assert.equal((await request(path)).status, 200)
    }
    const keys = ['cover-urls', 'albums:v3:0:*']
    assert.ok(keys.every(key => kv.has(key) && ttl.get(key) === 3600))
    kv.set('albums:v3:0:n:demo', '{}')
    const res = await request('/api/extra/admin/albums?name=demo', { method: 'DELETE', headers })
    assert.equal(res.status, 200)
    assert.ok(keys.every(key => !kv.has(key)))
    assert.equal(kv.has('albums:v3:0:n:demo'), false)
    assert.ok(kv.has('site-config'))
    kv.set('proxy-rules', '[]')
    const rule = await request('/api/video/admin/rules', {
      method: 'POST', headers, body: JSON.stringify({ domain: 'demo.example.org' }),
    })
    assert.equal(rule.status, 201)
    assert.equal(kv.has('proxy-rules'), false)
  })

  await t.test('检测采集站保留公开缓存，停用站点清除两个键', async child => {
    child.mock.method(globalThis, 'fetch', async () => Response.json({ list: [] }))
    sql.exec("INSERT INTO video_sites (id, name, api_url, created_at) VALUES(1, '测试', 'https://example.org/', 0)")
    const keys = ['video-sites-v2', 'video-home']
    assert.equal((await request('/api/video/sites')).status, 200)
    assert.equal(ttl.get('video-sites-v2'), 3600)
    kv.set('video-home', '[]')
    const url = '/api/video/admin/sites/'
    const check = await request(url + '1/check', { method: 'POST', headers })
    assert.equal((await check.json()).ok, true)
    assert.ok(sql.prepare('SELECT last_checked_at FROM video_sites').get().last_checked_at)
    assert.ok(keys.every(key => kv.has(key)))
    const body = JSON.stringify({ ids: [1], action: 'disable' })
    assert.equal((await request(url + 'batch', { method: 'POST', headers, body })).status, 200)
    assert.ok(keys.every(key => !kv.has(key)))
  })

  await t.test('自动建表与手动迁移的待审索引一致，迁移可重复执行', async () => {
    const index = "SELECT sql FROM sqlite_master WHERE name='idx_comments_pending'"
    const autoIndex = sql.prepare(index).get().sql
    sql.exec('DROP INDEX idx_comments_pending')
    const migration = readFileSync(new URL('../migrations/0021_pending_comments.sql', import.meta.url), 'utf8')
    sql.exec(migration)
    sql.exec(migration)
    assert.equal(sql.prepare(index).get().sql.replace(/\s+/g, ' '), autoIndex)
  })

  sql.exec(`
    INSERT INTO posts(id, status, slug, title, content, cover, excerpt, tags, category, created_at, updated_at) VALUES
      (1, 'published', 'first', 'A', '🍀', '/a', '摘要', '["foo"]', '日志', 10, 10),
      (2, 'published', 'second', 'B', '正文 ![](/b)', NULL, '　', NULL, NULL, 0, 0),
      (3, 'draft', 'third', 'C', '隐藏', NULL, NULL, '["bar"]', '其他', 12, 12);
    INSERT INTO posts_fts(post_id, title_seg, content_seg) VALUES (1, 'test', ''), (2, 'test', '');
    INSERT INTO comments(post_id, author, content, approved, created_at) VALUES
      (1, '读者', '已通过', 1, 1), (2, '乙', '待审核', 0, 2), (99, '丙', '无文章', 0, 3);
    WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n < 100)
      INSERT INTO comments(post_id, author, content, approved, created_at)
        SELECT 3, '甲', '草稿评论', 0, n FROM seq;
  `)

  await t.test('后台按需返回待审总数，不受分页、草稿和孤立评论影响', async () => {
    const admin = async path => (await request('/api/blog/admin/' + path, { headers })).json()
    const posts = await admin('posts?status=published&includePending=1')
    assert.equal(posts.total, 2)
    assert.equal(posts.pendingTotal, 101)
    assert.equal('pendingTotal' in (await admin('posts?page=2')), false)
    const pending = await admin('comments?pending=1&size=1')
    assert.equal(pending.comments.length, 1)
    assert.equal(pending.pendingTotal, 101)
    assert.equal(pending.total, 101)
    const all = await admin('comments?size=1')
    assert.equal(all.total, 102)
    assert.equal(all.pendingTotal, 101)
  })

  await t.test('站点统计回源两条 SQL，缓存命中不查库', async () => {
    const meta = await (await request('/api/blog/meta')).json()
    assert.deepEqual(meta.stats, { posts: 2, chars: 11, since: 0, lastActive: 10 })
    assert.deepEqual(meta.tags, [{ name: 'foo', n: 1 }])
    assert.deepEqual(meta.categories, [{ category: '日志', n: 1 }])
    assert.equal(queries.length, 2)
    assert.deepEqual(await (await request('/api/blog/meta')).json(), meta)
    assert.equal(queries.length, 0)
  })

  await t.test('列表、搜索、RSS 只为缺少封面或摘要的文章读取正文开头', async () => {
    for (const path of ['/api/blog/posts', '/api/blog/search?q=test']) {
      const data = await (await request(path)).json()
      if (path.endsWith('/posts')) assert.equal(data.size, 2)
      assert.deepEqual(data.posts.map(p => p.cover).sort(), ['/a', '/b'])
      const rows = queries.find(q => q.query.includes('AS content_head')).results
      assert.equal(rows.find(r => r.slug === 'first').content_head, null)
    }
    const rss = await (await request('/rss.xml')).text()
    assert.match(rss, /自定义/)
    assert.match(rss, /<description>摘要<\/description>/)
    assert.match(rss, /<description>正文<\/description>/)
    assert.equal(queries.at(-1).results[0].content, '')
  })

  await t.test('评论列表区分无评论、草稿和关评，维护模式切换后仍允许管理员访问', async () => {
    const comments = slug => request('/api/blog/posts/' + slug + '/comments')
    assert.equal((await (await comments('first')).json()).comments[0].content, '已通过')
    assert.equal(queries.length, 2) // 一次版本检查，一次关联查询。
    assert.deepEqual(await (await comments('second')).json(), { comments: [] })
    assert.equal((await comments('third')).status, 404)

    const configure = async values => {
      const r = await request('/api/blog/admin/config', { method: 'PUT', headers, body: JSON.stringify({ values }) })
      assert.equal(r.status, 200)
    }
    await configure({ comments_enabled: 'false' })
    assert.deepEqual(await (await comments('first')).json(), { comments: [] })
    assert.ok(queries.every(q => !q.query.includes('FROM comments') && !q.query.includes('JOIN comments')))
    assert.equal((await comments('third')).status, 404)
    await configure({ maintenance_enabled: 'true', maintenance_message: '更新中' })
    const stopped = await request('/api/blog/posts')
    assert.equal(stopped.status, 503)
    assert.deepEqual(await stopped.json(), { error: '更新中', maintenance: true })
    assert.equal((await request('/api/blog/posts', { headers })).status, 200)
    await configure({ maintenance_enabled: 'false' })
    assert.equal((await request('/api/blog/posts')).status, 200)
  })

  await t.test('空站默认首页复用边缘缓存，主库版本变化后重新加载', async () => {
    const original = globalThis.caches
    const edge = new Map()
    globalThis.caches = {
      default: {
        match: req => edge.get(req.url)?.clone(),
        put: async (req, res) => { edge.set(req.url, res) },
      },
    }
    t.after(() => {
      if (original) globalThis.caches = original
      else delete globalThis.caches
    })
    sql.exec("UPDATE posts SET status='draft'")
    const homepage = async () => (await (await request('/api/blog/posts')).json()).posts
    assert.deepEqual(await homepage(), [])
    assert.deepEqual(await homepage(), [])
    assert.equal(queries.length, 1)
    assert.match(queries[0].query, /_blog_revision/)
    await request('/api/blog/posts?tag=unknown')
    assert.equal(edge.size, 1)
    sql.exec("UPDATE posts SET status='published' WHERE id=1; UPDATE site_config SET value='published' WHERE key='_blog_revision'")
    assert.equal((await homepage()).length, 1)
    sql.exec("UPDATE posts SET status='draft' WHERE id=1; UPDATE site_config SET value='withdrawn' WHERE key='_blog_revision'")
    assert.deepEqual(await homepage(), [])
  })
})
