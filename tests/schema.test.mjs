import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'

let instance = 0
async function coldStart() {
  return (await import('../src/lib/schema.ts?instance=' + ++instance)).ensureSchema
}

// 用真实 SQLite 执行建表和迁移，模拟 D1 batch 的原子提交。
function fixture(t) {
  const sql = new DatabaseSync(':memory:')
  t.after(() => sql.close())
  const calls = []
  const db = {
    prepare(query) {
      calls.push(query)
      return {
        args: [],
        bind(...args) { this.args = args; return this },
        first() { return sql.prepare(query).get(...this.args) ?? null },
        all() { return { results: sql.prepare(query).all(...this.args) } },
      }
    },
    async batch(statements) {
      sql.exec('BEGIN')
      try {
        const result = statements.map(s => s.all())
        sql.exec('COMMIT')
        return result
      } catch (err) {
        sql.exec('ROLLBACK')
        throw err
      }
    },
  }
  return { sql, db, calls }
}

test('空库建好后，下一实例只按主键查一次，热请求不查库', async t => {
  const { sql, db, calls } = fixture(t)
  await (await coldStart())(db)
  assert.ok(sql.prepare("SELECT 1 FROM site_config WHERE key='music_id'").get())
  assert.ok(sql.prepare("SELECT 1 FROM sqlite_master WHERE name='idx_video_sites_enabled'").get())
  calls.length = 0
  const start = await coldStart()
  await start(db)
  await start(db)
  assert.equal(calls.length, 1)
  const plan = sql.prepare('EXPLAIN QUERY PLAN ' + calls[0]).get('3', 0)
  assert.match(plan.detail, /SEARCH site_config USING INDEX .*key=/)
})

test('旧库只补缺项，保留自定义设置，过期或版本不匹配时复查', async t => {
  const { sql, db, calls } = fixture(t)
  sql.exec(readFileSync(new URL('../migrations/0001_init.sql', import.meta.url), 'utf8'))
  sql.exec("INSERT OR REPLACE INTO site_config VALUES ('music_id','custom',1)")
  await (await coldStart())(db)
  assert.equal(sql.prepare("SELECT value FROM site_config WHERE key='music_id'").get().value, 'custom')
  sql.prepare('SELECT auth_error, refresh_token FROM book_sources').all()
  sql.prepare('SELECT cover FROM posts').all()
  sql.prepare('SELECT ts FROM monitor_records').all()
  assert.equal(calls.filter(q => q.includes('pragma_table_info')).length, 4)
  for (const change of ["value='old'", 'updated_at=0']) {
    sql.exec("UPDATE site_config SET " + change + " WHERE key='_schema_version'; DROP INDEX idx_book_sources_auth")
    await (await coldStart())(db)
    assert.ok(sql.prepare("SELECT 1 FROM sqlite_master WHERE name='idx_book_sources_auth'").get())
  }
})

test('升级失败回滚，重试成功前不标记就绪', async t => {
  const { sql, db } = fixture(t)
  sql.exec(readFileSync(new URL('../migrations/0001_init.sql', import.meta.url), 'utf8'))
  sql.exec(`CREATE TRIGGER fail_marker BEFORE INSERT ON site_config WHEN NEW.key='_schema_version'
    BEGIN SELECT RAISE(ABORT,'write failed'); END`)
  const start = await coldStart()
  await assert.rejects(start(db), /write failed/)
  assert.equal(sql.prepare("SELECT 1 FROM site_config WHERE key='_schema_version'").get(), undefined)
  assert.throws(() => sql.prepare('SELECT cover FROM posts'), /no such column/)
  sql.exec('DROP TRIGGER fail_marker')
  await start(db)
  sql.prepare('SELECT cover FROM posts').all()
})

test('多个实例同时升级旧库，落后者复核已提交的版本', async t => {
  const { sql, db } = fixture(t)
  sql.exec(readFileSync(new URL('../migrations/0001_init.sql', import.meta.url), 'utf8'))
  const starts = await Promise.all([coldStart(), coldStart()])
  await Promise.all(starts.map(start => start(db)))
  assert.equal(sql.prepare("SELECT count(*) AS n FROM site_config WHERE key='_schema_version'").get().n, 1)
})

test('长寿命实例次日重新检查数据库结构', async t => {
  const { sql, db } = fixture(t)
  const originalNow = Date.now
  let clock = originalNow()
  Date.now = () => clock
  t.after(() => { Date.now = originalNow })
  const start = await coldStart()
  await start(db)
  sql.exec('DROP INDEX idx_book_sources_auth')
  clock += 86401 * 1000
  await start(db)
  assert.ok(sql.prepare("SELECT 1 FROM sqlite_master WHERE name='idx_book_sources_auth'").get())
})

test('运行时为旧监控节点补上采样周期，保留节点与自定义值', async t => {
  const { sql, db } = fixture(t)
  sql.exec(readFileSync(new URL('../migrations/0005_monitor.sql', import.meta.url), 'utf8'))
  sql.exec("INSERT INTO monitor_nodes (name,token,created_at) VALUES ('existing','a',1)")
  await (await coldStart())(db)
  assert.equal(sql.prepare("SELECT interval_sec FROM monitor_nodes WHERE token='a'").get().interval_sec, 60)
  sql.exec("UPDATE monitor_nodes SET interval_sec=120 WHERE token='a'")
  await (await coldStart())(db)
  assert.equal(sql.prepare("SELECT interval_sec FROM monitor_nodes WHERE token='a'").get().interval_sec, 120)
})
