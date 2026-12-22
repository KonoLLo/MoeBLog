// Opt in: node --test tests/auth-hardening.integration.mjs
// Disposable local Workerd/D1, no production resource identifiers or network access.
import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'

const bundle=await build({entryPoints:['src/index.ts'],bundle:true,write:false,format:'esm',platform:'browser',conditions:['workerd','worker','browser'],target:'es2022'})
const run=bindings=>new Miniflare({...convertV4MiniflareOptions({
  modules:true,script:bundle.outputFiles[0].text,compatibilityDate:'2026-12-01',
  d1Databases:{DB:'isolated-auth-db'},kvNamespaces:{CACHE:'isolated-auth-cache'},
  bindings:{SESSION_SECRET:'change-me',STREAM_SECRET:'fixture-only-stream',...bindings},
  serviceBindings:{ASSETS:async()=>new Response('',{status:404})},
  outboundService:async()=>{assert.fail('auth fixture must never make external requests')},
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
