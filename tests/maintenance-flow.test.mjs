import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { loadModule } from './load-module.mjs'
import { mockBucket } from './fixtures/maintenance.mjs'

const origin = 'https://demo.invalid'
const base = '/api/maintenance'
const password = 'offline-password'
const hourly = '0 * * * *'
const monthly = '0 1 1 * *'
const now = Date.now()
let day = 0
async function setup(t) {
  const time = now + (++day)*86400001
  t.mock.method(Date,'now',()=>time)
  const { default: app } = await loadModule('src/index.ts')
  const sql = new DatabaseSync(':memory:')
  t.after(()=>sql.close())
  sql.exec('PRAGMA foreign_keys=ON')
  const DB = {
    prepare(query,values=[]) {
      const all = () => ({results:sql.prepare(query).all(...values),meta:sql.prepare('SELECT changes() AS changes').get()})
      return {bind:(...args)=>DB.prepare(query,args), all, run:all, first:()=>all().results[0]||null}
    },
    async batch(statements) {
      sql.exec('BEGIN')
      try { const r=statements.map(s=>s.all()); sql.exec('COMMIT'); return r }
      catch(e) {sql.exec('ROLLBACK');throw e}
    },
  }
  const {objects,bucket}=mockBucket()
  const env={DB,IMG_BUCKET:bucket,ADMIN_PASSWORD:password,BACKUP_SECRET:randomBytes(32).toString('hex'),
    SESSION_SECRET:'unit-test-session',CACHE:{async get(){return null},async delete(){},async put(){}}}
  let cookie=''
  async function call(path, body, auth=true,from=origin) {
    return app.request(origin+path,{
      method:body===undefined?'GET':'POST',headers:{origin:from,cookie:auth?cookie:'','Content-Type':'application/json'},
      body:JSON.stringify(body)
    },env)
  }
  async function api(path,body,code=200) {
    const r=await call(base+path,body)
    const value=await r.json()
    assert.equal(r.status,code,path+' '+(value.error||''))
    return value
  }
  const login=await call('/api/auth/login',{password})
  assert.equal(login.status,200)
  cookie=login.headers.get('set-cookie').split(';')[0]
  const tick=async (when,cron=hourly)=>{
    const work=[]
    app.scheduled({cron,scheduledTime:when},env,{waitUntil:p=>work.push(p)})
    await Promise.all(work)
  }
  const {advance,progress}=await loadModule('src/modules/maintenance/jobs.ts')
  async function finish(id) {
    for(let i=0;i<100;i++){
      const job=progress(await advance(env,id))
      if(!job.active) return job
    }
    assert.fail('任务未收敛')
  }
  sql.exec("INSERT INTO posts(id,title,slug,content,created_at,updated_at) VALUES (1,'旧文','sample','测试正文',1,1)")
  return {sql,env,call,api,objects,tick,finish,advance}
}

test('系统维护只对管理员开放，隔离请求来源、DTO 和密码二次验证',async t=>{
  const {call,api,env}=await setup(t)
  for(const path of ['/overview','/backup','/health/settings','/usage']) {
    const guest=await call(base+path,undefined,false)
    assert.equal(guest.status,401)
    assert.match(guest.headers.get('cache-control'),/no-store/)
  }
  assert.equal((await call(base+'/backup/start',{images:false},true,'https://external.invalid')).status,403)
  const result=await api('/backup')
  assert.equal(result.configured,true)
  assert(!JSON.stringify(result).includes(env.BACKUP_SECRET))
  await api('/backup/settings',{...result.settings,enabled:true},400)
  await api('/backup/settings',{...result.settings,keep:0},400)
  const {job}=await api('/backup/start',{images:false})
  await api('/backup/start',{images:false},409)
  await api('/backup/cancel',{id:job.id})
  assert.equal((await api('/backup/job')).job.active,false)
  delete env.BACKUP_SECRET
  await api('/backup/start',{images:false},409)
  assert.equal((await api('/backup')).configured,false)
})

test('旧听书进度和其他进度一起跨页备份，可在缺少旧版本号时恢复',async t=>{
  const {sql,api,finish}=await setup(t)
  const insert=sql.prepare('INSERT INTO owner_media_progress VALUES(?,?,?,?,?,0)')
  for(let i=0;i<65;i++) insert.run('book','position',JSON.stringify(['1',String(i)]),'0.25',i)
  for(const i of [1,2]) insert.run('audio','recent',JSON.stringify(['old',String(i)]),JSON.stringify({position:i}),10+i)
  const {job:{id}}=await api('/backup/start',{images:false})
  assert.equal((await finish(id)).error,false)
  assert.equal((await api('/backup/preview?id='+id)).counts.progress,67)
  sql.exec("DELETE FROM owner_media_progress WHERE kind='audio'")
  const restore=await api('/backup/restore',{id,modules:['progress'],password})
  assert.equal((await finish(restore.job.id)).error,false)
  const rows=sql.prepare("SELECT payload,generation FROM owner_media_progress WHERE kind='audio' ORDER BY updated_at").all()
  assert.deepEqual(rows.map(r=>[r.payload,r.generation]),[['{"position":1}',1],['{"position":2}',1]])
  assert.equal(sql.prepare("SELECT count(*) n FROM owner_media_progress WHERE kind='book'").get().n,65)
})

test('未知进度或无效 JSON 立即报告表名，清理快照且不输出原始值',async t=>{
  const {sql,api,finish,objects}=await setup(t)
  for(const [kind,value] of [['other','{}'],['audio','private-bad-json'],['comic','null']]){
    sql.exec('DELETE FROM owner_media_progress')
    sql.prepare('INSERT INTO owner_media_progress VALUES(?,?,?,?,1,0)').run(kind,'recent','["private"]',value)
    const {job:{id}}=await api('/backup/start',{images:false})
    const job=await finish(id)
    assert.equal(job.error,true)
    assert.match(job.message,/owner_media_progress/)
    assert.doesNotMatch(job.message,/private/)
    assert.equal(sql.prepare('SELECT count(*) n FROM maintenance_backup_rows').get().n,0)
    assert.equal(sql.prepare('SELECT count(*) n FROM owner_media_progress').get().n,1)
    assert.equal(objects.size,0)
  }
})

test('选择性恢复有写保护和还原点，保留新配置，不消耗查看进度的密码次数',async t=>{
  const {sql,api,finish,env,advance}=await setup(t)
  const {job}=await api('/backup/start',{images:false})
  assert.equal((await finish(job.id)).error,false)
  const id=job.id
  for(let i=0;i<8;i++) await api('/backup/job')
  const m=await api('/backup/preview?id='+id)
  assert.equal(m.counts.blog,1)
  sql.exec("UPDATE posts SET title='新文'; INSERT OR REPLACE INTO site_config VALUES ('site_name','新标题',1)")
  await api('/backup/restore',{id,modules:['blog'],password:'wrong'},403)
  const restore=await api('/backup/restore',{id,modules:['blog'],password})
  const rid=restore.job.id
  while ((await advance(env,rid)).phase==='check') { /* validate pages */ }
  await advance(env,rid)
  assert.throws(()=>sql.exec("UPDATE posts SET title='并发写'"),/restore in progress/)
  assert.equal((await finish(rid)).error,false)
  assert.equal(sql.prepare('SELECT title FROM posts').get().title,'旧文')
  assert.equal(sql.prepare("SELECT value FROM site_config WHERE key='site_name'").get().value,'新标题')
  assert.equal(sql.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='trigger' AND name LIKE 'maint_guard_%'").get().n,0)
  const state=await api('/backup')
  assert(state.entries.some(item=>item.origin==='safety'&&item.id===rid))
  assert.deepEqual((await api('/backup/preview?id='+rid)).modules,['blog'])
  const undo=await api('/backup/restore',{id:rid,modules:['blog'],password})
  assert.equal((await finish(undo.job.id)).error,false)
  assert.equal(sql.prepare('SELECT title FROM posts').get().title,'新文')
  await api('/backup/delete',{id,password})
  assert(!(await api('/backup')).entries.some(item=>item.id===id))
})

test('不完整归档不切换业务表，取消还原解除写锁并清理暂存',async t=>{
  const {sql,api,objects,env,finish,advance}=await setup(t)
  const {job:{id}}=await api('/backup/start',{images:false})
  await finish(id)
  sql.exec("UPDATE posts SET title='保留这篇'")
  const args={id,modules:['blog'],password}
  const rid=(await api('/backup/restore',args)).job.id
  while ((await advance(env,rid)).phase==='check') {}
  await advance(env,rid)
  await api('/backup/cancel',{id:rid})
  sql.exec('UPDATE posts SET views=views+1')
  assert(objects.delete([...objects.keys()].find(k=>k.endsWith('/p1'))))
  const broken=await api('/backup/restore',args)
  assert.equal((await finish(broken.job.id)).error,true)
  assert.equal(sql.prepare('SELECT title FROM posts').get().title,'保留这篇')
  assert.equal(sql.prepare('SELECT count(*) AS n FROM maintenance_restore_pages').get().n,0)
})

test('校验完所有数据页再补图，恢复不会覆盖已有的 R2 文件',async t=>{
  const {sql,api,objects,env,finish}=await setup(t)
  const image='202612/photo.jpg'
  const thumb='202612/photo-sm.jpg'
  sql.prepare("INSERT INTO images(name,backend,remote_key,url,size,mime,thumb_remote_key,thumb_url,created_at) VALUES('photo','r2',?,?,3,'image/jpeg',?,?,1)")
    .run(image,'/api/img/r2/'+image,thumb,'/api/img/r2/'+thumb)
  await env.IMG_BUCKET.put(image,'old')
  await env.IMG_BUCKET.put(thumb,'small')
  const {job:{id}}=await api('/backup/start',{images:true})
  assert.equal((await finish(id)).error,false)
  const manifest=await api('/backup/preview?id='+id)
  assert.equal(manifest.imageCount,2)
  await env.IMG_BUCKET.put(image,'new')
  objects.delete(thumb)
  const key=[...objects.keys()].find(k=>k.endsWith('/p'+(manifest.pages-1)))
  const last=objects.get(key)
  assert(objects.delete(key))
  const args={id,modules:['images'],password}
  assert.equal((await finish((await api('/backup/restore',args)).job.id)).error,true)
  assert.equal(objects.has(thumb),false)
  objects.set(key,last)
  assert.equal((await finish((await api('/backup/restore',args)).job.id)).error,false)
  assert.equal(objects.get(thumb).body.toString(),'small')
  assert.equal(objects.get(image).body.toString(),'new')
})

test('部署配置只注册每小时整点维护和 DNSHE 月调度',()=>{
  const config=readFileSync(new URL('../wrangler.toml',import.meta.url),'utf8')
  const crons=config.match(/^crons\s*=\s*(\[[^\]]+\])/m)
  assert.ok(crons)
  assert.deepEqual(JSON.parse(crons[1]).sort(),[hourly,monthly].sort())
})

test('整点调度兼容原有时间戳，默认仅写一次心跳，忽略并发重复和过期事件',async t=>{
  const {api,tick,sql}=await setup(t)
  const time=Date.parse('2026-12-01T00:00:00Z')
  await api('/overview')
  const previous=Date.parse('2026-11-30T23:17:00Z')
  sql.prepare("INSERT INTO maintenance_state VALUES('scheduler:last',?,?)").run(JSON.stringify(previous),previous)
  const changes=()=>sql.prepare('SELECT total_changes() AS n').get().n
  const before=changes()
  await Promise.all([tick(time),tick(time)])
  await tick(time-3600000)
  await tick(time+17*60000,'17 * * * *')
  assert.equal(changes()-before,1)
  const overview=await api('/overview')
  assert.equal(overview.tick,time)
  assert.deepEqual(overview.events,[])
})

test('每月 1 日北京时间 09:00 维护与 DNSHE 分别执行一次，旧触发器不启动任一任务',async t=>{
  const {api,tick,env,sql}=await setup(t)
  const time=Date.parse('2026-12-01T01:00:00Z')
  env.DNSHE_API_KEY='offline-key'
  env.DNSHE_API_SECRET='offline-secret'
  sql.exec(`INSERT INTO dnshe_settings VALUES(1,1,'["demo.invalid"]')`)
  const dns=t.mock.method(globalThis,'fetch',async()=>Response.json({success:true,subdomains:[]}))
  env.ASSETS={fetch:async()=>new Response(null,{headers:{'content-type':'image/png'}})}
  await api('/health/settings',{enabled:true})
  await tick(Date.parse('2026-12-01T00:17:00Z'),'17 * * * *')
  assert.equal((await api('/overview')).tick,0)
  assert.equal(dns.mock.callCount(),0)
  await Promise.all([tick(time),tick(time,monthly),tick(time),tick(time,monthly)])
  const overview=await api('/overview')
  assert.equal(overview.tick,time)
  assert.equal(overview.health.at,time)
  assert.equal(overview.events.filter(e=>e.kind==='health').length,1)
  assert.equal(dns.mock.callCount(),1)
  assert.equal(sql.prepare("SELECT status FROM dnshe_runs WHERE month='2026-12'").get().status,'complete')
})

test('自动调度默认关闭，按北京时间和每周频率触发，重复事件不会再次提交',async t=>{
  const {api,tick,env,finish}=await setup(t)
  const ids=[]
  env.BACKUP_WORKFLOW={async create({id,params}){assert.equal(id,params.job);ids.push(id)}}
  const time=Date.parse('2026-12-27T19:00:00Z')
  await tick(time)
  assert.equal(ids.length,0)
  await api('/backup/settings',{enabled:true,frequency:'week',keep:7,hour:3,images:false})
  await tick(time+86400000)
  assert.equal(ids.length,0)
  await tick(time+7*86400000)
  await tick(time+7*86400000)
  assert.equal(ids.length,1)
  assert.equal((await finish(ids[0])).error,false)
  assert.equal((await api('/backup')).entries[0].origin,'auto')
})
