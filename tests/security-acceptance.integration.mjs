// Opt-in: node --test tests/security-acceptance.integration.mjs
// Actual bundled Worker / D1 / KV / R2 run in a disposable Miniflare instance.
// Every outbound network request is intercepted. No production host, credential or resource ID is used.
import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'

const bookOrigin = i => 'https://book' + i + '.example.org'
const comicOrigin = i => 'https://comic' + i + '.example.org'
const coverOrigin = 'https://covers.example.org'
const cdnOrigin = 'https://cdn.example.org'
const authOrigin = bookOrigin(3)
const png = new Uint8Array([137,80,78,71,13,10,26,10,0,0,0,0])
const html = '<html><title>Fixture</title><main>'+'本地正文测试。'.repeat(40)+'</main></html>'
const policies = {
  'book:2': [{origin:bookOrigin(2),pathPrefix:'/api',methods:['GET'],credentials:false,headers:['x-reader-client']}],
  'book:3': [
    {origin:authOrigin,pathPrefix:'/api/books',methods:['GET','POST'],credentials:true,headers:['authorization','x-reader-client'],queryFields:['id','page'],bodyFields:['keyword','page']},
    {origin:coverOrigin,pathPrefix:'/images',methods:['GET'],credentials:false},
  ],
  'book:4': [{origin:bookOrigin(4),pathPrefix:'/api',methods:['GET'],credentials:true,headers:['user-agent']}],
  'book:5': [{origin:bookOrigin(5),path:'/search',methods:['POST'],credentials:false}],
  'comic:2': [{origin:comicOrigin(2),path:'/search',methods:['POST'],credentials:false,headers:['x-reader-client']}],
}

test('隔离实际 Worker：14 源目录、源签名、匿名与认证路径、漫画 ID、旧图床、公开网盘、登录兼容', async t => {
  const bundle = await build({entryPoints:['src/index.ts'],bundle:true,write:false,format:'esm',platform:'browser',conditions:['workerd','worker','browser'],target:'es2022'})
  const outbound = []
  const external = async req => {
    const url = new URL(req.url), headers = req.headers
    outbound.push({origin:url.origin,path:url.pathname,method:req.method,hasAuth:headers.has('authorization'),hasCookie:headers.has('cookie')})
    // Never pass through to public networking: every allowed response is synthetic.
    if (url.origin===authOrigin) {
      assert.equal(headers.get('Authorization'),'Bearer fixture-token')
      assert.equal(headers.get('x-reader-client'),'fixture-reader')
      if (req.method==='POST') assert.deepEqual(await req.json(),{keyword:'fixture',page:1})
      return Response.json({result:'authenticated content'})
    }
    if (url.origin===coverOrigin) {
      assert.equal(headers.has('Authorization'),false)
      assert.equal(headers.has('Cookie'),false)
      assert.equal(headers.has('x-reader-client'),false)
      return new Response(png,{headers:{'Content-Type':'image/png'}})
    }
    if (url.origin===bookOrigin(1) && url.pathname==='/redirect') return new Response(null,{status:302,headers:{Location:cdnOrigin+'/chapter'}})
    if (url.origin===cdnOrigin) {
      assert.equal(headers.has('Referer'),false)
      return new Response(html,{headers:{'Content-Type':'text/html; charset=utf-8'}})
    }
    if (url.origin===bookOrigin(4)) assert.equal(headers.get('User-Agent'),'fixture-ua')
    if (url.origin===bookOrigin(2) || url.origin===comicOrigin(2)) assert.equal(headers.get('x-reader-client'),'fixture-reader')
    if (url.origin===bookOrigin(5)) assert.match(await req.text(),/keyword=fixture/)
    if (/^https:\/\/(?:book|comic)[1-7]\.example\.org$/.test(url.origin)) {
      if (url.pathname.endsWith('.png')) return new Response(png,{headers:{'Content-Type':'image/png'}})
      return new Response(html,{headers:{'Content-Type':'text/html; charset=utf-8'}})
    }
    if (url.origin==='https://drive.example.org' && url.pathname==='/api/fs/list') {
      assert.equal(headers.get('authorization'),'fixture-openlist-token')
      const body=await req.json()
      assert.equal(body.path,'/public')
      return Response.json({code:200,data:{content:[{name:'fixture.txt',size:3,is_dir:false}],total:1}})
    }
    throw Error('Unexpected outbound request blocked by fixture: '+url.origin+url.pathname)
  }
  const mf = new Miniflare({...convertV4MiniflareOptions({
    modules:true,script:bundle.outputFiles[0].text,compatibilityDate:'2026-12-01',
    d1Databases:{DB:'fixture-isolated-db'},kvNamespaces:{CACHE:'fixture-isolated-kv'},
    r2Buckets:{IMG_BUCKET:'fixture-isolated-r2'},
    bindings:{SESSION_SECRET:'fixture-session-key',STREAM_SECRET:'fixture-stream-key',ADMIN_PASSWORD:'fixture-admin-password',
      SOURCE_PROXY_ORIGINS:JSON.stringify({'book:1':[cdnOrigin],'book:3':[coverOrigin]}),
      SOURCE_PROXY_POLICIES:JSON.stringify(policies)},
    serviceBindings:{ASSETS:async()=>new Response('fixture asset',{status:404})},
    outboundService:external,
  }),telemetry:{enabled:false}})
  t.after(()=>mf.dispose())
  const req=(path,init)=>mf.dispatchFetch('http://fixture.invalid'+path,init)
  const post=(path,body,header={})=>req(path,{method:'POST',headers:{'Content-Type':'application/json',...header},body:JSON.stringify(body)})
  assert.equal((await req('/api/auth/me')).status,200)
  const db=await mf.getD1Database('DB'),bucket=await mf.getR2Bucket('IMG_BUCKET')
  assert.equal((await db.prepare("SELECT value FROM site_config WHERE key='_schema_version'").first()).value,'4')
  for(let i=1;i<=7;i++){
    const o=bookOrigin(i)
    const rule=JSON.stringify({bookSourceName:'book '+i,bookSourceUrl:o,searchUrl:o+'/search',ruleContent:{content:'main'},cover: i===3?coverOrigin+'/images/a.png':o+'/cover.png'})
    await db.prepare('INSERT INTO book_sources (id,name,source_url,rule_json,enabled,created_at,token,headers) VALUES (?,?,?,?,1,0,?,?)')
      .bind(i,'book '+i,o,rule,i===3?'fixture-token':null,i===3?JSON.stringify({'x-reader-client':'fixture-reader'}):i===4?JSON.stringify({'User-Agent':'fixture-ua'}):null).run()
    const c=comicOrigin(i)
    const script='class Fixture extends ComicSource { key="runtime-'+i+'"; name="Fixture"; comic={loadInfo:()=>({title:"Fixture",cover:"'+c+'/cover.png"})} }'
    await db.prepare('INSERT INTO comic_sources (id,name,source_key,script,enabled,created_at) VALUES (?,?,?,?,1,0)').bind(i,'comic '+i,'stored-'+i,script).run()
  }
  const bookRows=await (await req('/api/read/sources')).json()
  const comicRows=await (await req('/api/comic/sources')).json()
  assert.equal(bookRows.sources.length,7); assert.equal(comicRows.sources.length,7)
  assert.equal(JSON.stringify(bookRows).includes('fixture-token'),false)
  const sign=(kind,body)=>post('/api/'+kind+'/sign',body)
  async function proxy(kind,body,url,init){
    const r=await sign(kind,body)
    assert.equal(r.status,200,await r.clone().text())
    const {key}=await r.json()
    return req('/proxy/fetch?'+new URLSearchParams({k:key,u:url}),init)
  }
  const invalidBefore=outbound.length
  const invalidKey=await req('/proxy/fetch?k=legacy-invalid&u='+encodeURIComponent(bookOrigin(1)+'/chapter'),{method:'POST',body:'fixture'})
  assert.equal(invalidKey.status,403)
  assert.equal(invalidKey.headers.get('X-Moe-Key-Invalid'),'1')
  assert.equal(outbound.length,invalidBefore)
  // Ordinary anonymous GET and explicitly allowed CDN redirect.
  for(const path of ['/search','/toc','/chapter','/redirect']){
    const out=await proxy('read',{sourceId:1,base:bookOrigin(1),referer:bookOrigin(1)},bookOrigin(1)+path)
    assert.equal(out.status,200,await out.clone().text()); assert.match(await out.text(),/本地正文测试/)
  }
  const custom=await proxy('read',{sourceId:2,base:bookOrigin(2)},bookOrigin(2)+'/api/books',{headers:{'x-proxy-x-reader-client':'fixture-reader'}})
  assert.equal(custom.status,200)
  const auth=await proxy('read',{sourceId:3,base:authOrigin},authOrigin+'/api/books?id=2',{method:'POST',headers:{'x-proxy-content-type':'application/json'},body:JSON.stringify({keyword:'fixture',page:1})})
  assert.equal(auth.status,403,await auth.clone().text())
  assert.equal(outbound.some(x=>x.origin===authOrigin),false)
  // 即使后台 token 已过期，公开封面不触发刷新、不读取登录凭据。
  await db.prepare('UPDATE book_sources SET refresh_token=?, token_expires_at=0 WHERE id=3').bind('fixture-expired-refresh').run()
  const avatar=await proxy('read',{sourceId:3,base:coverOrigin},coverOrigin+'/images/a.png')
  assert.equal(avatar.status,200,await avatar.clone().text())
  assert.equal(avatar.headers.get('Content-Type'),'image/png')
  const before=outbound.length
  const reject=await proxy('read',{sourceId:3,base:coverOrigin},coverOrigin+'/images/a.png',{headers:{'x-proxy-authorization':'Bearer arbitrary'}})
  assert.equal(reject.status,403)
  assert.equal(reject.headers.get('X-Moe-Key-Invalid'),null)
  const rejectPath=await proxy('read',{sourceId:3,base:authOrigin},authOrigin+'/admin')
  assert.equal(rejectPath.status,403)
  assert.equal(outbound.length,before)
  const ua=await proxy('read',{sourceId:4,base:bookOrigin(4)},bookOrigin(4)+'/api/info')
  assert.equal(ua.status,403)
  const form=await proxy('read',{sourceId:5,base:bookOrigin(5)},bookOrigin(5)+'/search',{method:'POST',headers:{'x-proxy-content-type':'application/x-www-form-urlencoded'},body:'keyword=fixture'})
  assert.equal(form.status,200)
  // Manga runtime key may differ from persisted key. Worker and non-worker image fallback use the same authorized row.
  const c=await proxy('comic',{sourceId:1,base:comicOrigin(1)},comicOrigin(1)+'/cover.png')
  assert.equal(c.status,200)
  assert.equal((await sign('comic',{sourceKey:'runtime-1',base:comicOrigin(1)})).status,403)
  const legacy=await proxy('comic',{sourceKey:'stored-1',base:comicOrigin(1)},comicOrigin(1)+'/cover.png')
  assert.equal(legacy.status,200)
  assert.equal((await sign('comic',{sourceId:1,base:comicOrigin(2)})).status,403)
  const cpost=await proxy('comic',{sourceKey:'stored-2',base:comicOrigin(2)},comicOrigin(2)+'/search',{method:'POST',headers:{'x-proxy-x-reader-client':'fixture-reader'}})
  assert.equal(cpost.status,200)
  await db.prepare('UPDATE comic_sources SET enabled=0 WHERE id=1').run()
  assert.equal((await sign('comic',{sourceId:1,base:comicOrigin(1)})).status,403)
  // R2 historical row remains accessible; missing bytes return 404. Registration is deferred.
  const imageKey='202601/aabb.png'
  await bucket.put(imageKey,png,{httpMetadata:{contentType:'image/png'}})
  await db.prepare('INSERT INTO images (name,backend,remote_key,url,size,mime,created_at) VALUES (?,?,?,?,?,?,0)')
    .bind('fixture','r2',imageKey,'/api/img/r2/'+imageKey,png.byteLength,'image/png').run()
  const image=await req('/api/img/r2/'+imageKey)
  assert.equal(image.status,200); assert.equal(image.headers.get('Content-Type'),'image/png')
  assert.equal((await req('/api/img/r2/unknown.png')).status,404)
  // Existing stored OpenList credentials/public root operate exclusively in fixture.
  for(const [key,value] of Object.entries({openlist_url:'https://drive.example.org',openlist_token:'fixture-openlist-token',openlist_public_root:'/public'})){
    await db.prepare('INSERT OR REPLACE INTO site_config(key,value,updated_at) VALUES(?,?,0)').bind(key,value).run()
  }
  const drive=await req('/api/drive/list?path=%2F')
  assert.equal(drive.status,200,await drive.clone().text())
  assert.equal((await drive.json()).files[0].name,'fixture.txt')
  const driveBefore=outbound.length
  assert.equal((await req('/api/drive/list?path=%2F%252e%252e%2Fprivate')).status,400)
  assert.equal(outbound.length,driveBefore)
  // Explicit configured admin remains usable; malformed objects do not become 500.
  assert.equal((await post('/api/auth/login',null)).status,400)
  const login=await post('/api/auth/login',{password:'fixture-admin-password'})
  assert.equal(login.status,200,await login.clone().text())
  assert.match(login.headers.get('Set-Cookie'),/HttpOnly/i)
  assert.equal((await db.prepare("SELECT value FROM site_config WHERE key='_schema_version'").first()).value,'4')
})
