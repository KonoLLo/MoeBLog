import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { registerHooks } from 'node:module'

const hook = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.endsWith('.ts') && specifier.startsWith('@/')) {
      return next(new URL('../web/src/' + specifier.slice(2) + '.ts', import.meta.url).href, context)
    }
    if (context.parentURL?.endsWith('.ts') && specifier.startsWith('.') && !specifier.endsWith('.ts')) return next(specifier + '.ts', context)
    return next(specifier, context)
  },
})
const { default: video } = await import('../src/modules/video/index.ts')
const { default: comic } = await import('../src/modules/comic/index.ts')
const { default: read } = await import('../src/modules/read/index.ts')
const { issueSession } = await import('../src/lib/auth.ts')
const { ensureSchema } = await import('../src/lib/schema.ts')
const { chooseSearchSources, levelMap } = await import('../web/src/lib/sourceSearch.ts')
const { aggregateSearch, loadVideoSearchScope } = await import('../web/src/lib/videoSearch.ts')
hook.deregister()

const rows = [{id:1},{id:2},{id:3},{id:4}]
const levels = levelMap([{id:1,is_special:0},{id:2,is_special:1},{id:3,is_special:1}])
const ids = (selected, options) => chooseSearchSources(rows, s => s.id, levels, selected, options).map(s => s.id)

test('所有前台搜索都排除特殊和停用源，旧开关与明确选择也不能开启', () => {
  assert.deepEqual(ids(undefined), [1])
  assert.deepEqual(ids(1), [1])
  assert.deepEqual(ids(2), [1])
  assert.deepEqual(ids(2, {explicitSpecial:2}), [1])
  assert.deepEqual(ids(undefined, {includeSpecial:true}), [1])
  assert.deepEqual(ids(2, {includeSpecial:true}), [1])
  assert.deepEqual(ids(4, {includeSpecial:true}), [1])
  assert.deepEqual(ids(1, {exclude:1,includeSpecial:true}), [])
  assert.deepEqual(chooseSearchSources([{id:2}], s=>s.id, levels, 2), [])
  assert.deepEqual(ids(2, {explicitSpecial:undefined}), [1])
})

test('视频浏览器聚合请求永不向 API 传递 includeSpecial 参数', async t => {
  const calls = []
  t.mock.method(globalThis,'fetch',async input => {
    calls.push(new URL(String(input),'https://test.invalid'))
    return Response.json({items:[]})
  })
  await aggregateSearch('普通标题', [1,2,3,4,5,6,7])
  assert.equal(calls.length,2)
  assert.ok(calls.every(u=>!u.searchParams.has('includeSpecial')))
  calls.length=0
  await aggregateSearch('普通标题', [1,2,3,4,5,6,7], undefined, undefined, true)
  assert.equal(calls.length,2)
  assert.ok(calls.every(u=>!u.searchParams.has('includeSpecial')))
})

function fixture(t) {
  const sql = new DatabaseSync(':memory:')
  t.after(() => sql.close())
  const db = {
    prepare(query) {
      return {
        args: [],
        bind(...args) { this.args = args; return this },
        first() { return sql.prepare(query).get(...this.args) ?? null },
        all() { return { results: sql.prepare(query).all(...this.args) } },
        run() { return { meta: sql.prepare(query).run(...this.args) } },
        execute() { return /^\s*SELECT\b/i.test(query) ? this.all() : { ...this.run(), results: [] } },
      }
    },
    async batch(stmts) {
      sql.exec('BEGIN')
      try {
        const results = stmts.map(s => s.execute())
        sql.exec('COMMIT')
        return results
      } catch (e) { sql.exec('ROLLBACK'); throw e }
    },
  }
  return { sql, db }
}

test('真实 Hono 管理/公开/搜索接口保留源配置，默认请求不命中特殊源及旧缓存', async t => {
  const { sql, db } = fixture(t)
  await ensureSchema(db)
  sql.exec(`
    INSERT INTO video_sites(id,name,api_url,enabled,created_at) VALUES
      (1,'普通站','https://example.org/1',1,1),(2,'待标记站','https://example.org/2',1,1),(3,'停用站','https://example.org/3',0,1);
    INSERT INTO comic_sources(id,name,source_key,script,cookie,created_at) VALUES(4,'漫画','c','some-script','private-cookie',1);
    INSERT INTO book_sources(id,name,source_url,rule_json,token,created_at) VALUES(5,'小说','https://example.org/b','{}','private-token',1);
  `)
  const cache = new Map(), edge = new Map(), deleted = []
  const previous = globalThis.caches
  globalThis.caches = { default: { async match(req) { return edge.get(req.url)?.clone() }, async put(req,res) { edge.set(req.url,res) } } }
  t.after(()=>{globalThis.caches=previous})
  const env = { DB:db, SESSION_SECRET:'source-level-test-secret', CACHE:{
    async get(key){return cache.get(key)},async put(key,value){cache.set(key,JSON.parse(value))},async delete(key){deleted.push(key);cache.delete(key)},
  }}
  const token = await issueSession(env,db)
  const auth = {Cookie:'moehub_session='+token,'Content-Type':'application/json'}
  const ctx = {waitUntil(){}}
  const get = (app,path) => app.request(path, {}, env, ctx)
  const mark = (app,path,body,headers=auth) => app.request(path,{method:'PUT',headers,body:JSON.stringify(body)},env,ctx)
  const videoCalls = []
  t.mock.method(globalThis,'fetch',async input=>{
    if (String(input).startsWith('/api/video/')) return video.request(String(input).slice('/api/video'.length), {}, env, ctx)
    const u = new URL(String(input))
    const id = Number(u.pathname.slice(1))
    videoCalls.push(id)
    return Response.json({list:[{vod_id:'item-'+id,vod_name:'影片 '+id}]})
  })
  const search = async query => (await get(video,'/search?q=movie&'+query)).json()
  assert.deepEqual((await search('ids=1,2,3')).items.map(s=>s.siteId),[1,2])
  assert.deepEqual(videoCalls.splice(0),[1,2])
  assert.equal((await mark(video,'/admin/sites/2/special',{special:true},{})).status,401)
  assert.equal((await mark(video,'/admin/sites/2/special',{special:'true'})).status,400)
  assert.equal((await mark(video,'/admin/sites/999/special',{special:true})).status,404)
  assert.equal((await mark(video,'/admin/sites/2/special',{special:true})).status,200)
  assert.deepEqual((await search('ids=1,2,3')).items.map(s=>s.siteId),[1])
  assert.deepEqual(videoCalls.splice(0),[1])
  assert.deepEqual((await search('ids=2')).items,[])
  assert.deepEqual(videoCalls.splice(0),[])
  assert.deepEqual((await search('ids=2&includeSpecial=1')).items,[])
  assert.deepEqual(videoCalls.splice(0),[])
  assert.deepEqual((await search('ids=1,2,3&includeSpecial=1')).items.map(s=>s.siteId),[1])
  assert.deepEqual((await search('ids=2&includeSpecial=true')).items,[])
  const publicSites = await (await get(video,'/sites')).json()
  assert.deepEqual(publicSites.sites.map(s=>[s.id,s.is_special]),[[1,0],[2,1]])
  assert.equal(sql.prepare('SELECT api_url FROM video_sites WHERE id=2').get().api_url,'https://example.org/2')

  for (const [app,id,table,secretField,secret,cacheKey] of [
    [comic,4,'comic_sources','cookie','private-cookie','comic-sources-v4'],
    [read,5,'book_sources','token','private-token','read-sources-v2'],
  ]) {
    const before = await (await get(app,'/sources')).json()
    assert.equal(before.sources[0].is_special,0)
    assert.equal((await mark(app,'/admin/sources/'+id+'/special',{special:true})).status,200)
    const meta = await get(app,'/source-levels')
    assert.match(meta.headers.get('Cache-Control'),/no-store/)
    assert.deepEqual((await meta.json()).sources.map(s=>({...s})),[{id,is_special:1}])
    const after = await (await get(app,'/sources')).json()
    assert.equal(after.sources[0].is_special,1)
    assert.equal(after.sources[0].id,id)
    assert.equal(sql.prepare(`SELECT ${secretField} AS value FROM ${table} WHERE id=?`).get(id).value,secret)
    assert.ok(deleted.includes(cacheKey))
    assert.equal((await mark(app,'/admin/sources/'+id+'/special',{special:false})).status,200)
    assert.equal((await (await get(app,'/source-levels')).json()).sources[0].is_special,0)
  }
  assert.ok(deleted.includes('video-sites-v2'))

  // Legacy administrator default still exists, but front-end video search uses
  // current enabled IDs instead of that persisted value or a browsed site.
  sql.exec(`
    INSERT OR REPLACE INTO site_config(key,value,updated_at) VALUES('video_default','2',1);
    INSERT INTO video_sites(id,name,api_url,enabled,created_at) VALUES(6,'另一普通站','https://example.org/6',1,1);
  `)
  videoCalls.length = 0
  const normalScope = await loadVideoSearchScope()
  assert.deepEqual(normalScope.ids,[1,6])
  await aggregateSearch('聚合测试',normalScope.ids)
  assert.deepEqual(videoCalls.splice(0),[1,6])
  // Even direct API opt-in cannot bypass the source classification.
  const opted = await (await get(video,'/search?q=another&ids=1,2,6&includeSpecial=1')).json()
  assert.deepEqual(opted.items.map(s=>s.siteId),[1,6])
  assert.deepEqual(videoCalls.splice(0),[1,6])
  assert.equal(sql.prepare("SELECT value FROM site_config WHERE key='video_default'").get().value,'2')
})

test('视频搜索和单站浏览使用独立入口；后台不再提供默认视频源设置', () => {
  const view = readFileSync(new URL('../web/src/views/VideoView.vue',import.meta.url),'utf8')
  const admin = readFileSync(new URL('../web/src/components/admin/VideoSitesPanel.vue',import.meta.url),'utf8')
  const targets = view.match(/async function searchTargets[\s\S]*?\n}/)?.[0]
  assert.ok(targets)
  assert.match(targets,/loadVideoSearchScope/)
  assert.doesNotMatch(targets,/browseSite|siteList|video_default/)
  assert.doesNotMatch(view,/video_default/)
  assert.match(view,/pickBrowseSite\(s.id\)/)
  assert.doesNotMatch(admin,/DefaultSource/)
})

test('三种前台首页和搜索结果页都不存在允许特殊源的开关，后台仍可标记', () => {
  for (const path of ['views/VideoView.vue','views/ComicView.vue','views/BookView.vue','components/Discovery.vue']) {
    const view=readFileSync(new URL('../web/src/'+path,import.meta.url),'utf8')
    assert.doesNotMatch(view,/SpecialSourceToggle|includeSpecial|include-special|explicitSpecial|包含特殊源/)
  }
  const admin=readFileSync(new URL('../web/src/components/admin/SourceLevelControl.vue',import.meta.url),'utf8')
  assert.match(admin,/普通源|特殊源/)
})
