// Disposable real Workerd, all outbound requests simulated; no production data.
import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
const opts={bundle:true,write:false,format:'esm',platform:'browser',conditions:['workerd','worker','browser'],target:'es2022'}
const bundle=await build({...opts,entryPoints:['src/index.ts']})
const fixtureBundle=await build({...opts,stdin:{contents:`
import { resolveConfig } from './src/modules/drive/openlist'
import { activeBackend } from './src/modules/img/backends'
export default {async fetch(request, env) {
  const mode=new URL(request.url).searchParams.get('mode')
  if(mode==='webdav-remove'){
    const b=activeBackend(env,{backend:'webdav',webdavUrl:'https://dav.fixture.invalid',webdavUser:'fixture-u',webdavPass:'fixture-p',publicBase:'https://public.fixture.invalid',tgToken:'',tgChat:''})
    try{await b.remove('fixture.png');return Response.json({ok:true})}catch{return Response.json({ok:false})}
  }
  const CACHE={async get(){if(mode==='get'||mode==='both')throw Error('fixture KV read failure');return null},async put(){if(mode==='put'||mode==='both')throw Error('fixture KV write failure')}}
  const result=await resolveConfig({...env,CACHE},env.DB)
  return Response.json({ok:!!result.cfg,tokenPresent:!!result.cfg?.token})
}}`,resolveDir:process.cwd(),loader:'ts'}})
const run=(outboundService,bindings={},script=bundle.outputFiles[0].text)=>new Miniflare({...convertV4MiniflareOptions({
  modules:true,script,compatibilityDate:'2026-12-01',d1Databases:{DB:'fixture-credential-db'},kvNamespaces:{CACHE:'fixture-credential-kv'},
  bindings:{ADMIN_PASSWORD:'fixture-admin-only',SESSION_SECRET:'fixture-session-secret',STREAM_SECRET:'fixture-stream-secret',...bindings},
  serviceBindings:{ASSETS:async()=>new Response('',{status:404})},outboundService,
}),telemetry:{enabled:false}})
const req=(mf,path,init)=>mf.dispatchFetch('http://fixture.invalid'+path,init)
const redirect=(status,url)=>new Response('',{status,headers:{Location:url}})
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNYxcAAAAICAKtef57WAAAAAElFTkSuQmCC','base64')
async function setConfig(mf,entries){
  const db=await mf.getD1Database('DB')
  for(const [k,v] of Object.entries(entries))await db.prepare('INSERT INTO site_config(key,value,updated_at) VALUES(?,?,0) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind(k,v).run()
}
const loginConfig={openlist_url:'https://drive.fixture.invalid',openlist_user:'fixture-user',openlist_pass:'fixture-pass'}
async function initDrive(mf,entries=loginConfig){await req(mf,'/api/drive/status');await setConfig(mf,entries)}
async function admin(mf){
  const r=await req(mf,'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:'fixture-admin-only'})})
  assert.equal(r.status,200);return r.headers.get('Set-Cookie').split(';')[0]
}
function upload(mf,cookie){
  const boundary='fixture-multipart-boundary'
  const body=Buffer.concat([Buffer.from('--'+boundary+'\r\nContent-Disposition: form-data; name="file"; filename="fixture.png"\r\nContent-Type: image/png\r\n\r\n'),png,Buffer.from('\r\n--'+boundary+'--\r\n')])
  return req(mf,'/api/img/upload',{method:'POST',headers:{Cookie:cookie,'Content-Type':'multipart/form-data; boundary='+boundary},body})
}

test('OpenList 登录 POST 301/302/303/307/308 同源及跨源均不跟随',async t=>{
  const calls=[];let status=301,target='https://other.fixture.invalid/landing'
  const mf=run(async request=>{
    const u=new URL(request.url);calls.push([u.origin,u.pathname,request.method])
    if(u.origin==='https://drive.fixture.invalid'&&u.pathname==='/api/auth/login'){
      assert.deepEqual(await request.json(),{username:'fixture-user',password:'fixture-pass'})
      return redirect(status,target)
    }
    return Response.json({code:200,data:{token:'fixture-never-accepted'}})
  })
  t.after(()=>mf.dispose());await initDrive(mf)
  for(const s of [301,302,303,307,308])for(const next of ['https://other.fixture.invalid/landing','https://drive.fixture.invalid/landing']){
    status=s;target=next;const before=calls.length
    const res=await req(mf,'/api/drive/status');assert.equal(res.status,200);assert.equal((await res.json()).configured,false)
    assert.deepEqual(calls.slice(before),[['https://drive.fixture.invalid','/api/auth/login','POST']])
  }
})

test('OpenList 真实正常登录/公开目录/下载：三维缓存、同配置命中、旧键不读取',async t=>{
  const logins=[],lists=[],active=new Map(),urlA='https://drive.fixture.invalid',urlB='https://second.fixture.invalid'
  const mf=run(async request=>{
    const u=new URL(request.url);assert.ok([urlA,urlB].includes(u.origin));assert.equal(request.method,'POST')
    const body=await request.json()
    if(u.pathname==='/api/auth/login'){
      logins.push({origin:u.origin,...body});const token='fixture-session-'+logins.length;active.set(u.origin,token)
      return Response.json({code:200,data:{token}})
    }
    assert.equal(request.headers.get('authorization'),active.get(u.origin))
    if(u.pathname==='/api/fs/list'){lists.push(body);return Response.json({code:200,data:{content:[{name:'合法中文 文件.txt',size:5,is_dir:false}],total:1}})}
    assert.equal(u.pathname,'/api/fs/get');assert.equal(body.path,'/合法中文 文件.txt')
    return Response.json({code:200,data:{raw_url:'https://files.fixture.invalid/download?sign=fixture'}})
  })
  t.after(()=>mf.dispose());await initDrive(mf)
  const kv=await mf.getKVNamespace('CACHE');await kv.put('openlist-token','fixture-old-global-token',{expirationTtl:600})
  const list=async()=>{const r=await req(mf,'/api/drive/list?path=%2F&page=2');assert.equal(r.status,200,await r.clone().text());assert.equal((await r.json()).files[0].name,'合法中文 文件.txt')}
  await list();await list();assert.equal(logins.length,1)
  await setConfig(mf,{openlist_url:urlA+'/'});await list();assert.equal(logins.length,1)
  await setConfig(mf,{openlist_url:urlB});await list();assert.equal(logins.length,2)
  await setConfig(mf,{openlist_user:'fixture-user-two'});await list();assert.equal(logins.length,3)
  await setConfig(mf,{openlist_pass:'fixture-pass-two'});await list();await list();assert.equal(logins.length,4)
  assert.deepEqual(logins,[{origin:urlA,username:'fixture-user',password:'fixture-pass'},{origin:urlB,username:'fixture-user',password:'fixture-pass'},{origin:urlB,username:'fixture-user-two',password:'fixture-pass'},{origin:urlB,username:'fixture-user-two',password:'fixture-pass-two'}])
  assert.ok(lists.every(x=>x.path==='/'&&x.page===2&&x.per_page===200))
  const keys=(await kv.list({prefix:'openlist-token-v2:'})).keys;assert.equal(keys.length,4)
  for(const entry of keys){assert.match(entry.name,/^openlist-token-v2:[0-9a-f]{64}$/);assert.ok(entry.expiration-Date.now()/1000>570&&entry.expiration-Date.now()/1000<=600)}
  const r=await req(mf,'/api/drive/link?path='+encodeURIComponent('/合法中文 文件.txt'),{redirect:'manual'})
  assert.equal(r.status,302);assert.equal(r.headers.get('location'),'https://files.fixture.invalid/download?sign=fixture')
})

test('OpenList 带 token 的目录/文件 API 同源跨源307/308不跟随',async t=>{
  const calls=[];let status=307,target='https://other.fixture.invalid/landing'
  const mf=run(async request=>{
    const u=new URL(request.url);calls.push([u.origin,u.pathname,request.method])
    if(u.origin==='https://drive.fixture.invalid'&&['/api/fs/list','/api/fs/get'].includes(u.pathname)){
      assert.equal(request.headers.get('authorization'),'fixture-direct-token');await request.json();return redirect(status,target)
    }
    return Response.json({code:200,data:{content:[],raw_url:'https://files.fixture.invalid/fixture'}})
  })
  t.after(()=>mf.dispose());await initDrive(mf,{openlist_url:'https://drive.fixture.invalid',openlist_token:'fixture-direct-token'})
  for(const s of [307,308])for(const dest of ['https://other.fixture.invalid/landing','https://drive.fixture.invalid/landing'])for(const [path,upstream] of [['/api/drive/list?path=%2F','/api/fs/list'],['/api/drive/link?path=%2Ffixture.txt','/api/fs/get']]){
    status=s;target=dest;const before=calls.length
    assert.equal((await req(mf,path,{redirect:'manual'})).status,502)
    assert.deepEqual(calls.slice(before),[['https://drive.fixture.invalid',upstream,'POST']])
  }
})

test('OpenList KV get/put 故障不影响本次真实 Workerd 合成登录',async t=>{
  let logins=0
  const mf=run(async request=>{
    assert.equal(request.url,'https://drive.fixture.invalid/api/auth/login');assert.equal(request.method,'POST')
    assert.deepEqual(await request.json(),{username:'fixture-user',password:'fixture-pass'})
    logins++;return Response.json({code:200,data:{token:'fixture-only-token'}})
  },{},fixtureBundle.outputFiles[0].text)
  t.after(()=>mf.dispose())
  const db=await mf.getD1Database('DB');await db.prepare('CREATE TABLE site_config(key TEXT PRIMARY KEY,value TEXT,updated_at INTEGER)').run()
  await setConfig(mf,loginConfig)
  for(const mode of ['get','put','both'])assert.deepEqual(await (await req(mf,'/?mode='+mode)).json(),{ok:true,tokenPresent:true})
  assert.equal(logins,3)
})

test('WebDAV PUT/DELETE 正常执行且重定向不继续方法/正文',async t=>{
  let failUpload=true,failDelete=false
  const calls=[]
  const mf=run(async request=>{
    const u=new URL(request.url);calls.push([u.origin,request.method])
    if(u.origin!=='https://dav.fixture.invalid')return new Response(null,{status:204})
    assert.ok(request.headers.get('authorization')?.startsWith('Basic '))
    if(request.method==='PUT'){
      assert.deepEqual(new Uint8Array(await request.arrayBuffer()),new Uint8Array(png))
      return failUpload?redirect(307,'https://other.fixture.invalid/landing'):new Response(null,{status:201})
    }
    assert.equal(request.method,'DELETE')
    return failDelete?redirect(308,'https://other.fixture.invalid/delete'):new Response(null,{status:204})
  },{IMG_BACKEND:'webdav',IMG_WEBDAV_URL:'https://dav.fixture.invalid',IMG_WEBDAV_USER:'fixture-user',IMG_WEBDAV_PASS:'fixture-pass',IMG_PUBLIC_BASE:'https://public.fixture.invalid'})
  t.after(()=>mf.dispose());const cookie=await admin(mf)
  assert.equal((await upload(mf,cookie)).status,502);assert.deepEqual(calls,[['https://dav.fixture.invalid','PUT']])
  failUpload=false
  for(const redirected of [false,true]){
    failDelete=redirected
    const r=await upload(mf,cookie);assert.equal(r.status,201,await r.clone().text())
    const data=await r.json();assert.ok(data.url.startsWith('https://public.fixture.invalid/'))
    const before=calls.length
    // Preserve existing index-cleanup behavior even if backend deletion fails.
    assert.equal((await req(mf,'/api/img/'+data.id,{method:'DELETE',headers:{Cookie:cookie}})).status,200)
    assert.deepEqual(calls.slice(before),[['https://dav.fixture.invalid','DELETE']])
  }
})
test('WebDAV backend remove 本身同源3xx明确失败而非成功',async t=>{
  const calls=[]
  const mf=run(async request=>{calls.push(request.method);return calls.length===1?redirect(307,'https://dav.fixture.invalid/next'):new Response(null,{status:204})},{},fixtureBundle.outputFiles[0].text)
  t.after(()=>mf.dispose());assert.deepEqual(await (await req(mf,'/?mode=webdav-remove')).json(),{ok:false})
  assert.deepEqual(calls,['DELETE'])
})

test('Telegram 上传/getFile/文件GET不跟随跳转，正常上传和图片下载保持',async t=>{
  let sendFail=true,fileFail=false
  const calls=[]
  const mf=run(async request=>{
    const u=new URL(request.url);calls.push({origin:u.origin,method:request.method})
    if(u.origin!=='https://api.telegram.org')return Response.json({ok:true,result:{document:{file_id:'fixture-unexpected'},file_path:'documents/fixture.png'}})
    if(u.pathname.endsWith('/sendDocument')){
      assert.equal(request.method,'POST')
      const form=await request.formData();assert.equal(form.get('chat_id'),'fixture-chat')
      assert.deepEqual(new Uint8Array(await form.get('document').arrayBuffer()),new Uint8Array(png))
      return sendFail?redirect(307,'https://other.fixture.invalid/upload'):Response.json({ok:true,result:{document:{file_id:'fixture-valid-id'}}})
    }
    if(u.pathname.endsWith('/getFile')){
      assert.equal(request.method,'GET')
      if(u.searchParams.get('file_id')==='fixture-getfile-redirect')return redirect(302,'https://other.fixture.invalid/get')
      return Response.json({ok:true,result:{file_path:'documents/fixture.png'}})
    }
    assert.ok(u.pathname.endsWith('/documents/fixture.png'));assert.equal(request.method,'GET')
    return fileFail?redirect(308,'https://other.fixture.invalid/bytes'):new Response(png,{headers:{'Content-Type':'application/octet-stream'}})
  },{IMG_BACKEND:'telegram',IMG_TG_TOKEN:'fixture-private-token',IMG_TG_CHAT:'fixture-chat'})
  t.after(()=>mf.dispose());const cookie=await admin(mf)
  assert.equal((await upload(mf,cookie)).status,502);assert.equal(calls.length,1)
  sendFail=false
  const r=await upload(mf,cookie);assert.equal(r.status,201,await r.clone().text());assert.equal((await r.json()).url,'/api/img/tg/fixture-valid-id')
  const beforeGet=calls.length
  assert.equal((await req(mf,'/api/img/tg/fixture-getfile-redirect')).status,502);assert.equal(calls.length-beforeGet,1)
  fileFail=true;const beforeBytes=calls.length
  assert.equal((await req(mf,'/api/img/tg/fixture-bytes-redirect')).status,502);assert.equal(calls.length-beforeBytes,2)
  fileFail=false
  const valid=await req(mf,'/api/img/tg/fixture-valid-id')
  assert.equal(valid.status,200);assert.equal(valid.headers.get('Content-Type'),'image/png')
  assert.deepEqual(new Uint8Array(await valid.arrayBuffer()),new Uint8Array(png))
  assert.ok(calls.every(c=>c.origin==='https://api.telegram.org'))
})
