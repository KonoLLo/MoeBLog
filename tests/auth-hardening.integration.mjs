// Opt in: node --test tests/auth-hardening.integration.mjs
// Disposable local Workerd/D1, no production resource identifiers or network access.
import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'

const bundle=await build({entryPoints:['src/index.ts'],bundle:true,metafile:true,write:false,format:'esm',platform:'browser',conditions:['workerd','worker','browser'],target:'es2022'})
assert.ok(!Object.keys(bundle.metafile.inputs).some(path=>path.includes('fixtures/provider-account')||path.includes('src/modules/reader-private/')||path.endsWith('src/lib/readerAuthorizationStore.ts')||path.endsWith('src/lib/readerSessions.ts')||path.endsWith('src/lib/readerAccount.ts')||path.endsWith('src/lib/readerLoginSchema.ts')||path.endsWith('web/src/lib/readerLoginForm.ts')), 'provider fixture and candidate core must not enter production module graph')
const run=(bindings,outboundService=async()=>{assert.fail('auth fixture must never make external requests')})=>new Miniflare({...convertV4MiniflareOptions({
  modules:true,script:bundle.outputFiles[0].text,compatibilityDate:'2026-12-01',
  d1Databases:{DB:'isolated-auth-db'},kvNamespaces:{CACHE:'isolated-auth-cache'},
  bindings:{SESSION_SECRET:'change-me',STREAM_SECRET:'fixture-only-stream',...bindings},
  serviceBindings:{ASSETS:async()=>new Response('',{status:404})},
  outboundService,
}),telemetry:{enabled:false}})

function routes(mf) {
  const req=(path,init)=>mf.dispatchFetch('http://fixture.invalid'+path,init)
  const post=(path,body,cookie)=>req(path,{method:'POST',headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},body:JSON.stringify(body)})
  return {req,post}
}

test('未初始化的新部署：默认 admin 拒绝且不发会话',async t=>{
  const mf=run({})
  t.after(()=>mf.dispose())
  const {post}=routes(mf)
  const res=await post('/api/auth/login',{password:'admin'})
  assert.equal(res.status,401)
  assert.equal(res.headers.get('Set-Cookie'),null)
})

test('实际 Worker 登录、无效输入、4KiB 限制、改密后会话及旧密码失效',async t=>{
  const mf=run({ADMIN_PASSWORD:'fixture-explicit-password'})
  t.after(()=>mf.dispose())
  const {req,post}=routes(mf)
  for(const malformed of [null, [], 42, {password:42},{password:{a:1}}])
    assert.equal((await post('/api/auth/login',malformed)).status,400)
  assert.equal((await post('/api/auth/login',{password:'a'.repeat(5000)})).status,413)
  const login=await post('/api/auth/login',{password:'fixture-explicit-password'})
  assert.equal(login.status,200,await login.clone().text())
  const full=login.headers.get('Set-Cookie')
  assert.match(full,/HttpOnly/i)
  const cookie=full.split(';')[0]
  assert.deepEqual(await (await req('/api/auth/me',{headers:{Cookie:cookie}})).json(),{admin:true})
  const db=await mf.getD1Database('DB')
  const before=await db.prepare("SELECT value FROM site_config WHERE key='session_secret'").first()
  assert.ok(before.value)
  for(const malformed of [null,[],{current:42,next:'fixture-next-pass'},{current:'fixture-explicit-password',next:123}])
    assert.equal((await post('/api/auth/password',malformed,cookie)).status,400)
  assert.equal((await post('/api/auth/password',{current:'fixture-explicit-password',next:'x'.repeat(5000)},cookie)).status,413)
  assert.equal((await post('/api/auth/password',{current:'wrong-password',next:'fixture-next-pass'},cookie)).status,401)
  const changed=await post('/api/auth/password',{current:'fixture-explicit-password',next:'fixture-next-pass'},cookie)
  assert.equal(changed.status,200,await changed.clone().text())
  const newCookie=changed.headers.get('Set-Cookie').split(';')[0]
  assert.deepEqual(await (await req('/api/auth/me',{headers:{Cookie:cookie}})).json(),{admin:false})
  assert.deepEqual(await (await req('/api/auth/me',{headers:{Cookie:newCookie}})).json(),{admin:true})
  assert.equal((await post('/api/auth/login',{password:'fixture-explicit-password'})).status,401)
  assert.equal((await post('/api/auth/login',{password:'fixture-next-pass'})).status,200)
  const after=await db.prepare("SELECT value FROM site_config WHERE key='session_secret'").first()
  assert.equal(after.value,before.value)
})

test('真实 Worker：后台书源登录方式识别与不支持的登录在网络请求前拒绝',async t=>{
  let outbound=0
  const mf=run({ADMIN_PASSWORD:'fixture-explicit-password'},async()=>{outbound++;assert.fail('unsupported login must not make outbound requests')})
  t.after(()=>mf.dispose())
  const {req,post}=routes(mf)
  const signed=await post('/api/auth/login',{password:'fixture-explicit-password'})
  assert.equal(signed.status,200)
  const cookie=signed.headers.get('Set-Cookie').split(';')[0]
  const captcha='captcha_id captcha_answer /api/v1/auth/captcha /api/v1/auth/login'
  const fixtures=[
    {bookSourceName:'验证码',bookSourceUrl:'https://captcha.example.org',loginUrl:captcha},
    {bookSourceName:'不安全地址',bookSourceUrl:'http://insecure.example.org',loginUrl:captcha},
    {bookSourceName:'网页',bookSourceUrl:'https://web.example.org',loginUrl:'https://web.example.org/login'},
    {bookSourceName:'原生',bookSourceUrl:'fixture-native',loginUrl:'function login(){java.startBrowser("https://native.example.org")}',loginUi:'[{"name":"登录","type":"button","action":"login()"}]'},
    {bookSourceName:'误判校验',bookSourceUrl:'https://public.example.org',jsLib:captcha},
  ]
  const imported=await post('/api/read/admin/sources',{sources:fixtures},cookie)
  assert.equal(imported.status,201,await imported.clone().text())
  assert.equal((await req('/api/read/admin/sources')).status,401)
  const list=await req('/api/read/admin/sources',{headers:{Cookie:cookie}})
  assert.equal(list.status,200,await list.clone().text())
  assert.match(list.headers.get('Cache-Control'),/no-store/)
  const {sources}=await list.json()
  const rows=Object.fromEntries(sources.map(row=>[row.name,row]))
  assert.equal(rows['验证码'].has_account_login,1)
  assert.equal(rows['验证码'].login_mode,'captcha')
  assert.equal(rows['不安全地址'].login_mode,'https-required')
  assert.equal(rows['网页'].login_page,'https://web.example.org/login')
  assert.equal(rows['原生'].login_mode,'native')
  assert.equal(rows['误判校验'].login_mode,'none')
  for(const row of sources){
    assert.equal('_login_url' in row,false)
    assert.equal('_login_ui' in row,false)
    assert.equal('rule_json' in row,false)
  }
  for(const name of ['原生','不安全地址','误判校验','网页']){
    const row=rows[name]
    assert.equal((await post('/api/read/admin/sources/'+row.id+'/login/captcha',{},cookie)).status,400)
    assert.equal((await post('/api/read/admin/sources/'+row.id+'/login',{account:'a@b.example',password:'fixture',captcha_id:'c',captcha_answer:'d'},cookie)).status,400)
    const detail=await req('/api/read/admin/sources/'+row.id,{headers:{Cookie:cookie}})
    assert.equal(detail.status,200)
    assert.equal((await detail.json()).source.login_mode,row.login_mode)
  }
  const webId=rows['网页'].id
  const save=await req('/api/read/admin/sources/'+webId+'/config',{method:'PUT',headers:{'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify({headers:'{"Accept":"application/json"}',token:'synthetic-not-an-authorized-token'})})
  assert.equal(save.status,200)
  const {config}=await save.json()
  assert.equal(config.token_configured,1)
  assert.equal(config.refresh_token_configured,0)
  assert.equal(config.token_expires_at,null)
  const updated=(await (await req('/api/read/admin/sources/'+webId,{headers:{Cookie:cookie}})).json()).source
  assert.equal(updated.login_mode,'website')
  assert.equal(updated.has_account_login,0)
  assert.equal(updated.token_configured,1)
  assert.equal(updated.refresh_token_configured,0)
  assert.equal(updated.token_expires_at,null)
  assert.equal(outbound,0)
})

test('真实 Worker：复用现有后台验证码登录及摘要，凭据不会下发到公共书源列表',async t=>{
  const called=[]
  const mf=run({ADMIN_PASSWORD:'fixture-explicit-password'},async request=>{
    const url=new URL(request.url)
    assert.equal(url.origin,'https://captcha.example.org')
    called.push(url.pathname)
    assert.equal(request.method,'POST')
    if(url.pathname==='/api/v1/auth/captcha'){
      return Response.json({code:200,data:{captcha_id:'fixture-captcha',image:'iVBORw0KGgo='}})
    }
    assert.equal(url.pathname,'/api/v1/auth/login')
    assert.deepEqual(await request.json(),{email:'test@example.org',password:'fixture-password',captcha_id:'fixture-captcha',captcha_answer:'answer'})
    return Response.json({code:200,data:{access_token:'fixture-access-token-123456',refresh_token:'fixture-refresh-token-123456',expires_in:3600}})
  })
  t.after(()=>mf.dispose())
  const {req,post}=routes(mf)
  const login=await post('/api/auth/login',{password:'fixture-explicit-password'})
  const cookie=login.headers.get('Set-Cookie').split(';')[0]
  assert.equal((await post('/api/read/admin/sources',{sources:[{bookSourceName:'授权测试',bookSourceUrl:'https://captcha.example.org',loginUrl:'captcha_id captcha_answer /api/v1/auth/captcha /api/v1/auth/login'}]},cookie)).status,201)
  const {sources}=await (await req('/api/read/admin/sources',{headers:{Cookie:cookie}})).json()
  const id=sources[0].id
  const captcha=await post('/api/read/admin/sources/'+id+'/login/captcha',{},cookie)
  assert.equal(captcha.status,200,await captcha.clone().text())
  const image=await captcha.json()
  const res=await post('/api/read/admin/sources/'+id+'/login',{account:'test@example.org',password:'fixture-password',captcha_id:image.captcha_id,captcha_answer:'answer'},cookie)
  assert.equal(res.status,200,await res.clone().text())
  assert.deepEqual(called,['/api/v1/auth/captcha','/api/v1/auth/login'])
  const result=await res.json()
  assert.equal(result.config.token_configured,1)
  assert.equal(result.config.refresh_token_configured,1)
  const db=await mf.getD1Database('DB')
  const stored=await db.prepare('SELECT token,refresh_token,password FROM book_sources WHERE id=?').bind(id).first()
  assert.equal(stored.token,'fixture-access-token-123456')
  assert.equal(stored.refresh_token,'fixture-refresh-token-123456')
  assert.equal(stored.password,null)
  for(const path of ['/api/read/sources','/api/read/admin/sources','/api/read/admin/sources/'+id]){
    const visible=await req(path,{headers:{Cookie:cookie}})
    assert.equal(visible.status,200)
    const body=await visible.text()
    assert.ok(!body.includes('fixture-access-token-123456')&&!body.includes('fixture-refresh-token-123456')&&!body.includes('fixture-password'))
  }
})

// Isolated test-only personal account provider prototype; no production import.
import "./fixtures/provider-account/acceptance.mjs"

import "./fixtures/reader-session/acceptance.mjs"

test('后台书源配置摘要：管理员只读静态表单结构，无脚本/默认值/秘密、公共契约不变',async t=>{
  let outbound=0
  const mf=run({ADMIN_PASSWORD:'fixture-preview-admin-password'},async()=>{outbound++;assert.fail('preview must not use upstream')})
  t.after(async()=>{try{assert.equal(outbound,0)}finally{await mf.dispose()}})
  const {req,post}=routes(mf)
  const login=await post('/api/auth/login',{password:'fixture-preview-admin-password'})
  assert.equal(login.status,200)
  const Cookie=login.headers.get('Set-Cookie').split(';')[0]
  const hidden='synthetic-private-preview-marker'
  const ui=[{type:'label',name:hidden},{type:'text',name:'账号',key:hidden,value:hidden,hint:hidden},{type:'password',name:'密码',value:hidden},{type:'select',name:'线路',options:['主线路',hidden],value:hidden},{type:'toggle',name:'记住登录',value:'true',action:hidden},{type:'button',name:'登录',action:`function(){${hidden}}`}]
  const fixtures=[
    {bookSourceName:'静态数组',bookSourceUrl:'https://array.example.org',loginUi:ui},
    {bookSourceName:'静态字符串',bookSourceUrl:'https://string.example.org',loginUi:JSON.stringify(ui)},
    {bookSourceName:'动态',bookSourceUrl:'https://dynamic.example.org',loginUi:'function(){'+hidden+'}'},
    {bookSourceName:'过大',bookSourceUrl:'https://large.example.org',loginUi:[{type:'text',value:'界'.repeat(17000)}]},
    {bookSourceName:'无表单',bookSourceUrl:'https://no-form.example.org'},
  ]
  const imported=await post('/api/read/admin/sources',{sources:fixtures},Cookie)
  assert.equal(imported.status,201,await imported.clone().text())
  const db=await mf.getD1Database('DB')
  const publicBefore=await (await req('/api/read/sources')).json()
  const before=(await db.prepare('SELECT * FROM book_sources ORDER BY id').all()).results
  const expected={kind:'static',rows:[{type:'label',label:'说明 1'},{type:'text',label:'账号'},{type:'password',label:'密码'},{type:'select',label:'线路',options:['主线路','选项 2']},{type:'toggle',label:'记住登录'},{type:'button',label:'登录'}]}
  for(const row of before){
    const url='/api/read/admin/sources/'+row.id+'/config-summary'
    assert.equal((await req(url)).status,401)
    const res=await req(url,{headers:{Cookie}})
    assert.equal(res.status,200,await res.clone().text());assert.match(res.headers.get('Cache-Control'),/private, no-store/)
    const body=await res.text(),{source}=JSON.parse(body)
    assert.ok(!body.includes(hidden));assert.ok(!Object.keys(source).some(k=>['rule_json','_preview','_login_url','_login_ui','headers','cookie','token','account','password','refresh_token'].includes(k)))
    assert.equal(source.id,row.id);assert.equal(source.token_configured,0)
    assert.deepEqual(source.login_preview,row.name.startsWith('静态')?expected:{kind:row.name==='无表单'?'none':'unavailable'})
    const detail=await (await req('/api/read/admin/sources/'+row.id,{headers:{Cookie}})).json()
    assert.equal(detail.source.rule_json,row.rule_json,'existing detail contract unchanged')
    assert.equal(detail.source.login_mode,source.login_mode)
  }
  assert.equal((await req('/api/read/admin/sources/999999/config-summary',{headers:{Cookie}})).status,404)
  assert.deepEqual((await db.prepare('SELECT * FROM book_sources ORDER BY id').all()).results,before,'preview must not mutate source data')
  assert.deepEqual(await (await req('/api/read/sources')).json(),publicBefore,'public catalog unchanged')
  const list=await (await req('/api/read/admin/sources',{headers:{Cookie}})).json()
  assert.ok(list.sources.every(row=>!Object.hasOwn(row,'login_preview')),'no added list payload')
})

import "./fixtures/reader-private/acceptance.mjs"
