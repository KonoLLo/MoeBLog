import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { loadModule } from './load-module.mjs'

const layer = await loadModule('src/modules/maintenance/backupData.ts')
const { backupModules, BACKUP_MODULES } = await loadModule('shared/maintenance/backup.ts')
const { credentialVault } = await loadModule('src/lib/credentialVault.ts')
const all = BACKUP_MODULES.map(m => m.id)
const now = Date.now()
let day = 0

// 每个测试独立的真实 SQLite 库，执行应用建表、FTS5、JSON、约束与事务。
async function fixture(t) {
  day++
  t.mock.method(Date, 'now', () => now + day * 86400001)
  const sql = new DatabaseSync(':memory:')
  t.after(() => sql.close())
  sql.exec('PRAGMA foreign_keys=ON')
  const DB = {
    prepare(query, values = []) {
      const all = () => ({ results: sql.prepare(query).all(...values) })
      return { bind: (...args) => DB.prepare(query, args), all, first: () => all().results[0], run: all }
    },
    async batch(statements) {
      sql.exec('BEGIN')
      try {
        const results = statements.map(s => s.all())
        sql.exec('COMMIT')
        return results
      } catch (error) {
        sql.exec('ROLLBACK')
        throw error
      }
    },
  }
  const { ensureSchema } = await loadModule('src/lib/schema.ts')
  await ensureSchema(DB)
  sql.exec(`
    INSERT INTO posts(id,slug,title,content,created_at,updated_at) VALUES
      (1,'first','中文','测试搜索',1,1),(3,'second','草稿','更多内容',1,1);
    INSERT INTO comments(post_id,author,content,approved,created_at) VALUES(1,'甲','待审核',0,1);
    INSERT INTO site_config VALUES ('admin_password_hash','private',1),('session_secret','private',1),
      ('stream_secret','private',1),('session_epoch','8',1),('unknown_key','private',1),
      ('gemini_key','dummy',1),('comic_options:12','{}',1);
    INSERT INTO comic_sources(id,name,source_key,script,headers,created_at) VALUES(12,'漫画','test','rule','{}',1);
    INSERT INTO video_sites(id,name,api_url,created_at) VALUES(7,'源','https://example.org',1);
    INSERT INTO video_subscriptions(id,kind,name,url) VALUES(1,'video','订阅','https://example.org');
    INSERT INTO video_subscription_sites VALUES(1,'key',7);
    INSERT INTO video_source_backups VALUES(7,'before','after',1);
    INSERT INTO owner_media_progress_epoch VALUES('book',2);
    INSERT INTO owner_media_progress VALUES('book','position','["1","a"]','0.25',1,2);
    INSERT INTO images(id,name,backend,remote_key,url,size,mime,created_at,thumb_url,thumb_remote_key)
      VALUES(1,'图','r2','a/b.jpg','/api/img/r2/a/b.jpg',123,'image/jpeg',1,'/api/img/r2/c.jpg','c.jpg'),
      (2,'图2','webdav','d.jpg','https://example.org/d.jpg',123,'image/jpeg',1,NULL,NULL);
    INSERT INTO albums VALUES(1,'相册',1,1);
    INSERT INTO anime(id,title,created_at) VALUES(1,'测试',1);
  `)
  const env = { DB, SESSION_SECRET: crypto.randomUUID() }
  const one = query => Object.values(sql.prepare(query).get())[0]
  const read = async (modules, job, limit = 2) => {
    let cursor = null
    const pages = []
    do {
      const page = await layer.readBackupPage(DB, modules, cursor, limit, job)
      pages.push(page)
      cursor = page.next
    } while (cursor)
    return pages
  }
  const stage = async (pages, job = 'r') => {
    const messages = []
    for (const [index, p] of pages.entries()) messages.push(...await layer.stageBackupPage(DB, job, index, p, env))
    return messages
  }
  return { DB, sql, env, one, read, stage }
}

test('备份快照固定跨页结果，按白名单恢复，重建全文搜索并递增进度版本', async t => {
  const { DB, sql, env, one, read, stage } = await fixture(t)
  const deleted = []
  env.CACHE = { list: async () => ({ list_complete: true, keys: [] }), delete: async key => deleted.push(key) }
  await layer.createBackupSnapshot(DB, 'a', all)
  sql.exec(`DELETE FROM posts; DELETE FROM comments; DELETE FROM video_sites;
    UPDATE site_config SET value='changed' WHERE key IN ('admin_password_hash','gemini_key','maintenance_enabled','session_epoch');
    DELETE FROM owner_media_progress; UPDATE owner_media_progress_epoch SET generation=8;`)
  await layer.createBackupSnapshot(DB, 'a', all)
  await assert.rejects(layer.createBackupSnapshot(DB, 'a', ['blog']))
  const pages = await read(all, 'a')
  const images = pages.flatMap(layer.backupImageKeys)
  assert.deepEqual(images, ['a/b.jpg','c.jpg'])
  assert.doesNotMatch(JSON.stringify(pages), /private|admin_password_hash|session_epoch|maintenance_enabled|_schema_version|_blog_revision/)
  assert.equal(pages.find(p => p.table === 'book_sources').rows.length, 0)
  assert.deepEqual(await stage(pages), [])
  assert.deepEqual(await stage(pages), [])
  await layer.cleanupBackupSnapshot(DB, 'a')
  await assert.rejects(read(all, 'a'))
  await layer.commitRestore(env, 'r', all, pages.length)
  assert.equal(one('SELECT count(*) FROM posts'), 2)
  assert.equal(one("SELECT post_id FROM posts_fts WHERE posts_fts MATCH '搜 AND 索'"), 1)
  assert.equal(one('SELECT approved FROM comments'), 0)
  assert.equal(one('SELECT source_id FROM video_subscription_sites'), 7)
  assert.equal(one('SELECT generation FROM owner_media_progress'), 9)
  assert.equal(one("SELECT generation FROM owner_media_progress_epoch WHERE kind='book'"), 9)
  assert.equal(one("SELECT value FROM site_config WHERE key='gemini_key'"), 'dummy')
  for (const key of ['admin_password_hash','session_epoch','maintenance_enabled']) {
    assert.equal(one(`SELECT value FROM site_config WHERE key='${key}'`), 'changed')
  }
  assert.notEqual(one("SELECT value FROM site_config WHERE key='_blog_revision'"), 'initial')
  assert(deleted.includes('site-config'))
  assert.equal(one('SELECT count(*) FROM maintenance_restore_pages'), 0)
})

test('选择恢复仅替换所选模块，拒绝缺页、重复冲突和孤立引用，任务断言随失败回滚', async t => {
  const { DB, sql, env, one, read, stage } = await fixture(t)
  const pages = (await read(all, undefined, 1)).filter(p => layer.backupModuleForTable(p.table) === 'blog')
  assert.equal(pages.length, 3)
  sql.exec("UPDATE posts SET title='新标题'; UPDATE anime SET title='新番'")
  const commit = (job, extra) => layer.commitRestore(env, job, ['blog'], pages.length, extra)
  await stage([pages[1], pages[2]], 'partial')
  await assert.rejects(commit('partial'))
  const broken = structuredClone(pages)
  broken[2].rows[0][1] = 999
  await stage(broken, 'orphan')
  await assert.rejects(commit('orphan', [DB.prepare('DELETE FROM anime')]))
  assert.equal(one('SELECT title FROM anime'), '新番')
  assert.equal(one('SELECT title FROM posts'), '新标题')
  await stage(pages)
  await assert.rejects(stage(broken))
  await assert.rejects(commit('r', [DB.prepare("SELECT json('lost lock')")]))
  assert.equal(one('SELECT title FROM posts'), '新标题')
  await commit('r')
  assert.equal(one('SELECT title FROM posts'), '中文')
  assert.equal(one('SELECT title FROM anime'), '新番')
  await layer.cleanupRestore(DB, 'orphan')
  await layer.cleanupRestore(DB, 'partial')
  assert.equal(one('SELECT count(*) FROM maintenance_restore_pages'), 0)
})

test('拒绝越界模块、非法键、伪造列和危险图片路径', async t => {
  const { DB } = await fixture(t)
  for (const bad of [null, [], ['all'], ['blog','blog']]) assert.throws(() => backupModules(bad))
  for (const [table, row] of [
    ['sqlite_master', []], ['site_config',['session_secret','x',1]], ['source_config',['admin_password_hash','x',1]],
    ['source_config',['comic_options:1x','x',1]], ['comments',[1,1,'name','body',null,1,1,'extra']],
    ['images',[1,'x','r2','../x','/api/img/r2/../x',1,null,null,null,1]],
  ]) await assert.rejects(layer.stageBackupPage(DB,'bad',0,{table,rows:[row],after:0,next:null}))
})

test('Emby 和 TMDB 授权只在原密钥下还原，换密钥后提醒重新授权', async t => {
  const { env, sql, one, read, stage } = await fixture(t)
  const url = 'https://example.org'
  const encrypted = await (await credentialVault(env, 'TMDB', 'rev', 'key')).seal('dummy')
  const account = await (await credentialVault(env, 'Emby', 's', url)).seal({ token: 'dummy' })
  sql.prepare("INSERT INTO site_config VALUES('_video_tmdb',?,1)").run(JSON.stringify({ revision: 'rev', kind: 'key', encrypted }))
  sql.prepare("INSERT INTO emby_servers VALUES('s','测试',?,?,1,1)").run(url, account)
  const pages = await read(['sources'])
  assert.deepEqual(await stage(pages), [])
  await layer.commitRestore(env, 'r', ['sources'], pages.length)
  assert.equal(one('SELECT credential FROM emby_servers'), account)
  env.SESSION_SECRET = crypto.randomUUID()
  sql.exec("DELETE FROM site_config WHERE key='_video_tmdb'")
  assert.equal((await stage(pages, 'changed')).length, 2)
  await layer.commitRestore(env, 'changed', ['sources'], pages.length)
  assert.equal(one('SELECT credential FROM emby_servers'), null)
  assert.equal(one("SELECT count(*) FROM site_config WHERE key='_video_tmdb'"), 0)
})

test('单篇正文超过目标分页字节数仍能跨页还原，空表清空旧行，不同任务的快照独立', async t => {
  const { DB, sql, env, one, read, stage } = await fixture(t)
  sql.exec('DELETE FROM comments')
  const body = '大'.repeat(71000)
  sql.prepare('UPDATE posts SET content=? WHERE id=1').run(body)
  await layer.createBackupSnapshot(DB, 'large', ['blog'])
  sql.exec("UPDATE posts SET content='较新'; INSERT INTO comments(post_id,author,content,created_at) VALUES(1,'甲','新评论',2)")
  await layer.createBackupSnapshot(DB, 'new', ['blog'])
  const pages = await read(['blog'], 'large', 64)
  assert.deepEqual(pages.map(p => p.rows.length), [1, 1, 0])
  await layer.cleanupBackupSnapshot(DB, 'large')
  assert.equal((await read(['blog'], 'new', 64))[0].rows[0][3], '较新')
  await stage(pages)
  await layer.commitRestore(env, 'r', ['blog'], pages.length)
  assert.equal(one('SELECT content FROM posts WHERE id=1'), body)
  assert.equal(one('SELECT count(*) FROM comments'), 0)
})
