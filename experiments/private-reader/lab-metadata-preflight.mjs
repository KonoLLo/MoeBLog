// Isolated lab metadata only. No upload, deploy, settings changes, resource
// listing, D1 API, module download, request body or non-GET network method.
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
export const PIN=Object.freeze({worker:'moeblog-login-lab',database:'872fff90-c1fc-4f0c-953d-a21d25773e41',host:'login-lab.hidekk.cn'})
const API='https://api.cloudflare.com/client/v4'
const FLAGS=['LAB_ENABLED','ACCOUNT_LAB_ENABLED','BOOK_PRIVATE_ENABLED','BOOK_PRIVATE_READER_ENABLED']
const ORIGINS={BOOK_PRIVATE_PUBLIC_ORIGIN:'https://blog.hidekk.cn',BOOK_PRIVATE_READER_ORIGIN:'https://login-lab.hidekk.cn'}
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const ID=/^[0-9a-f]{32}$/
const own=(o,k)=>Object.hasOwn(o,k)
const object=o=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&Object.getPrototypeOf(o)===Object.prototype
class Stop extends Error { constructor(code){super(code);this.name='LabDeployStop'} }
const require=(condition,code)=>{if(!condition)throw new Stop(code)}
const exactKeys=(value,keys)=>object(value)&&Object.keys(value).length===keys.length&&keys.every(k=>own(value,k))
function canonical(v){return Array.isArray(v)?v.map(canonical):object(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v}
const equal=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b))
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex')

/** An owner-reviewed manifest is a private environment variable, not repository
 * content. No Worker discovery or default-account fallback. */
export function validateManifest(m){
 require(exactKeys(m,['accountId','workerId','previousVersionId','previousDeploymentId','compatibilityDate','compatibilityFlags','browserBinding','originBindings','versionOptions']),'manifest')
 require([m.accountId,m.workerId,m.previousVersionId,m.previousDeploymentId].every(x=>typeof x==='string')&&ID.test(m.accountId)&&(ID.test(m.workerId)||UUID.test(m.workerId))&&UUID.test(m.previousVersionId)&&UUID.test(m.previousDeploymentId),'manifest')
 require(typeof m.compatibilityDate==='string'&&/^20\d{2}-\d{2}-\d{2}$/.test(m.compatibilityDate)&&Array.isArray(m.compatibilityFlags)&&m.compatibilityFlags.length<=12&&m.compatibilityFlags.every(x=>typeof x==='string'&&/^[a-z0-9_]{1,48}$/.test(x))&&new Set(m.compatibilityFlags).size===m.compatibilityFlags.length,'manifest')
 require(typeof m.browserBinding==='boolean'&&Array.isArray(m.originBindings)&&new Set(m.originBindings).size===m.originBindings.length&&m.originBindings.every(k=>own(ORIGINS,k)),'manifest')
 // Preserve only explicit known benign options; default null means absent.
 require(exactKeys(m.versionOptions,['usage_model','placement','limits']),'manifest')
 const {usage_model,placement,limits}=m.versionOptions
 require(usage_model===null||usage_model==='standard','manifest')
 require(placement===null||exactKeys(placement,['mode'])&&placement.mode==='off','manifest')
 require(limits===null||exactKeys(limits,['cpu_ms','subrequests'])&&Number.isSafeInteger(limits.cpu_ms)&&limits.cpu_ms>0&&limits.cpu_ms<=10&&Number.isSafeInteger(limits.subrequests)&&limits.subrequests>0&&limits.subrequests<=50,'manifest')
 return m
}
function expectedBindings(m){
 return [{name:'DB',type:'d1',database_id:PIN.database},...(m.browserBinding?[{name:'LOGIN_BROWSER',type:'browser'}]:[]),...FLAGS.map(name=>({name,type:'plain_text',text:'no'})),...m.originBindings.map(name=>({name,type:'plain_text',text:ORIGINS[name]}))]
}
function normalizedBindings(bindings){
 require(Array.isArray(bindings)&&bindings.length<=10,'binding-shape')
 const out=[]
 for(const b of bindings){
  require(object(b)&&typeof b.name==='string'&&typeof b.type==='string'&&!out.some(x=>x.name===b.name),'binding-shape')
  if(b.type==='d1'){
   require(Object.keys(b).every(k=>['name','type','database_id','id'].includes(k))&&typeof (b.database_id??b.id)==='string'&&(!own(b,'database_id')||!own(b,'id')||b.database_id===b.id),'binding-shape')
   out.push({name:b.name,type:b.type,database_id:b.database_id??b.id})
  }else if(b.type==='plain_text'){
   require(exactKeys(b,['name','type','text'])&&typeof b.text==='string','binding-shape')
   out.push(b)
  }else if(b.type==='browser'){
   require(exactKeys(b,['name','type']),'binding-shape');out.push(b)
  }else throw new Stop('unexpected-binding') // even a secret name is forbidden
 }
 return out.sort((a,b)=>a.name.localeCompare(b.name))
}
/** Known documented GET Worker response only: disabled logs/traces may
 * still carry empty destinations and true latent persistence preferences.
 * Optional enabled fields default false; required top-level evidence needed. */
function verifyDisabledLogging(worker){
 require(own(worker,'logpush'),'worker-logpush-missing')
 require(typeof worker.logpush==='boolean','worker-logpush-shape')
 require(worker.logpush===false,'worker-logpush-enabled')
 require(own(worker,'tail_consumers'),'worker-tail-missing')
 require(Array.isArray(worker.tail_consumers),'worker-tail-shape')
 require(worker.tail_consumers.length===0,'worker-tail-nonempty')
 require(own(worker,'observability'),'worker-observability-missing')
 const obs=worker.observability
 const only=(v,keys,code)=>require(object(v)&&Object.keys(v).every(k=>keys.includes(k)),code)
 const optionalBool=(v,k,code)=>require(!own(v,k)||typeof v[k]==='boolean',code)
 const sample=(v,code)=>require(!own(v,'head_sampling_rate')||typeof v.head_sampling_rate==='number'&&Number.isFinite(v.head_sampling_rate)&&v.head_sampling_rate>=0&&v.head_sampling_rate<=1,code)
 const off=(v,shape,enabled)=>{optionalBool(v,'enabled',shape);require(v.enabled!==true,enabled)}
 only(obs,['enabled','head_sampling_rate','issues','logs','traces','redact_query_string'],'worker-observability-shape')
 off(obs,'worker-observability-shape','worker-observability-enabled')
 sample(obs,'worker-observability-shape')
 optionalBool(obs,'redact_query_string','worker-observability-shape')
 if(own(obs,'issues')&&obs.issues!==null){
  only(obs.issues,['enabled'],'worker-issues-shape')
  off(obs.issues,'worker-issues-shape','worker-issues-enabled')
 }
 for(const kind of ['logs','traces'])if(own(obs,kind)){
  const v=obs[kind],shape='worker-'+kind+'-shape'
  only(v,['enabled','destinations','head_sampling_rate','persist',kind==='logs'?'invocation_logs':'propagation_policy'],shape)
  off(v,shape,'worker-'+kind+'-enabled')
  if(own(v,'destinations')){
   require(Array.isArray(v.destinations),shape)
   require(v.destinations.length===0,'worker-'+kind+'-destination')
  }
  sample(v,shape);optionalBool(v,'persist',shape)
  if(kind==='logs')optionalBool(v,'invocation_logs',shape)
  if(kind==='traces'&&own(v,'propagation_policy'))require([null,'authenticated','accept'].includes(v.propagation_policy),shape)
 }
}
function workerSnapshot(worker,m){
 require(object(worker)&&worker.id===m.workerId&&worker.name===PIN.worker,'worker-identity')
 require(object(worker.subdomain)&&worker.subdomain.enabled===false&&worker.subdomain.previews_enabled===false,'worker-subdomain')
 verifyDisabledLogging(worker)
 const refs=worker.references
 require(object(refs)&&Array.isArray(refs.domains)&&refs.domains.length===1&&refs.domains[0]?.hostname===PIN.host,'worker-domain')
 require(Object.entries(refs).every(([k,v])=>k==='domains'||Array.isArray(v)&&v.length===0),'worker-references')
 // Version-only operations must leave non-versioned Worker settings intact.
 const {created_on,updated_on,last_deployed_on,...stable}=worker
 return canonical(stable)
}
function activeDeployment(value,versionId,deploymentId){
 require(object(value)&&Array.isArray(value.deployments)&&value.deployments.length>0,'deployment-shape')
 const active=value.deployments[0]
 require(object(active)&&UUID.test(active.id)&&(!deploymentId||active.id===deploymentId)&&active.strategy==='percentage'&&Array.isArray(active.versions)&&active.versions.length===1,'deployment-drift')
 require(active.versions[0]?.version_id===versionId&&active.versions[0].percentage===100,'deployment-drift')
 return active.id
}
function verifyVersionConfig(value,m,id){
 require(object(value)&&value.id===id,'version-identity')
 require(value.compatibility_date===m.compatibilityDate&&equal(value.compatibility_flags,m.compatibilityFlags),'version-compatibility')
 const normalized=normalizedBindings(value.bindings)
 require(equal(normalized,normalizedBindings(expectedBindings(m))),'binding-mismatch')
 // Both representations, when present, must agree; never copy an unknown map.
 if(own(value,'env')){
  require(object(value.env),'binding-shape')
  const mapped=Object.entries(value.env).map(([name,b])=>{require(object(b)&&(!own(b,'name')||b.name===name),'binding-shape');return {...b,name}})
  require(equal(normalized,normalizedBindings(mapped)),'binding-mismatch')
 }
 for(const [k,v] of Object.entries(m.versionOptions))require(equal(value[k]??null,v),'version-options')
 // Unsupported version capabilities must be absent, null, or an empty list/map.
 // Any unfamiliar returned setting requires a separately reviewed adapter.
 const metadata=new Set(['id','number','created_on','modified_on','updated_on','source','startup_time_ms','urls','annotations','author_email','author_id','main_module','modules','bindings','env','compatibility_date','compatibility_flags',...Object.keys(m.versionOptions)])
 for(const [k,v] of Object.entries(value))if(!metadata.has(k)){
  require(['assets','containers','exports','migrations','migration_tag','package_dependencies'].includes(k)&&(v===null||Array.isArray(v)&&v.length===0||object(v)&&Object.keys(v).length===0),'version-unsupported')
 }
 return normalized
}
async function boundedBody(response,limit){
 require(response.body&&!(Number(response.headers.get('content-length')||'0')>limit),'http-size')
 const reader=response.body.getReader();let n=0;const parts=[]
 try{for(;;){const {value,done}=await reader.read();if(done)break;n+=value.byteLength;if(n>limit){await reader.cancel().catch(()=>{});throw new Stop('http-size')}parts.push(Buffer.from(value))}}finally{reader.releaseLock()}
 return Buffer.concat(parts,n)
}
/** Read-only, name-scoped metadata preflight. No arbitrary paths, listing
 * account resources, modules, provider inputs, or mutation. Only emits a
 * manifest after complete verification, otherwise a fixed failure code. */
export async function inspectLabMetadata(accountId,token,fetcher=fetch){
 require(typeof accountId==='string'&&ID.test(accountId),'manifest')
 validToken(token)
 const root=API+'/accounts/'+accountId+'/workers'
 const read=(path)=>readJson(root+path,token,fetcher)
 const worker=await read('/workers/'+PIN.worker)
 require(object(worker)&&worker.name===PIN.worker&&typeof worker.id==='string'&&(ID.test(worker.id)||UUID.test(worker.id)),'worker-identity')
 const initialWorker=workerSnapshot(worker,{workerId:worker.id})
 const deploys=await read('/scripts/'+PIN.worker+'/deployments')
 require(object(deploys)&&Array.isArray(deploys.deployments)&&deploys.deployments.length>0,'deployment-shape')
 const active=deploys.deployments[0]
 require(object(active)&&typeof active.id==='string'&&UUID.test(active.id)&&Array.isArray(active.versions)&&active.versions.length===1&&typeof active.versions[0]?.version_id==='string'&&UUID.test(active.versions[0].version_id),'deployment-drift')
 activeDeployment(deploys,active.versions[0].version_id,active.id)
 // Deliberately no include=modules: inspect only disabled version config.
 const version=await read('/workers/'+worker.id+'/versions/'+active.versions[0].version_id)
 require(object(version)&&version.id===active.versions[0].version_id&&!own(version,'modules'),'version-metadata')
 const normalized=normalizedBindings(version.bindings)
 const m=validateManifest({accountId,workerId:worker.id,previousVersionId:version.id,previousDeploymentId:active.id,compatibilityDate:version.compatibility_date,compatibilityFlags:version.compatibility_flags,browserBinding:normalized.some(b=>b.name==='LOGIN_BROWSER'),originBindings:Object.keys(ORIGINS).filter(k=>normalized.some(b=>b.name===k)),versionOptions:{usage_model:version.usage_model??null,placement:version.placement??null,limits:version.limits??null}})
 verifyVersionConfig(version,m,version.id)
 // Re-read only same target metadata/active deployment to detect drift,
 // no mutation, not an atomic guarantee; deployment has its own preflight.
 require(equal(workerSnapshot(await read('/workers/'+PIN.worker),m),initialWorker),'worker-drift')
 activeDeployment(await read('/scripts/'+PIN.worker+'/deployments'),m.previousVersionId,m.previousDeploymentId)
 return {manifest:m,checks:{workerIdentity:true,onlyExpectedDomain:true,subdomainAndPreviewsDisabled:true,loggingDisabled:true,isolatedDatabaseMatch:true,allFourFlagsDisabled:true,noSecretOrUnexpectedBinding:true,singleActiveVersion:true,compatibilityReviewedShape:true}}
}

async function readJson(url,token,fetcher){
 let response
 try{response=await fetcher(url,{method:'GET',headers:{Authorization:'Bearer '+token,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(15000),cache:'no-store'})}catch{throw new Stop('http-failed')}
 require(response.status===200,'http-status')
 const bytes=await boundedBody(response,1100000)
 let value;try{value=JSON.parse(bytes.toString('utf8'))}catch{throw new Stop('http-json')}
 require(object(value)&&value.success===true&&Array.isArray(value.errors)&&value.errors.length===0&&Array.isArray(value.messages)&&value.messages.length===0&&object(value.result),'http-envelope')
 return value.result
}
function validToken(token){require(typeof token==='string'&&/^[A-Za-z0-9_-]{20,256}$/.test(token),'token-config')}
// Public GitHub Actions logs must never contain the manifest or live IDs.
// A digest binds the internally checked exact manifest; not an activation
// or deployment authorization. Future deployment independently revalidates.
export function inspectionReport(result){
 return {checks:result.checks,manifestSha256:sha256(Buffer.from(JSON.stringify(canonical(result.manifest))))}
}
async function cli(){
 try{
  require(process.argv.length===2&&process.env.GITHUB_ACTIONS==='true'&&process.env.GITHUB_REPOSITORY==='KonoLLo/MoeBLog'&&process.env.GITHUB_EVENT_NAME==='workflow_dispatch'&&process.env.GITHUB_REF==='refs/heads/main','workflow-guard')
  const checked=await inspectLabMetadata(process.env.CLOUDFLARE_LAB_ACCOUNT_ID,process.env.CLOUDFLARE_LAB_API_TOKEN)
  console.log(JSON.stringify(inspectionReport(checked),null,2))
 }catch(e){console.error('lab read-only preflight stopped:',e instanceof Stop?e.message:'unexpected');process.exitCode=1}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await cli()
