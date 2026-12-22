import assert from 'node:assert/strict'
import test from 'node:test'
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {build} from 'esbuild'
import {Miniflare,convertV4MiniflareOptions} from 'miniflare'
const bundle=await build({entryPoints:['tests/fixtures/reader-session/worker.ts'],bundle:true,write:false,format:'esm',platform:'browser',conditions:['workerd','worker','browser'],target:'es2022'})
const schema=await readFile(new URL('./schema.sql',import.meta.url),'utf8')
const password='synthetic-owner-session-only'
const path='/api/reader-private'
const cookie=r=>r.headers.get('Set-Cookie')?.split(';')[0]
test('单站 owner 候选：真实管理员门、独立 D1 会话、公开阅读、退出、过期与管理员 epoch',async t=>{
  let now=10000,external=0
  const mf=new Miniflare({...convertV4MiniflareOptions({modules:true,script:bundle.outputFiles[0].text,compatibilityDate:'2026-12-01',host:'127.0.0.1',port:0,
    d1Databases:{DB:'disposable-reader-session'},kvNamespaces:{CACHE:'disposable-reader-session-cache'},
    bindings:{ADMIN_PASSWORD:password,SESSION_SECRET:'fixture-reader-session-secret',STREAM_SECRET:'fixture-stream-secret'},
    serviceBindings:{ASSETS:async()=>new Response('',{status:404}),FIXTURE_CLOCK:async r=>{assert.equal(r.url,'https://fixture-clock.invalid/now');return new Response(String(now))}},
    outboundService:async()=>{external++;assert.fail('no external requests')}
  }),telemetry:{enabled:false}})
  t.after(async()=>{try{assert.equal(external,0)}finally{await mf.dispose()}})
  const root=(await mf.ready).origin,db=await mf.getD1Database('DB')
  await db.batch(schema.replace(/^--.*$/gm,'').split(';').map(s=>s.trim()).filter(Boolean).map(s=>db.prepare(s)))
  await db.prepare('INSERT INTO personal_reader_owner(slot,owner_id,enabled) VALUES(1,?,1)').bind('synthetic-owner-principal').run()
  const req=(endpoint,body,session='')=>mf.dispatchFetch(root+endpoint,body===undefined?{headers:{Cookie:session}}:{method:'POST',headers:{Origin:root,'Content-Type':'application/json',Cookie:session},body:JSON.stringify(body)})
  assert.equal((await req('/api/read/sources')).status,200)
  assert.equal((await req(path+'/read')).status,403)
  assert.equal((await req(path+'/open',{})).status,403)
  const login=await req('/api/auth/login',{password});assert.equal(login.status,200)
  const admin=cookie(login)
  const open=async(adminCookie=admin)=>{const r=await req(path+'/open',{},adminCookie);assert.equal(r.status,200,await r.clone().text());assert.match(r.headers.get('Set-Cookie'),/HttpOnly/);assert.match(r.headers.get('Set-Cookie'),/SameSite=Strict/);assert.match(r.headers.get('Set-Cookie'),/Path=\/api\/reader-private/);assert.deepEqual(await r.json(),{ok:true});return cookie(r)}
  const a=await open(), b=await open()
  assert.notEqual(a,b)
  assert.equal((await req(path+'/read',undefined,admin)).status,403)
  const ra=await req(path+'/read',undefined,admin+'; '+a)
  assert.equal(ra.status,200);assert.match((await ra.json()).chapter,/原创合成/);assert.match(ra.headers.get('Cache-Control'),/private, no-store/)
  const rows=(await db.prepare('SELECT * FROM personal_reader_session').all()).results
  assert.equal(rows.length,2);assert.equal(rows[0].owner_id,rows[1].owner_id);assert.notEqual(rows[0].session_id,rows[1].session_id)
  const hash=createHash('sha256').update(a.split('=')[1]).digest('hex')
  assert.ok(rows.some(row=>row.token_hash===hash));assert.ok(!JSON.stringify(rows).includes(a.split('=')[1]))
  assert.equal((await req(path+'/exit',{},admin+'; '+a)).status,200)
  assert.equal((await req(path+'/read',undefined,admin+'; '+a)).status,403)
  assert.equal((await req(path+'/read',undefined,admin+'; '+b)).status,200)
  now+=1800
  assert.equal((await req(path+'/read',undefined,admin+'; '+b)).status,403)
  const c=await open()
  assert.equal((await req('/api/auth/logout',{},admin)).status,200)
  const again=await req('/api/auth/login',{password});assert.equal(again.status,200)
  const newAdmin=cookie(again)
  assert.equal((await req(path+'/read',undefined,newAdmin+'; '+c)).status,403)
  const d=await open(newAdmin)
  assert.equal((await req(path+'/read',undefined,newAdmin+'; '+d)).status,200)
  assert.equal((await req('/api/read/sources')).status,200)
  const admissions=await Promise.all(Array.from({length:8},()=>req(path+'/open',{},newAdmin)))
  assert.equal(admissions.filter(r=>r.status===200).length,7)
  assert.equal(admissions.filter(r=>r.status===403).length,1)
  const plan=await db.prepare('EXPLAIN QUERY PLAN SELECT token_hash FROM personal_reader_session WHERE token_hash=?').bind(hash).all()
  assert.ok(plan.results.some(r=>/INDEX.*token_hash/.test(r.detail)))
  assert.equal((await req('/api/auth/password',{current:password,next:'another-synthetic-owner-password'},newAdmin)).status,200)
  const fresh=await req('/api/auth/login',{password:'another-synthetic-owner-password'});assert.equal(fresh.status,200)
  assert.equal((await req(path+'/read',undefined,cookie(fresh)+'; '+d)).status,403)
})
