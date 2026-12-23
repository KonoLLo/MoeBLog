import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {PIN,validateManifest,deployPinned,apiRequest} from './isolated-deploy.mjs'

// Source is known public and hash-pinned. Test itself must have no network.
const artifactPath=process.env.MOE_LAB_REVIEWED_ARTIFACT
assert.ok(artifactPath,'Provide local exact public reviewed artifact; test never downloads it')
const artifact=await readFile(artifactPath)
const token='fixture_token_DO_NOT_OUTPUT_0000'
const old='11111111-1111-4111-8111-111111111111',oldDeploy='22222222-2222-4222-8222-222222222222'
const news='33333333-3333-4333-8333-333333333333',newDeploy='44444444-4444-4444-8444-444444444444'
const manifest={accountId:'a'.repeat(32),workerId:'b'.repeat(32),previousVersionId:old,previousDeploymentId:oldDeploy,compatibilityDate:'2026-12-01',compatibilityFlags:[],browserBinding:true,originBindings:['BOOK_PRIVATE_READER_ORIGIN'],versionOptions:{usage_model:null,placement:null,limits:null}}
const bindings=()=>[{name:'DB',type:'d1',database_id:PIN.database},{name:'LOGIN_BROWSER',type:'browser'},...['LAB_ENABLED','ACCOUNT_LAB_ENABLED','BOOK_PRIVATE_ENABLED','BOOK_PRIVATE_READER_ENABLED'].map(name=>({name,type:'plain_text',text:'no'})),{name:'BOOK_PRIVATE_READER_ORIGIN',type:'plain_text',text:'https://'+PIN.host}]
const worker=()=>({id:manifest.workerId,name:PIN.worker,subdomain:{enabled:false,previews_enabled:false},references:{domains:[{hostname:PIN.host,id:'fixture-domain'}],queues:[],workers:[]},observability:{enabled:false},logpush:false,tail_consumers:[],created_on:'fixture',updated_on:'fixture'})
const version=(id,script=Buffer.from('export default {fetch(){return new Response("fixture")}}'),bind=bindings())=>({id,main_module:'index.js',modules:[{name:'index.js',content_type:'application/javascript+module',content_base64:script.toString('base64')}],bindings:bind,compatibility_date:manifest.compatibilityDate,compatibility_flags:[]})
const deployment=(id,version_id)=>({deployments:[{id,strategy:'percentage',versions:[{version_id,percentage:100}]}]})
function fixture(mode=''){
 let uploaded,active=old,activeDeploy=oldDeploy,workerCalls=0,oldCalls=0,deployCalls=0
 const calls=[],posts=[],stages=[]
 const prefix='/client/v4/accounts/'+manifest.accountId+'/workers',workerPath=prefix+'/workers/'+manifest.workerId,dp=prefix+'/scripts/'+PIN.worker+'/deployments'
 const envelope=result=>Response.json({success:true,errors:[],messages:[],result})
 const fake=async(raw,init)=>{
  const url=new URL(raw),path=url.pathname+url.search
  assert.equal(url.origin,'https://api.cloudflare.com');assert.equal(init.redirect,'error');assert.equal(init.headers.Authorization,'Bearer '+token)
  calls.push([init.method,path]);const body=init.body?JSON.parse(init.body):undefined
  if(init.method==='POST')posts.push([path,body])
  if(mode==='malformed-envelope')return Response.json({success:false,errors:[{message:token}],messages:[],result:null})
  if(mode==='unsafe-error')return new Response(token,{status:403})
  if(mode==='non-json')return new Response(token,{status:200})
  if(path===workerPath&&init.method==='GET'){
   workerCalls++;const value=worker()
   if(mode==='wrong-worker')value.id='c'.repeat(32)
   if(mode==='wrong-name')value.name='moeblog'
   if(mode==='wrong-domain')value.references.domains[0].hostname='blog.hidekk.cn'
   if(mode==='preview-on')value.subdomain.previews_enabled=true
   if(mode==='logging-on')value.observability.enabled=true
   if(mode==='worker-drift'&&workerCalls===2)value.references.domains[0].id='changed'
   if(mode==='post-upload-drift'&&workerCalls>=3)value.references.domains[0].id='changed'
   return envelope(value)
  }
  if(path===dp&&init.method==='GET'){
   deployCalls++;return envelope(deployment(activeDeploy,mode==='deployment-drift'&&deployCalls===2?news:active))
  }
  if(path===workerPath+'/versions/'+old+'?include=modules'&&init.method==='GET'){
   oldCalls++;const v=version(old)
   if(mode==='wrong-db')v.bindings[0].database_id='55555555-5555-4555-8555-555555555555'
   if(mode==='flags-on')v.bindings.find(x=>x.name==='BOOK_PRIVATE_ENABLED').text='yes'
   if(mode==='secret-binding')v.bindings.push({name:'PRIVATE_FIXTURE_SECRET',type:'secret_text',text:token})
   if(mode==='missing-disabled-flag')v.bindings.pop(),v.bindings.pop()
   if(mode==='unknown-binding')v.bindings.push({name:'OTHER',type:'kv_namespace',namespace_id:'fixture'})
   if(mode==='unknown-setting')v.assets={config:{run_worker_first:true}}
   if(mode==='compatibility-drift')v.compatibility_flags=['unknown_flag']
   if(mode==='version-drift'&&oldCalls===2)v.modules[0].content_base64=Buffer.from('changed').toString('base64')
   return envelope(v)
  }
  if(path===workerPath+'/versions?deploy=false'&&init.method==='POST'){
   assert.equal(body.deploy,false);assert.equal(body.main_module,'index.js');assert.equal(body.modules.length,1)
   assert.deepEqual(body.bindings,bindings());assert.ok(!JSON.stringify(body).includes(token));assert.ok(!JSON.stringify(body).includes('provider'))
   assert.deepEqual(Buffer.from(body.modules[0].content_base64,'base64'),artifact);uploaded=body
   return envelope({id:news})
  }
  if(path===workerPath+'/versions/'+news+'?include=modules'&&init.method==='GET'){
   assert.ok(uploaded)
   const v=version(news,mode==='uploaded-hash'?Buffer.from('wrong'):artifact,structuredClone(uploaded.bindings))
   if(mode==='uploaded-db')v.bindings[0].database_id='55555555-5555-4555-8555-555555555555'
   if(mode==='uploaded-flags')v.bindings.find(x=>x.name==='ACCOUNT_LAB_ENABLED').text='yes'
   return envelope(v)
  }
  if(path===dp&&init.method==='POST'){
   assert.deepEqual(body,{strategy:'percentage',versions:[{version_id:news,percentage:100}],force:false})
   active=news;activeDeploy=newDeploy;return envelope({id:newDeploy})
  }
  assert.fail('unexpected fake HTTP endpoint')
 }
 const request=apiRequest(token,manifest,fake)
 return {calls,posts,stages,run:(m=manifest,bytes=artifact)=>deployPinned({manifest:m,artifact:bytes,request,stage:x=>stages.push(x)}),request}
}
test('offline exact reviewed bytes, inactive upload then one promotion; no config or credentials in emitted stages',async()=>{
 const f=fixture(),result=await f.run()
 assert.deepEqual(result,{versionId:news,deploymentId:newDeploy})
 assert.equal(f.posts.length,2);assert.deepEqual(f.stages,['preflight','upload-inactive','promote-once','verified'])
 assert.doesNotMatch(JSON.stringify(f.stages),/fixture_token|PRIVATE_FIXTURE_SECRET/)
})
for(const [mode,code] of [
 ['wrong-worker','worker-identity'],['wrong-name','worker-identity'],['wrong-domain','worker-domain'],['preview-on','worker-subdomain'],['logging-on','worker-logging'],
 ['wrong-db','binding-mismatch'],['flags-on','binding-mismatch'],['missing-disabled-flag','binding-mismatch'],['secret-binding','unexpected-binding'],['unknown-binding','unexpected-binding'],
 ['unknown-setting','version-unsupported'],['compatibility-drift','version-compatibility'],['worker-drift','worker-drift'],['deployment-drift','deployment-drift'],['version-drift','version-drift'],
 ['unsafe-error','http-status'],['malformed-envelope','http-envelope'],['non-json','http-json']
])test('preflight aborts without upload/promotion: '+mode,async()=>{
 const f=fixture(mode)
 await assert.rejects(f.run(),e=>e.message===code&&!e.message.includes(token))
 assert.equal(f.posts.length,0);assert.doesNotMatch(JSON.stringify(f.stages),/fixture_token|PRIVATE_FIXTURE_SECRET/)
})
for(const [mode,code] of [['uploaded-hash','uploaded-hash'],['uploaded-db','binding-mismatch'],['uploaded-flags','binding-mismatch'],['post-upload-drift','worker-drift']])test('inactive upload verification prevents promotion: '+mode,async()=>{
 const f=fixture(mode)
 await assert.rejects(f.run(),e=>e.message===code)
 assert.equal(f.posts.length,1);assert.ok(f.posts[0][0].endsWith('/versions?deploy=false'));assert.ok(!f.stages.includes('promote-once'))
})
test('reject missing/invalid owner-reviewed manifest and tampered raw bytes before HTTP',async()=>{
 const f=fixture(),bad=Buffer.from(artifact);bad[0]^=1
 await assert.rejects(f.run(manifest,bad),{message:'artifact-hash'});await assert.rejects(f.run({...manifest,workerId:'unknown'}),{message:'manifest'})
 assert.throws(()=>validateManifest(null),{message:'manifest'});assert.equal(f.calls.length,0)
})
test('reject arbitrary API path, method, and different account/worker before sending token',async()=>{
 const f=fixture()
 for(const [method,path] of [['GET','/accounts/'+manifest.accountId+'/d1/database'],['GET','/accounts/'+manifest.accountId+'/workers/workers/moeblog'],['POST','/accounts/'+manifest.accountId+'/workers/workers/'+manifest.workerId],['DELETE','/accounts/'+manifest.accountId+'/workers/workers/'+manifest.workerId],['GET','https://elsewhere.example.com/']])await assert.rejects(f.request(method,path),{message:'request-scope'})
 assert.equal(f.calls.length,0)
})

test('transport independently rejects unknown upload bindings and forced deployment without HTTP',async()=>{
 const f=fixture(),prefix='/accounts/'+manifest.accountId+'/workers'
 const body={main_module:'index.js',modules:[{name:'index.js',content_type:'application/javascript+module',content_base64:artifact.toString('base64')}],bindings:bindings(),compatibility_date:manifest.compatibilityDate,compatibility_flags:[],deploy:false}
 body.bindings[0].database_id='55555555-5555-4555-8555-555555555555'
 await assert.rejects(f.request('POST',prefix+'/workers/'+manifest.workerId+'/versions?deploy=false',body),{message:'upload-scope'})
 await assert.rejects(f.request('POST',prefix+'/scripts/'+PIN.worker+'/deployments',{strategy:'percentage',versions:[{percentage:100,version_id:news}],force:true}),{message:'promotion-scope'})
 assert.equal(f.calls.length,0)
})
