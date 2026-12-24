const assert=require('node:assert/strict')
// Optional integration test: Node 22.13+ (tested with Node 24).
// This uses a fresh in-memory database, a simulated KV/R2, and never contacts a real service.
const {DatabaseSync}=require('node:sqlite')
const {randomBytes}=require('node:crypto')
const {mkdtempSync,rmSync}=require('node:fs')
const {tmpdir}=require('node:os')
const {join}=require('node:path')
const runtimeDir=mkdtempSync(join(tmpdir(),'moeblog-worker-fixture-'))
const bundle=join(runtimeDir,'worker.cjs')
let app
try{
  require('esbuild').buildSync({entryPoints:[join(__dirname,'../src/index.ts')],bundle:true,platform:'node',format:'cjs',outfile:bundle,logLevel:'silent'})
  app=require(bundle).default
}catch(error){rmSync(runtimeDir,{recursive:true,force:true});throw error}
const db=new DatabaseSync(':memory:')
const normalize=x=>typeof x==='bigint'?Number(x):x
const dbShim={
  prepare(sql){return statement(sql,[])},
  async batch(stmts){db.exec('BEGIN');try{const result=stmts.map(s=>s._exec());db.exec('COMMIT');return result}catch(e){db.exec('ROLLBACK');throw e}},
  async exec(sql){db.exec(sql);return {count:1,duration:0}}
}
function statement(sql,params){
  function exec(){
    const stmt=db.prepare(sql)
    if(stmt.columns().length){const rows=stmt.all(...params);return {success:true,results:rows,meta:{changes:0,last_row_id:0}}}
    const v=stmt.run(...params);return {success:true,results:[],meta:{changes:normalize(v.changes),last_row_id:normalize(v.lastInsertRowid)}}
  }
  return {bind(...a){return statement(sql,a)},_exec:exec,async run(){return exec()},async all(){return exec()},async first(column){const row=db.prepare(sql).get(...params);return row?(column?row[column]:row):null},async raw(){const stmt=db.prepare(sql);stmt.setReturnArrays(true);return stmt.all(...params)}}
}
const kv=new Map(), cache=new Map(), objects=new Map()
globalThis.caches={default:{async match(req){return cache.get(req.url)?.clone()},async put(req,res){cache.set(req.url,res.clone())},async delete(req){return cache.delete(req.url)}}}
let forbiddenFetches=0
globalThis.fetch=async()=>{forbiddenFetches++;throw Error('external network disabled in isolated fixture')}
const password=randomBytes(24).toString('hex')
const env={DB:dbShim,CACHE:{async get(k,type){const v=kv.get(k);return v===undefined?null:type==='json'?JSON.parse(v):v},async put(k,v){kv.set(k,v)},async delete(k){kv.delete(k)},async list(opts={}){return {keys:[...kv.keys()].filter(k=>k.startsWith(opts.prefix||'')).map(name=>({name})),list_complete:true}}},ADMIN_PASSWORD:password,SESSION_SECRET:randomBytes(32).toString('hex'),STREAM_SECRET:randomBytes(32).toString('hex'),IMG_BUCKET:{async put(key,body,options){objects.set(key,{bytes:new Uint8Array(body),httpMetadata:options?.httpMetadata})},async get(key){const item=objects.get(key);return item?{body:item.bytes,httpMetadata:item.httpMetadata,httpEtag:'fixture'}:null},async delete(key){objects.delete(key)}},ASSETS:{async fetch(){return new Response('fixture')}}}
const origin='https://fixture.invalid'
const results=[]
let cookie=''
async function request(path,method='GET',body,admin=false,extraHeaders={}){
  const headers={'Origin':origin,...(body instanceof FormData?{}:{'Content-Type':'application/json'}),...extraHeaders}
  if(admin&&cookie)headers.Cookie=cookie
  const waits=[]
  const resp=await app.fetch(new Request(origin+path,{method,headers,...(body!==undefined?{body:body instanceof FormData?body:JSON.stringify(body)}:{})}),env,{waitUntil(p){waits.push(p)},passThroughOnException(){}})
  await Promise.allSettled(waits)
  const text=await resp.text();let data;try{data=JSON.parse(text)}catch{data=text}
  return {status:resp.status,data,cookie:resp.headers.get('set-cookie'),cacheControl:resp.headers.get('cache-control'),responseOrigin:resp.headers.get('x-moe-response-origin')}
}
async function check(name,fn){
  await fn();results.push(name);console.log('PASS',name)
}
(async()=>{
  await check('fresh SQLite schema initializes during ordinary Worker request',async()=>{
    const r=await request('/api/site-config')
    assert.equal(r.status,200)
    assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE name='posts'").get())
  })
  await check('administrator can log in with isolated fixture credentials',async()=>{
    const r=await request('/api/auth/login','POST',{password})
    assert.equal(r.status,200)
    assert.ok(r.cookie)
    cookie=r.cookie.split(';')[0]
    const status=await request('/api/auth/me','GET',undefined,true)
    assert.equal(status.data.admin,true)
  })
  let id,slug
  await check('admin creates a draft and retrieves its full editable content',async()=>{
    const r=await request('/api/blog/admin/posts','POST',{title:'独立测试文章',content:'测试正文，边缘函数。',tags:['测试'],category:'教程',status:'draft',slug:'fixture-draft'},true)
    assert.equal(r.status,201);id=r.data.id;slug=r.data.slug
    const detail=await request('/api/blog/admin/posts/'+id,'GET',undefined,true)
    assert.equal(detail.status,200);assert.equal(detail.data.post.content,'测试正文，边缘函数。')
    assert.equal(detail.data.post.status,'draft')
  })
  await check('publishing updates article list, detail, Chinese search and RSS',async()=>{
    let r=await request('/api/blog/admin/posts/'+id,'PUT',{title:'独立测试文章',content:'测试正文，边缘函数。',tags:['测试'],category:'教程',status:'published'},true)
    assert.equal(r.status,200)
    r=await request('/api/blog/posts');assert.equal(r.status,200);assert.ok(r.data.posts.some(p=>p.slug===slug))
    r=await request('/api/blog/posts/'+slug);assert.equal(r.status,200);assert.equal(r.data.post.content,'测试正文，边缘函数。')
    r=await request('/api/blog/search?q='+encodeURIComponent('边缘'));assert.equal(r.status,200);assert.ok(r.data.posts.some(p=>p.slug===slug))
    r=await request('/rss.xml');assert.equal(r.status,200);assert.match(r.data,/独立测试文章/)
  })
  await check('editing published body refreshes detail and Chinese search index',async()=>{
    let r=await request('/api/blog/admin/posts/'+id,'PUT',{title:'更新文章',content:'新正文，星空漫游。',tags:['测试'],category:'教程',status:'published'},true)
    assert.equal(r.status,200)
    r=await request('/api/blog/posts/'+slug);assert.equal(r.status,200);assert.equal(r.data.post.content,'新正文，星空漫游。')
    r=await request('/api/blog/search?q='+encodeURIComponent('星空'));assert.ok(r.data.posts.some(p=>p.slug===slug))
    r=await request('/api/blog/search?q='+encodeURIComponent('边缘'));assert.ok(!r.data.posts.some(p=>p.slug===slug))
  })
  await check('public comment and admin listing work with local fixture only',async()=>{
    const r=await request('/api/blog/posts/'+slug+'/comments','POST',{author:'本地测试',content:'谢谢分享，测试评论。'})
    assert.ok([200,201,202].includes(r.status))
    const admin=await request('/api/blog/admin/comments','GET',undefined,true)
    assert.equal(admin.status,200);assert.ok(JSON.stringify(admin.data).includes('测试评论'))
    const item=admin.data.comments.find(x=>x.content.includes('测试评论'))
    assert.ok(item)
    assert.equal((await request('/api/blog/admin/comments/'+item.id,'PUT',{},true)).status,200)
    const visible=await request('/api/blog/posts/'+slug+'/comments')
    assert.ok(visible.data.comments.some(x=>x.id===item.id))
    assert.equal((await request('/api/blog/admin/comments/'+item.id,'DELETE',undefined,true)).status,200)
    const removed=await request('/api/blog/posts/'+slug+'/comments')
    assert.ok(!removed.data.comments.some(x=>x.id===item.id))
  })
  await check('delete fixture post and refresh public list/search',async()=>{
    let r=await request('/api/blog/admin/posts/'+id,'DELETE',undefined,true);assert.equal(r.status,200)
    r=await request('/api/blog/posts');assert.ok(!r.data.posts.some(p=>p.slug===slug))
    r=await request('/api/blog/search?q='+encodeURIComponent('星空'));assert.ok(!r.data.posts.some(p=>p.slug===slug))
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
  })

  await check('site configuration save updates public configuration',async()=>{
    const before=await request('/api/site-config');assert.equal(before.status,200)
    const r=await request('/api/blog/admin/config','PUT',{values:{site_name:'本地测试站',posts_per_page:'5'}},true);assert.equal(r.status,200)
    const after=await request('/api/site-config');assert.equal(after.status,200);assert.ok(JSON.stringify(after.data).includes('本地测试站'))
  })
  await check('video source management creates and deletes only an offline fixture',async()=>{
    const r=await request('/api/video/admin/sites','POST',{name:'本地视频模拟源',apiUrl:'https://fixture.invalid/videos',protocol:'json'},true)
    assert.equal(r.status,201);assert.ok(r.data.id)
    const list=await request('/api/video/admin/sites','GET',undefined,true)
    assert.ok(JSON.stringify(list.data).includes('本地视频模拟源'))
    assert.equal((await request('/api/video/admin/sites/'+r.data.id,'DELETE',undefined,true)).status,200)
  })
  await check('comic source management stores and deletes a harmless local fixture',async()=>{
    const r=await request('/api/comic/admin/sources','POST',{name:'本地漫画模拟源',sourceKey:'comic-fixture',script:'/* offline fixture only: no external calls */',imageMode:'direct'},true)
    assert.equal(r.status,201);assert.ok(r.data.id)
    const list=await request('/api/comic/admin/sources','GET',undefined,true)
    assert.ok(JSON.stringify(list.data).includes('本地漫画模拟源'))
    assert.equal((await request('/api/comic/admin/sources/'+r.data.id,'DELETE',undefined,true)).status,200)
  })
  await check('novel source import and list/delete process fixture JSON',async()=>{
    const r=await request('/api/read/admin/sources','POST',{sources:[{bookSourceName:'本地小说模拟源',bookSourceUrl:'https://fixture.invalid/books',bookSourceType:0}]},true)
    assert.equal(r.status,201);assert.equal(r.data.added,1)
    const list=await request('/api/read/admin/sources','GET',undefined,true)
    assert.ok(JSON.stringify(list.data).includes('本地小说模拟源'))
    const row=db.prepare("SELECT id FROM book_sources WHERE name='本地小说模拟源'").get()
    assert.equal((await request('/api/read/admin/sources/'+row.id,'DELETE',undefined,true)).status,200)
  })
  await check('book proxy marks a synthetic origin HTTP 500 without copying remote diagnostics',async()=>{
    const sourceUrl='https://fixture.invalid/book-errors'
    const imported=await request('/api/read/admin/sources','POST',{bookSourceName:'Local error fixture',bookSourceUrl:sourceUrl,bookSourceType:0},true)
    assert.equal(imported.status,201)
    const sourceId=imported.data.mapping[0].sourceId
    const signed=await request('/api/read/sign','POST',{base:sourceUrl,referer:sourceUrl,sourceId})
    assert.equal(signed.status,200)
    const previous=globalThis.fetch
    let mocked=0
    try{
      globalThis.fetch=async input=>{
        if(String(input)===sourceUrl){
          mocked++
          return new Response('synthetic upstream failure',{status:500,headers:{'Content-Type':'text/plain','X-Moe-Response-Origin':'forged'}})
        }
        throw Error('network disabled in fixture')
      }
      const result=await request('/proxy/fetch?k='+encodeURIComponent(signed.data.key)+'&u='+encodeURIComponent(sourceUrl))
      assert.equal(result.status,500)
      assert.equal(result.responseOrigin,'upstream')
      assert.equal(result.cacheControl,'no-store')
      assert.equal(mocked,1)
      // A broken synthetic response stream causes a local Worker exception,
      // not an upstream HTTP status; the ordinary error handler must label it.
      globalThis.fetch=async input=>{
        if(String(input)===sourceUrl){
          mocked++
          return new Response(new ReadableStream({start(controller){controller.error(Error('synthetic stream error'))}}),{
            status:200,headers:{'Content-Type':'text/html'}
          })
        }
        throw Error('network disabled in fixture')
      }
      const log=console.error
      try{
        console.error=()=>{}
        const gateway=await request('/proxy/fetch?k='+encodeURIComponent(signed.data.key)+'&u='+encodeURIComponent(sourceUrl))
        assert.equal(gateway.status,500)
        assert.equal(gateway.responseOrigin,'gateway')
        assert.equal(gateway.cacheControl,'no-store')
        assert.equal(mocked,2)
      }finally{console.error=log}
    }finally{
      globalThis.fetch=previous
      await request('/api/read/admin/sources/'+sourceId,'DELETE',undefined,true)
    }
  })
  await check('book import reports invalid and duplicate rows, honors disabled state and retains original rules',async()=>{
    const rules={bookSourceName:'本地校验源',bookSourceUrl:'https://fixture.invalid/validation',enabled:false,ruleSearch:{},ruleToc:{},ruleContent:{}}
    const r=await request('/api/read/admin/sources','POST',[rules,{...rules,bookSourceName:'覆盖尝试'},null,{...rules,bookSourceUrl:'https://fixture.invalid/malformed',ruleToc:[{}]}, {bookSourceName:'缺少地址'}],true)
    assert.equal(r.status,201);assert.equal(r.data.added,1);assert.equal(r.data.skipped,4)
    assert.equal(r.data.issues.length,4);assert.ok(r.data.issues.some(x=>x.reason.includes('重复')))
    assert.equal(r.data.mapping.length,5)
    assert.equal(r.data.mapping[0].status,'added')
    assert.ok(Number.isSafeInteger(r.data.mapping[0].sourceId)&&r.data.mapping[0].sourceId>0)
    assert.equal(r.data.mapping[1].status,'existing')
    assert.equal(r.data.mapping[1].sourceId,r.data.mapping[0].sourceId)
    assert.equal(r.data.mapping[2].sourceId,null)
    assert.equal(r.data.mapping[2].status,'skipped')
    assert.ok(r.data.warnings.length)
    const saved=db.prepare('SELECT name,enabled,rule_json FROM book_sources WHERE source_url=?').get(rules.bookSourceUrl)
    assert.equal(saved.name,rules.bookSourceName);assert.equal(saved.enabled,0);assert.deepEqual(JSON.parse(saved.rule_json),rules)
    assert.equal((await request('/api/read/admin/sources','POST',null,true)).data.skipped,1)
    const wrapped={...rules,bookSourceName:'旧版静态包装',bookSourceUrl:'https://fixture.invalid/wrapped',ruleSearch:JSON.stringify({bookList:'.card',name:'.title@text',bookUrl:'a@href'})}
    const legacy=await request('/api/read/admin/sources','POST',wrapped,true)
    assert.equal(legacy.data.added,1)
    const persisted=db.prepare('SELECT rule_json FROM book_sources WHERE source_url=?').get(wrapped.bookSourceUrl)
    assert.deepEqual(JSON.parse(persisted.rule_json).ruleSearch,JSON.parse(wrapped.ruleSearch))
    db.prepare('DELETE FROM book_sources WHERE source_url=?').run(wrapped.bookSourceUrl)
    db.prepare('DELETE FROM book_sources WHERE source_url=?').run(rules.bookSourceUrl)
  })
  // Optional user-supplied subscription file: static import only, no rule
  // execution and no real source requests. Never print any record or URL.
  if(process.env.MOE_BOOK_IMPORT_FIXTURE){
    await check('user subscription structure imports into isolated SQLite',async()=>{
      const raw=JSON.parse(require('node:fs').readFileSync(process.env.MOE_BOOK_IMPORT_FIXTURE,'utf8').replace(/^\uFEFF/,''))
      assert.ok(Array.isArray(raw))
      const r=await request('/api/read/admin/sources','POST',raw,true)
      assert.equal(r.status,201);assert.equal(r.data.added+r.data.skipped,raw.length)
      assert.equal(r.data.mapping.length,raw.length);assert.equal(r.data.mapping.filter(x=>x.status==='added'&&x.sourceId>0).length,r.data.added)
      assert.equal(db.prepare('SELECT count(*) AS count FROM book_sources').get().count,r.data.added)
      const count=items=>Object.fromEntries([...new Set((items||[]).map(x=>x.reason))].map(reason=>[reason,(items||[]).filter(x=>x.reason===reason).length]))
      console.log('Subscription static summary',JSON.stringify({total:raw.length,added:r.data.added,skipped:r.data.skipped,issues:count(r.data.issues),warnings:count(r.data.warnings)}))
      if(process.env.MOE_BOOK_MAPPING_OUT){
        const rows=r.data.mapping.map(x=>[x.row,x.sourceId??'',x.status,x.at].join(','))
        require('node:fs').writeFileSync(process.env.MOE_BOOK_MAPPING_OUT,['row,source_id,import_status,imported_at_ms',...rows].join('\n')+'\n')
      }
      db.exec('DELETE FROM book_sources')
    })
  }
  await check('owner progress is private and shared across authenticated devices, with separate media and chapter positions',async()=>{
    const path='/api/media-progress/book'
    const book={sourceId:17,srcIndex:2,bookUrl:'https://fixture.invalid/book',title:'Fixture book',chapter:'Chapter 1',chapterUrl:'https://fixture.invalid/chapter'}
    const recent={slot:'recent',key:JSON.stringify(['17',book.bookUrl]),value:book}
    const position={slot:'position',key:JSON.stringify(['17',book.chapterUrl]),value:.42}
    const write={op:'write',generation:0,rows:[recent,position]}
    const denied=await request(path)
    assert.equal(denied.status,401);assert.match(denied.cacheControl,/no-store/)
    assert.equal((await request(path,'POST',write)).status,401)
    assert.equal((await request(path,'POST',write,true)).status,200)
    const original=cookie
    // Independently signed session from the ordinary login endpoint.
    await new Promise(resolve=>setTimeout(resolve,1100))
    const second=await request('/api/auth/login','POST',{password})
    assert.equal(second.status,200);cookie=second.cookie.split(';')[0];assert.notEqual(cookie,original)
    try{
      const snapshot=await request(path,'GET',undefined,true)
      assert.equal(snapshot.status,200);assert.match(snapshot.cacheControl,/private, no-store/)
      assert.equal(snapshot.data.rows.find(r=>r.slot==='recent').value.title,book.title)
      assert.equal(snapshot.data.rows.find(r=>r.slot==='position').value,.42)
      const comic={sourceKey:'fixture',comicId:'page-book',title:'Fixture comic',ep:'Episode 1',epKey:JSON.stringify(['fixture','page-book',1])}
      const cpath='/api/media-progress/comic'
      assert.equal((await request(cpath,'POST',{op:'write',generation:0,rows:[
        {slot:'recent',key:JSON.stringify(['fixture','page-book']),value:comic},{slot:'position',key:comic.epKey,value:4.5}]},true)).status,200)
      assert.equal((await request(cpath,'GET',undefined,true)).data.rows.find(r=>r.slot==='position').value,4.5)
      const vpath='/api/media-progress/video'
      const video={site_name:'fixture',video_id:'video-01',title:'Fixture video',episode:'',position_sec:30,duration_sec:100}
      const videoRow={slot:'recent',key:JSON.stringify(['fixture','video-01','']),value:video}
      assert.equal((await request(vpath,'POST',{op:'write',generation:0,rows:[videoRow]},true)).status,200)
      assert.equal((await request(vpath,'GET',undefined,true)).data.rows[0].value.position_sec,30)
      assert.equal((await request(path,'POST',write,true,{'Origin':'https://other.invalid'})).status,403)
      const invalid={...position,value:3}
      assert.equal((await request(path,'POST',{...write,rows:[invalid]},true)).status,400)
      assert.equal((await request(path,'POST',{op:'clear',generation:0},true)).status,200)
      assert.equal((await request(path,'POST',write,true)).status,409)
      assert.deepEqual((await request(path,'GET',undefined,true)).data,{generation:1,rows:[]})
      assert.equal((await request(path,'POST',{...write,generation:1},true)).status,200)
    }finally{cookie=original}
    assert.equal((await request(path,'GET',undefined,true)).data.rows.length,2)
    assert.equal((await request(path)).status,401)
  })
  await check('video playback progress persists, updates, reads and clears fixture state',async()=>{
    const key=randomBytes(16).toString('hex')
    const headers={'X-Video-Progress-Key':key}
    const payload={siteName:'fixture',videoId:'local-video',episode:'1',position:25,duration:100,title:'Local fixture'}
    assert.equal((await request('/api/video/progress','POST',payload,false,headers)).status,200)
    let r=await request('/api/video/progress','GET',undefined,false,headers);assert.equal(r.data.items[0].position_sec,25)
    assert.equal((await request('/api/video/progress','POST',{...payload,position:45},false,headers)).status,200)
    r=await request('/api/video/progress','GET',undefined,false,headers);assert.equal(r.data.items[0].position_sec,45)
    assert.equal((await request('/api/video/progress','DELETE',undefined,false,headers)).status,200)
    r=await request('/api/video/progress','GET',undefined,false,headers);assert.deepEqual(r.data.items,[])
  })
  await check('monitor creates an isolated test node and accepts its normal sample',async()=>{
    const r=await request('/api/monitor/admin/nodes','POST',{name:'本地监控模拟节点'},true)
    assert.equal(r.status,201);assert.ok(r.data.token)
    const node=db.prepare("SELECT id FROM monitor_nodes WHERE name='本地监控模拟节点'").get()
    const report=await request('/api/monitor/report','POST',{cpu:12,mem_used:30,mem_total:100,disk_used:20,disk_total:100,interval_sec:60},false,{Authorization:'Bearer '+r.data.token})
    assert.equal(report.status,200)
    const list=await request('/api/monitor/nodes');assert.ok(JSON.stringify(list.data).includes('本地监控模拟节点'))
    const records=await request('/api/monitor/records?id='+node.id+'&hours=1');assert.ok(records.data.records.length>0)
    // Inject a local SQLite error during deletion to verify the D1 batch is all-or-nothing.
    db.exec("CREATE TRIGGER fixture_monitor_delete_error BEFORE DELETE ON monitor_nodes BEGIN SELECT RAISE(ABORT,'fixture write failure'); END")
    const originalError=console.error
    try {
      console.error=()=>{} // expected failure in the local test fixture only
      const failed=await request('/api/monitor/admin/nodes/'+node.id,'DELETE',undefined,true)
      assert.equal(failed.status,500)
      assert.ok(db.prepare('SELECT COUNT(*) AS n FROM monitor_records WHERE node_id=?').get(node.id).n>0)
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM monitor_nodes WHERE id=?').get(node.id).n,1)
    } finally {
      console.error=originalError
      db.exec('DROP TRIGGER fixture_monitor_delete_error')
    }
    assert.equal((await request('/api/monitor/admin/nodes/'+node.id,'DELETE',undefined,true)).status,200)
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM monitor_records WHERE node_id=?').get(node.id).n,0)
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM monitor_nodes WHERE id=?').get(node.id).n,0)
  })

  await check('image upload, album insertion, browsing and deletion use a simulated R2 bucket',async()=>{
    assert.equal((await request('/api/img/config','PUT',{backend:'r2'},true)).status,200)
    const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aU9sAAAAASUVORK5CYII=','base64')
    const form=new FormData();form.append('file',new Blob([png],{type:'image/png'}),'fixture.png')
    const upload=await request('/api/img/upload','POST',form,true)
    assert.equal(upload.status,201);assert.equal(objects.size,1)
    const id=upload.data.id
    const list=await request('/api/img/list','GET',undefined,true)
    assert.ok(JSON.stringify(list.data).includes('fixture.png'))
    assert.equal((await request('/api/extra/admin/albums','POST',{name:'本地测试相册',imageId:id},true)).status,201)
    let album=await request('/api/extra/albums');assert.ok(album.data.images.some(i=>i.name==='本地测试相册'))
    const imageResponse=await app.fetch(new Request(origin+upload.data.url),env,{waitUntil(){},passThroughOnException(){}})
    assert.equal(imageResponse.status,200);assert.deepEqual(Buffer.from(await imageResponse.arrayBuffer()),png)
    assert.equal((await request('/api/img/'+id,'DELETE',undefined,true)).status,200);assert.equal(objects.size,0)
    album=await request('/api/extra/albums');assert.ok(!album.data.images.some(i=>i.name==='本地测试相册'))
  })
  await check('bulk album membership is idempotent, and album-backed cover source updates with fallback',async()=>{
    const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aU9sAAAAASUVORK5CYII=','base64')
    const uploads=[]
    for(let i=0;i<3;i++){const form=new FormData();form.append('file',new Blob([png],{type:'image/png'}),`batch-fixture-${i}.png`);const r=await request('/api/img/upload','POST',form,true);assert.equal(r.status,201);uploads.push(r.data)}
    const [a,b,c]=uploads, name='批量合成相册'
    assert.equal((await request('/api/extra/admin/albums','POST',{name,imageIds:[a.id]},false)).status,401)
    assert.equal((await request('/api/extra/admin/albums','POST',{name,imageIds:[a.id,-1]},true)).status,400)
    assert.equal((await request('/api/extra/admin/albums','POST',{name,imageIds:[a.id],imageId:b.id},true)).status,400)
    assert.equal((await request('/api/extra/admin/albums','POST',{name,imageId:a.id},true)).status,201)
    const batch=await request('/api/extra/admin/albums','POST',{name,imageIds:[a.id,b.id,b.id,999999]},true)
    assert.equal(batch.status,201);assert.deepEqual(batch.data,{ok:true,added:1,existing:1,missing:1})
    const repeat=await request('/api/extra/admin/albums','POST',{name,imageIds:[a.id,b.id]},true)
    assert.equal(repeat.status,200);assert.deepEqual(repeat.data,{ok:true,added:0,existing:2,missing:0})
    const folders=await request('/api/extra/admin/albums','GET',undefined,true)
    assert.equal(folders.data.folders.find(f=>f.name===name).n,2)
    assert.equal((await request('/api/blog/admin/config','PUT',{values:{cover_album:'x'.repeat(25)}},true)).status,400)
    assert.equal((await request('/api/blog/admin/config/cover_album','PUT',{value:'x\ny'},true)).status,400)
    assert.equal((await request('/api/blog/admin/config','PUT',{values:{cover_urls:JSON.stringify(['/manual-cover.png']),cover_album:''}},true)).status,200)
    assert.deepEqual((await request('/api/cover-list')).data.urls,['/manual-cover.png'])
    assert.equal((await request('/api/blog/admin/config','PUT',{values:{cover_album:name}},true)).status,200)
    assert.equal((await request('/api/site-config')).data.cover_album,name)
    assert.deepEqual(new Set((await request('/api/cover-list')).data.urls),new Set([a.url,b.url]))
    const random=await app.fetch(new Request(origin+'/api/random-cover'),env,{waitUntil(){},passThroughOnException(){}})
    assert.equal(random.status,302);assert.ok([a.url,b.url].includes(new URL(random.headers.get('location'),origin).pathname));assert.equal(random.headers.get('cache-control'),'no-store')
    assert.equal((await request('/api/extra/admin/albums','POST',{name,imageIds:[c.id]},true)).status,201)
    assert.deepEqual(new Set((await request('/api/cover-list')).data.urls),new Set([a.url,b.url,c.url]))
    assert.equal((await request('/api/img/'+b.id,'DELETE',undefined,true)).status,200)
    assert.deepEqual(new Set((await request('/api/cover-list')).data.urls),new Set([a.url,c.url]))
    assert.equal((await request('/api/extra/admin/albums?name='+encodeURIComponent(name),'DELETE',undefined,true)).status,200)
    assert.deepEqual((await request('/api/cover-list')).data.urls,['/manual-cover.png'])
    assert.equal(objects.size,2)
    for(const item of [a,c])assert.equal((await request('/api/img/'+item.id,'DELETE',undefined,true)).status,200)
    assert.equal(objects.size,0)
  })
  await check('OpenList settings can be saved and read through an isolated test database',async()=>{
    const settings=await request('/api/drive/admin/config','PUT',{url:'https://fixture.invalid',token:randomBytes(16).toString('hex')},true)
    assert.equal(settings.status,200)
    const read=await request('/api/drive/admin/config','GET',undefined,true)
    assert.equal(read.status,200);assert.equal(read.data.url,'https://fixture.invalid')
  })
  await check('DNSHE settings require admin, are disabled by default, and credentials never appear',async()=>{
    const root='/api/dnshe/admin'
    assert.equal((await request(root+'/settings')).status,401)
    let r=await request(root+'/settings','GET',undefined,true);assert.equal(r.status,200);assert.deepEqual(r.data,{enabled:false,configured:false,domains:[],lastRun:null})
    assert.equal((await request(root+'/settings','POST',{enabled:true,domains:['test.example.invalid']},true)).status,400)
    assert.equal((await request(root+'/settings','POST',{enabled:false,domains:['https://bad.invalid']},true)).status,400)
    assert.equal((await request(root+'/settings','POST',{enabled:false,domains:['Test.Example.invalid']},true,{Origin:'https://other.invalid'})).status,403)
    assert.equal((await request(root+'/settings','POST',{enabled:false,domains:['Test.Example.invalid']},true)).status,200)
    r=await request(root+'/settings','GET',undefined,true);assert.deepEqual(r.data.domains,['test.example.invalid']);assert.equal(r.cacheControl,'no-store')
    assert.equal((await request(root+'/check','POST',{},true)).status,400)
    env.DNSHE_API_KEY='dummy-key';env.DNSHE_API_SECRET='dummy-secret'
    r=await request(root+'/settings','GET',undefined,true);assert.equal(r.data.configured,true);assert.ok(!JSON.stringify(r.data).includes('dummy-'))
    const jobs=[];app.scheduled({cron:'0 1 1 * *',scheduledTime:Date.now()},env,{waitUntil(p){jobs.push(p)}});await Promise.all(jobs)
    assert.equal(db.prepare('SELECT count(*) AS n FROM dnshe_runs').get().n,0)
    assert.equal((await request(root+'/settings','POST',{enabled:true,domains:['test.example.invalid']},true)).status,200)
    const savedFetch=globalThis.fetch, calls=[]
    globalThis.fetch=async()=>Response.json({success:false,error_code:'auth_invalid_credentials',message:'dummy-secret'},{status:401})
    try {const failed=await request(root+'/check','POST',{},true);assert.equal(failed.status,502);assert.match(failed.data.error,/HTTP 401/);assert.ok(!failed.data.error.includes('dummy-secret'))}finally{globalThis.fetch=savedFetch}
    const expire=new Date(Date.now()+90*86400000).toISOString().slice(0,10)
    const newExpire=new Date(Date.now()+455*86400000).toISOString().slice(0,10)
    globalThis.fetch=async(url,init)=>{
      assert.equal(new URL(url).origin,'https://api005.dnshe.com')
      calls.push(init.method)
      return init.method==='GET'?Response.json({success:true,subdomains:[{id:1,full_domain:'test.example.invalid',status:'active',expires_at:expire,never_expires:0}],pagination:{has_more:false}}):Response.json({success:true,subdomain_id:1,new_expires_at:newExpire,charged_amount:0})
    }
    try{
      await request(root+'/check','POST',{},true);assert.deepEqual(calls,['GET'])
      for(let i=0;i<2;i++){const jobs=[];app.scheduled({cron:'0 1 1 * *',scheduledTime:Date.now()},env,{waitUntil(p){jobs.push(p)}});await Promise.all(jobs)}
      assert.deepEqual(calls,['GET','GET','POST'])
      r=await request(root+'/settings','GET',undefined,true);assert.equal(r.data.lastRun.results[0].state,'renewed')
      assert.equal(db.prepare('SELECT count(*) AS n FROM dnshe_runs').get().n,1)
    }finally{globalThis.fetch=savedFetch}
    delete env.DNSHE_API_KEY;delete env.DNSHE_API_SECRET
  })
  await check('administrator logout succeeds normally',async()=>{const r=await request('/api/auth/logout','POST',undefined,true);assert.equal(r.status,200)})
  await check('logged-out session cannot read or update owner media history',async()=>{assert.equal((await request('/api/media-progress/book','GET',undefined,true)).status,401);assert.equal((await request('/api/media-progress/book','POST',{op:'clear',generation:1},true)).status,401)})
  assert.equal(forbiddenFetches,0)
  console.log('SUMMARY',results.length,'passed; external network calls',forbiddenFetches)
})().catch(e=>{console.error('ISOLATED FIXTURE FAILED:',e.message);process.exitCode=1}).finally(()=>{db.close();rmSync(runtimeDir,{recursive:true,force:true})})
