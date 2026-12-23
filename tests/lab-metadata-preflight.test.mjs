import test from 'node:test'
import assert from 'node:assert/strict'
import {PIN,inspectLabMetadata,inspectionReport} from '../experiments/private-reader/lab-metadata-preflight.mjs'
// All responses are local fake HTTP; no artifact or real service ever accessed.
const token='fixture_token_DO_NOT_OUTPUT_0000'
const old='11111111-1111-4111-8111-111111111111',oldDeploy='22222222-2222-4222-8222-222222222222'
const news='33333333-3333-4333-8333-333333333333',newDeploy='44444444-4444-4444-8444-444444444444'
const manifest={accountId:'a'.repeat(32),workerId:'b'.repeat(32),previousVersionId:old,previousDeploymentId:oldDeploy,compatibilityDate:'2026-12-01',compatibilityFlags:[],browserBinding:true,originBindings:['BOOK_PRIVATE_READER_ORIGIN'],versionOptions:{usage_model:null,placement:null,limits:null}}
const bindings=()=>[{name:'DB',type:'d1',database_id:PIN.database},{name:'LOGIN_BROWSER',type:'browser'},...['LAB_ENABLED','ACCOUNT_LAB_ENABLED','BOOK_PRIVATE_ENABLED','BOOK_PRIVATE_READER_ENABLED'].map(name=>({name,type:'plain_text',text:'no'})),{name:'BOOK_PRIVATE_READER_ORIGIN',type:'plain_text',text:'https://'+PIN.host}]
const worker=()=>({id:manifest.workerId,name:PIN.worker,subdomain:{enabled:false,previews_enabled:false},references:{domains:[{hostname:PIN.host,id:'fixture-domain'}],queues:[],workers:[]},observability:{enabled:false,head_sampling_rate:1,issues:{enabled:false},logs:{destinations:[],enabled:false,head_sampling_rate:1,invocation_logs:true,persist:true},redact_query_string:false,traces:{destinations:[],enabled:false,head_sampling_rate:1,persist:true,propagation_policy:'authenticated'}},logpush:false,tail_consumers:[],created_on:'fixture',updated_on:'fixture'})
const version=(id,script=Buffer.from('export default {fetch(){return new Response("fixture")}}'),bind=bindings())=>({id,main_module:'index.js',modules:[{name:'index.js',content_type:'application/javascript+module',content_base64:script.toString('base64')}],bindings:bind,compatibility_date:manifest.compatibilityDate,compatibility_flags:[]})
const deployment=(id,version_id)=>({deployments:[{id,strategy:'percentage',versions:[{version_id,percentage:100}]}]})
function inspectionFixture(mode=''){
 const calls=[],p='/client/v4/accounts/'+manifest.accountId+'/workers'
 let seenWorker=0,seenDeployment=0
 const fake=async(raw,init)=>{
  const url=new URL(raw),path=url.pathname+url.search
  assert.equal(url.origin,'https://api.cloudflare.com');assert.equal(init.method,'GET');assert.equal(init.headers.Authorization,'Bearer '+token);assert.equal(init.redirect,'error');assert.equal(init.body,undefined)
  calls.push(path)
  if(mode==='unsafe-http')return new Response(token,{status:403})
  if(mode==='unsafe-envelope')return Response.json({success:false,errors:[{message:token}],messages:[],result:null})
  if(mode==='oversize')return new Response('x'.repeat(1100001),{status:200})
  let result
  if(path===p+'/workers/'+PIN.worker){
   seenWorker++;result=worker()
   if(mode==='wrong-name')result.name='moeblog'
   if(mode==='wrong-domain')result.references.domains[0].hostname='blog.hidekk.cn'
   if(mode==='wrong-id')result.id=PIN.worker
   if(mode==='optional-observability-defaults')result.observability={issues:null,logs:{destinations:[],persist:true},traces:{destinations:[],propagation_policy:null}}
   if(mode==='missing-logpush')delete result.logpush
   if(mode==='enabled-logpush')result.logpush=true
   if(mode==='malformed-logpush')result.logpush='false'
   if(mode==='missing-tail')delete result.tail_consumers
   if(mode==='malformed-tail')result.tail_consumers=null
   if(mode==='nonempty-tail')result.tail_consumers=[{name:token}]
   if(mode==='missing-observability')delete result.observability
   if(mode==='enabled-observability')result.observability.enabled=true
   if(mode==='unknown-observability')result.observability.future=token
   if(mode==='enabled-issues')result.observability.issues.enabled=true
   if(mode==='malformed-issues')result.observability.issues=[]
   if(mode==='enabled-logs')result.observability.logs.enabled=true
   if(mode==='nonempty-log-dest')result.observability.logs.destinations=[token]
   if(mode==='malformed-log-dest')result.observability.logs.destinations={}
   if(mode==='malformed-nested-enabled')result.observability.logs.enabled='false'
   if(mode==='unknown-log-setting')result.observability.logs.future=token
   if(mode==='enabled-traces')result.observability.traces.enabled=true
   if(mode==='nonempty-trace-dest')result.observability.traces.destinations=[token]
   if(mode==='malformed-traces')result.observability.traces=null
   if(mode==='worker-drift'&&seenWorker===2)result.references.domains[0].id='changed'
  }else if(path===p+'/scripts/'+PIN.worker+'/deployments'){
   seenDeployment++;result=deployment(oldDeploy,mode==='active-drift'&&seenDeployment===2?news:old)
   if(mode==='multi-active')result.deployments[0].versions.push({version_id:news,percentage:0})
  }else if(path===p+'/workers/'+manifest.workerId+'/versions/'+old){
   result=version(old);delete result.modules
   if(mode==='wrong-db')result.bindings[0].database_id='55555555-5555-4555-8555-555555555555'
   if(mode==='flag-on')result.bindings.find(x=>x.name==='LAB_ENABLED').text='yes'
   if(mode==='secret')result.bindings.push({name:'PRIVATE_FIXTURE_SECRET',type:'secret_text',text:token})
   if(mode==='unexpected-modules')result.modules=[{text:token}]
   if(mode==='unknown-settings')result.extra={private:token}
  }else assert.fail('unexpected inspection endpoint')
  return Response.json({success:true,errors:[],messages:[],result})
 }
 return {calls,run:(account=manifest.accountId)=>inspectLabMetadata(account,token,fake)}
}
test('read-only inspection resolves fixed name to immutable ID, validates exact active disabled metadata without modules or account listing',async()=>{
 const f=inspectionFixture(),result=await f.run()
 assert.deepEqual(result.manifest,manifest)
 assert.deepEqual(Object.values(result.checks),Array(9).fill(true))
 assert.equal(f.calls.length,5);assert.ok(f.calls[0].endsWith('/workers/'+PIN.worker));assert.ok(f.calls[2].endsWith('/workers/'+manifest.workerId+'/versions/'+old));assert.ok(!f.calls.some(x=>x.includes('include=modules')))
 const report=inspectionReport(result),publicReport=JSON.stringify(report)
 assert.deepEqual(report.checks,result.checks);assert.match(report.manifestSha256,/^[0-9a-f]{64}$/)
 assert.doesNotMatch(publicReport,new RegExp([manifest.accountId,manifest.workerId,old,oldDeploy,token,'PRIVATE_FIXTURE_SECRET','fixture-domain',PIN.database,PIN.host].join('|')))
 assert.equal(report.manifestSha256,inspectionReport(result).manifestSha256)
 assert.notEqual(report.manifestSha256,inspectionReport({...result,manifest:{...manifest,previousVersionId:news}}).manifestSha256)
})
for(const [mode,reason] of [['unsafe-http','http-status'],['unsafe-envelope','http-envelope'],['oversize','http-size'],['wrong-name','worker-identity'],['wrong-id','worker-identity'],['wrong-domain','worker-domain'],['multi-active','deployment-drift'],['wrong-db','binding-mismatch'],['flag-on','binding-mismatch'],['secret','unexpected-binding'],['unexpected-modules','version-metadata'],['unknown-settings','version-unsupported'],['worker-drift','worker-drift'],['active-drift','deployment-drift']])test('read-only inspection refuses incomplete or unsafe metadata: '+mode,async()=>{
 const f=inspectionFixture(mode);await assert.rejects(f.run(),e=>e.message===reason&&!e.message.includes(token));assert.ok(f.calls.length<=5)
})
test('missing account ID stops metadata inspection before any request',async()=>{const f=inspectionFixture();await assert.rejects(f.run('wrong'),{message:'manifest'});assert.equal(f.calls.length,0)})

test('documented optional false defaults and nullable issues preserve disabled observability',async()=>{
 const f=inspectionFixture('optional-observability-defaults'),result=await f.run()
 assert.equal(result.checks.loggingDisabled,true);assert.equal(f.calls.length,5)
})
for(const [mode,reason] of [
 ['missing-logpush','worker-logpush-missing'],['enabled-logpush','worker-logpush-enabled'],['malformed-logpush','worker-logpush-shape'],
 ['missing-tail','worker-tail-missing'],['malformed-tail','worker-tail-shape'],['nonempty-tail','worker-tail-nonempty'],
 ['missing-observability','worker-observability-missing'],['enabled-observability','worker-observability-enabled'],['unknown-observability','worker-observability-shape'],
 ['enabled-issues','worker-issues-enabled'],['malformed-issues','worker-issues-shape'],['enabled-logs','worker-logs-enabled'],['nonempty-log-dest','worker-logs-destination'],
 ['malformed-log-dest','worker-logs-shape'],['malformed-nested-enabled','worker-logs-shape'],['unknown-log-setting','worker-logs-shape'],
 ['enabled-traces','worker-traces-enabled'],['nonempty-trace-dest','worker-traces-destination'],['malformed-traces','worker-traces-shape']
])test('fixed logging diagnosis rejects incomplete, active or unknown setting: '+mode,async()=>{
 const f=inspectionFixture(mode);await assert.rejects(f.run(),e=>e.message===reason&&!e.message.includes(token));assert.equal(f.calls.length,1)
})
