import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { registerHooks } from 'node:module'

const hook = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.endsWith('.ts') && specifier.startsWith('.') && !specifier.endsWith('.ts')) return next(specifier + '.ts', context)
    return next(specifier, context)
  },
})
const { default: blog } = await import('../src/modules/blog/index.ts')
const { issueSession } = await import('../src/lib/auth.ts')
const { charge, refund } = await import('../src/modules/ai/usage.ts')
const { ensureSchema } = await import('../src/lib/schema.ts')
hook.deregister()

function fixture(t) {
  const sql = new DatabaseSync(':memory:')
  t.after(() => sql.close())
  const db = {
    prepare(query) {
      const s = {
        args: [],
        bind(...args) { this.args = args; return this },
        first() { return sql.prepare(query).get(...this.args) ?? null },
        all() { return { results: sql.prepare(query).all(...this.args) } },
        run() { return { meta: sql.prepare(query).run(...this.args) } },
        execute() { return /^\s*SELECT\b/i.test(query) ? this.all() : { ...this.run(), results: [] } },
      }
      return s
    },
    async batch(stmts) {
      sql.exec('BEGIN')
      try {
        const results = stmts.map(s => s.execute())
        sql.exec('COMMIT')
        return results
      } catch (e) {
        sql.exec('ROLLBACK')
        throw e
      }
    },
  }
  return { sql, db }
}

test('管理端保存正文、索引及撤稿版本同事务，索引失败保持原文和版本', async t => {
  const { sql, db } = fixture(t)
  await ensureSchema(db)
  const env = { DB: db, SESSION_SECRET: 'isolated-test-secret' }
  const token = await issueSession(env, db)
  const headers = { 'Content-Type': 'application/json', Cookie: 'moehub_session=' + token }
  const ctx = { waitUntil() {} }
  const request = (path, method, data) => blog.request(path, { method, headers, body: data && JSON.stringify(data) }, env, ctx)
  const input = { title: '原文章', slug: 'test-post', content: '原正文', status: 'draft' }
  const created = await request('/admin/posts', 'POST', input)
  assert.equal(created.status, 201)
  const { id } = await created.json()
  assert.ok(sql.prepare('SELECT 1 FROM posts_fts WHERE post_id=?').get(id))
  const getRev = () => sql.prepare("SELECT value FROM site_config WHERE key='_blog_revision'").get().value
  const rev = getRev()
  sql.exec('DROP TABLE posts_fts')
  const fail = await request('/admin/posts/' + id, 'PUT', { ...input, title: '新文章' })
  assert.equal(fail.status, 500)
  assert.equal(sql.prepare('SELECT title FROM posts WHERE id=?').get(id).title, input.title)
  assert.equal(getRev(), rev)
  sql.exec('CREATE VIRTUAL TABLE posts_fts USING fts5(post_id UNINDEXED,title_seg,content_seg)')
  assert.equal((await request('/admin/posts/' + id, 'PUT', { ...input, title: '新文章' })).status, 200)
  assert.notEqual(getRev(), rev)
  const list = await request('/admin/posts?page=1&size=1', 'GET')
  const data = await list.json()
  assert.equal(data.total, 1)
  assert.equal(data.posts[0].title, '新文章')
})

test('免费 AI 日额度允许配置零，跨 UTC 日退还原始扣款日', async t => {
  const { sql, db } = fixture(t)
  sql.exec(`CREATE TABLE site_config (key TEXT PRIMARY KEY, value TEXT, updated_at INTEGER);
    CREATE TABLE ai_usage (day TEXT, category TEXT, count INTEGER, PRIMARY KEY(day,category));
    INSERT INTO site_config VALUES ('ai_daily_limit','0',0)`)
  assert.equal((await charge({ DB: db }, 'generate')).ok, false)
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM ai_usage').get().n, 0)
  sql.exec("UPDATE site_config SET value='1' WHERE key='ai_daily_limit'")
  const usage = await charge({ DB: db }, 'generate')
  assert.equal(usage.ok, true)
  assert.equal((await charge({ DB: db }, 'generate')).ok, false)
  const yesterday = new Date(Date.parse(usage.day) - 86400000).toISOString().slice(0, 10)
  sql.prepare('INSERT INTO ai_usage VALUES (?, ?, ?)').run(yesterday, 'generate', 1)
  await refund({ DB: db }, 'generate', yesterday)
  assert.equal(sql.prepare('SELECT count FROM ai_usage WHERE day=?').get(yesterday).count, 0)
  assert.equal(sql.prepare('SELECT count FROM ai_usage WHERE day=?').get(usage.day).count, 1)
})
