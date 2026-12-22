import assert from 'node:assert/strict'
import { readFileSync,readdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import {build} from 'esbuild'
const currentBundle=await build({entryPoints:['src/lib/schema.ts'],bundle:true,write:false,format:'esm',platform:'node',target:'es2022'})
const currentModule='data:text/javascript;base64,'+Buffer.from(currentBundle.outputFiles[0].text).toString('base64')

let instance = 0
async function coldStart() {
  return (await import(currentModule+'#instance='+ ++instance)).ensureSchema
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
  const plan = sql.prepare('EXPLAIN QUERY PLAN ' + calls[0]).get('5', 0)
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

test('旧视频、漫画、小说源默认普通，重复升级保留分类、ID 与旧配置', async t => {
  const { sql, db } = fixture(t)
  sql.exec(readFileSync(new URL('../migrations/0001_init.sql', import.meta.url), 'utf8'))
  sql.exec(`
    ALTER TABLE comic_sources ADD COLUMN cookie TEXT;
    ALTER TABLE book_sources ADD COLUMN token TEXT;
    INSERT INTO video_sites(id,name,api_url,created_at) VALUES(42,'video','https://example.org/v',1);
    INSERT INTO comic_sources(id,name,source_key,script,cookie,created_at) VALUES(43,'comic','c','rules','private-cookie',1);
    INSERT INTO book_sources(id,name,source_url,rule_json,token,created_at) VALUES(44,'book','https://example.org/b','{}','private-token',1);
  `)
  await (await coldStart())(db)
  for (const [table,id] of [['video_sites',42],['comic_sources',43],['book_sources',44]]) {
    assert.equal(sql.prepare(`SELECT is_special FROM ${table} WHERE id=?`).get(id).is_special, 0)
    sql.prepare(`UPDATE ${table} SET is_special=1 WHERE id=?`).run(id)
  }
  sql.exec("UPDATE site_config SET value='3' WHERE key='_schema_version'")
  await (await coldStart())(db)
  for (const [table,id] of [['video_sites',42],['comic_sources',43],['book_sources',44]])
    assert.equal(sql.prepare(`SELECT is_special FROM ${table} WHERE id=?`).get(id).is_special, 1)
  assert.equal(sql.prepare('SELECT cookie FROM comic_sources WHERE id=43').get().cookie,'private-cookie')
  assert.equal(sql.prepare('SELECT token FROM book_sources WHERE id=44').get().token,'private-token')
})

test('从实际 v3 缺分级列的数据库手动迁移到 v4、运行时补 v5，重复执行旧 SQL 均安全', async t => {
  const { sql, db } = fixture(t)
  await (await coldStart())(db)
  // 新库运行时建表也有 DEFAULT 0，导入代码不必传新字段。
  sql.exec(`
    INSERT INTO video_sites(name,api_url,created_at) VALUES('v','https://example.org/v',1);
    INSERT INTO comic_sources(name,source_key,script,account,password,created_at) VALUES('c','c','rules','a','b',1);
    INSERT INTO book_sources(name,source_url,rule_json,token,created_at) VALUES('b','https://example.org/b','{}','t',1);
  `)
  for (const table of ['video_sites','comic_sources','book_sources']) {
    assert.equal(sql.prepare(`SELECT is_special FROM ${table}`).get().is_special,0)
    sql.exec(`ALTER TABLE ${table} DROP COLUMN is_special`)
  }
  sql.exec("UPDATE site_config SET value='3' WHERE key='_schema_version'")
  const migration = readFileSync(new URL('../migrations/0014_source_levels.sql', import.meta.url),'utf8')
  sql.exec(migration)
  await (await coldStart())(db)
  assert.equal(sql.prepare("SELECT value FROM site_config WHERE key='_schema_version'").get().value,'5')
  for (const table of ['video_sites','comic_sources','book_sources']) {
    assert.equal(sql.prepare(`SELECT is_special FROM ${table}`).get().is_special,0)
    sql.exec(`UPDATE ${table} SET is_special=1`)
  }
  sql.exec(migration)
  await (await coldStart())(db)
  for (const table of ['video_sites','comic_sources','book_sources'])
    assert.equal(sql.prepare(`SELECT is_special FROM ${table}`).get().is_special,1)
  assert.equal(sql.prepare('SELECT password FROM comic_sources').get().password,'b')
  assert.equal(sql.prepare('SELECT token FROM book_sources').get().token,'t')
})

async function oldV4(sql,db){
  const root=new URL('../migrations/',import.meta.url)
  for(const name of readdirSync(root).filter(name=>name<'0015'&&name.endsWith('.sql')).sort())sql.exec(readFileSync(new URL(name,root),'utf8'))
  await (await import('./fixtures/reader-session/v4-schema.ts?instance='+ ++instance)).ensureSchema(db)
  sql.exec("INSERT OR REPLACE INTO site_config(key,value,updated_at) VALUES('_schema_version','4',0),('site_name','original-v4-site',0)")
  sql.exec("INSERT INTO book_sources(id,name,source_url,rule_json,token,created_at,is_special) VALUES(42,'original','https://fixture.invalid','{}','synthetic-existing-value',1,1)")
}
test('真实 v4 SQL 历史迁移→v5 自动和手动幂等，新 reader 表默认空，旧数据完整',async t=>{
  const {sql,db}=fixture(t);await oldV4(sql,db)
  const before=sql.prepare('SELECT * FROM book_sources').get()
  const migration=readFileSync(new URL('../migrations/0015_personal_reader.sql',import.meta.url),'utf8')
  sql.exec(migration);sql.exec(migration)
  await(await coldStart())(db)
  assert.equal(sql.prepare("SELECT value FROM site_config WHERE key='_schema_version'").get().value,'5')
  assert.equal(sql.prepare("SELECT value FROM site_config WHERE key='site_name'").get().value,'original-v4-site')
  assert.deepEqual(sql.prepare('SELECT * FROM book_sources').get(),before)
  for(const table of ['personal_reader_owner','personal_reader_session','personal_reader_authorization'])assert.equal(sql.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n,0)
  sql.exec("INSERT INTO personal_reader_owner(slot,owner_id,enabled) VALUES(1,'synthetic-owner',1)")
  sql.exec(migration);await(await coldStart())(db)
  assert.equal(sql.prepare('SELECT enabled FROM personal_reader_owner').get().enabled,1,'reconcile does not silently reset chosen feature state')
})
test('v5 reader schema name conflict and transaction failure preserve v4 marker and old data, retry only after correction',async t=>{
  const {sql,db}=fixture(t);await oldV4(sql,db)
  const before=sql.prepare('SELECT * FROM book_sources').get()
  sql.exec('CREATE TABLE personal_reader_owner(slot TEXT PRIMARY KEY)')
  const start=await coldStart();await assert.rejects(start(db),/personal reader schema conflict/)
  assert.equal(sql.prepare("SELECT value FROM site_config WHERE key='_schema_version'").get().value,'4')
  assert.equal(sql.prepare("SELECT name FROM sqlite_master WHERE name='personal_reader_session'").get(),undefined)
  sql.exec("DROP TABLE personal_reader_owner; CREATE TRIGGER fail_v5 BEFORE INSERT ON site_config WHEN NEW.key='_schema_version' BEGIN SELECT RAISE(ABORT,'v5 migration failed'); END")
  await assert.rejects(start(db),/v5 migration failed/)
  assert.equal(sql.prepare("SELECT value FROM site_config WHERE key='_schema_version'").get().value,'4')
  assert.equal(sql.prepare("SELECT name FROM sqlite_master WHERE name='personal_reader_session'").get(),undefined)
  assert.deepEqual(sql.prepare('SELECT * FROM book_sources').get(),before)
  sql.exec('DROP TRIGGER fail_v5');await start(db)
  assert.equal(sql.prepare("SELECT value FROM site_config WHERE key='_schema_version'").get().value,'5')
  assert.deepEqual(sql.prepare('SELECT * FROM book_sources').get(),before)
})
