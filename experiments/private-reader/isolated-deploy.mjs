// Inert, reviewed lab-only deployment candidate. Not a GitHub workflow.
// The test imports this module and uses fake HTTP. No request at import time.
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'

export const PIN=Object.freeze({
 worker:'moeblog-login-lab',database:'872fff90-c1fc-4f0c-953d-a21d25773e41',host:'login-lab.hidekk.cn',
 artifact:'https://raw.githubusercontent.com/KonoLLo/MoeBLog/5357b8db8fa6cc4535fa2b5f6f3e0b3312039538/experiments/private-reader/generated-worker.js',
 sha256:'1d827d172b6e11dc9fe0f9b77b53fd9034ae69f572270d11ea987fcd8d4a0e6a',bytes:98142,
})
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
function workerSnapshot(worker,m){
 require(object(worker)&&worker.id===m.workerId&&worker.name===PIN.worker,'worker-identity')
 require(object(worker.subdomain)&&worker.subdomain.enabled===false&&worker.subdomain.previews_enabled===false,'worker-subdomain')
 require(worker.logpush===false&&Array.isArray(worker.tail_consumers)&&worker.tail_consumers.length===0,'worker-logging')
 require(object(worker.observability)&&worker.observability.enabled===false,'worker-logging')
 // Explicit false is required for any nested enabled/logging flag returned.
 const inactive=value=>object(value)?Object.entries(value).every(([k,v])=>k==='enabled'?v===false:inactive(v)):!Array.isArray(value)
 require(inactive(worker.observability),'worker-logging')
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
function versionSnapshot(value,m,id){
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
 require(Array.isArray(value.modules)&&value.modules.length===1&&typeof value.main_module==='string'&&value.modules[0]?.name===value.main_module&&value.modules[0].content_type==='application/javascript+module'&&typeof value.modules[0].content_base64==='string','version-module')
 const bytes=Buffer.from(value.modules[0].content_base64,'base64')
 require(bytes.length>0&&bytes.length<=400000&&bytes.toString('base64')===value.modules[0].content_base64,'version-module')
 return {bindings:normalized,codeHash:sha256(bytes),bytes:bytes.length,module:value.main_module}
}

/** Pure orchestration with injected request transport. Mutation only after all
 * checks; no fallback, force, resource creation, retry or automatic rollback. */
export async function deployPinned({manifest,artifact,request,stage=()=>{}}){
 const m=validateManifest(manifest)
 require(Buffer.isBuffer(artifact)&&artifact.length===PIN.bytes&&sha256(artifact)===PIN.sha256,'artifact-hash')
 const account='/accounts/'+m.accountId+'/workers'
 const worker=account+'/workers/'+m.workerId,deployments=account+'/scripts/'+PIN.worker+'/deployments'
 const getVersion=id=>request('GET',worker+'/versions/'+id+'?include=modules')
 stage('preflight')
 const before=workerSnapshot(await request('GET',worker),m)
 const oldDeployment=activeDeployment(await request('GET',deployments),m.previousVersionId,m.previousDeploymentId)
 const oldVersion=versionSnapshot(await getVersion(m.previousVersionId),m,m.previousVersionId)
 // Recheck before upload so accidental dashboard edits stop.
 require(equal(workerSnapshot(await request('GET',worker),m),before),'worker-drift')
 require(activeDeployment(await request('GET',deployments),m.previousVersionId,oldDeployment)===oldDeployment,'deployment-drift')
 require(equal(versionSnapshot(await getVersion(m.previousVersionId),m,m.previousVersionId),oldVersion),'version-drift')
 const payload={main_module:'index.js',modules:[{name:'index.js',content_type:'application/javascript+module',content_base64:artifact.toString('base64')}],bindings:expectedBindings(m),compatibility_date:m.compatibilityDate,compatibility_flags:m.compatibilityFlags,deploy:false}
 for(const [k,v] of Object.entries(m.versionOptions))if(v!==null)payload[k]=v
 stage('upload-inactive')
 const upload=await request('POST',worker+'/versions?deploy=false',payload)
 require(object(upload)&&UUID.test(upload.id)&&upload.id!==m.previousVersionId,'upload-response')
 const created=versionSnapshot(await getVersion(upload.id),m,upload.id)
 require(created.module==='index.js'&&created.bytes===PIN.bytes&&created.codeHash===PIN.sha256,'uploaded-hash')
 require(equal(workerSnapshot(await request('GET',worker),m),before),'worker-drift')
 require(activeDeployment(await request('GET',deployments),m.previousVersionId,oldDeployment)===oldDeployment,'deployment-drift')
 require(equal(versionSnapshot(await getVersion(m.previousVersionId),m,m.previousVersionId),oldVersion),'version-drift')
 stage('promote-once')
 const result=await request('POST',deployments,{strategy:'percentage',versions:[{version_id:upload.id,percentage:100}],force:false})
 require(object(result)&&UUID.test(result.id)&&result.id!==oldDeployment,'promotion-response')
 activeDeployment(await request('GET',deployments),upload.id,result.id)
 require(equal(workerSnapshot(await request('GET',worker),m),before),'worker-drift-after-promotion')
 stage('verified')
 return {versionId:upload.id,deploymentId:result.id}
}
async function boundedBody(response,limit){
 require(response.body&&!(Number(response.headers.get('content-length')||'0')>limit),'http-size')
 const reader=response.body.getReader();let n=0;const parts=[]
 try{for(;;){const {value,done}=await reader.read();if(done)break;n+=value.byteLength;if(n>limit){await reader.cancel().catch(()=>{});throw new Stop('http-size')}parts.push(Buffer.from(value))}}finally{reader.releaseLock()}
 return Buffer.concat(parts,n)
}
async function fetchSafe(url,opts,limit,fetcher=fetch){
 let response
 try{response=await fetcher(url,{...opts,redirect:'error',signal:AbortSignal.timeout(15000),cache:'no-store'})}catch{throw new Stop('http-failed')}
 require(response.status===200,'http-status')
 return boundedBody(response,limit)
}
export function apiRequest(token,manifest,fetcher=fetch){
 const m=validateManifest(manifest),prefix='/accounts/'+m.accountId+'/workers',worker=prefix+'/workers/'+m.workerId,deployments=prefix+'/scripts/'+PIN.worker+'/deployments'
 require(typeof token==='string'&&/^[A-Za-z0-9_-]{20,256}$/.test(token),'token-config')
 return async(method,path,payload)=>{
  const versionPath=path.startsWith(worker+'/versions/')&&path.endsWith('?include=modules')&&UUID.test(path.slice((worker+'/versions/').length,-'?include=modules'.length))
  require(method==='GET'&&(path===worker||path===deployments||versionPath)&&payload===undefined||method==='POST'&&(path===worker+'/versions?deploy=false'||path===deployments)&&object(payload),'request-scope')
  // Redundant transport-level validation for the two allowed mutation bodies.
  if(method==='POST'&&path===worker+'/versions?deploy=false'){
   const opts=Object.entries(m.versionOptions).filter(([,v])=>v!==null)
   require(exactKeys(payload,['main_module','modules','bindings','compatibility_date','compatibility_flags','deploy',...opts.map(([k])=>k)])&&payload.deploy===false&&payload.main_module==='index.js'&&payload.compatibility_date===m.compatibilityDate&&equal(payload.compatibility_flags,m.compatibilityFlags)&&equal(normalizedBindings(payload.bindings),normalizedBindings(expectedBindings(m)))&&opts.every(([k,v])=>equal(payload[k],v)),'upload-scope')
   require(Array.isArray(payload.modules)&&payload.modules.length===1&&exactKeys(payload.modules[0],['name','content_type','content_base64'])&&payload.modules[0].name==='index.js'&&payload.modules[0].content_type==='application/javascript+module'&&typeof payload.modules[0].content_base64==='string','upload-scope')
   const input=Buffer.from(payload.modules[0].content_base64,'base64')
   require(input.length===PIN.bytes&&sha256(input)===PIN.sha256&&input.toString('base64')===payload.modules[0].content_base64,'artifact-hash')
  }
  if(method==='POST'&&path===deployments)require(exactKeys(payload,['force','strategy','versions'])&&payload.force===false&&payload.strategy==='percentage'&&Array.isArray(payload.versions)&&payload.versions.length===1&&exactKeys(payload.versions[0],['percentage','version_id'])&&payload.versions[0].percentage===100&&UUID.test(payload.versions[0].version_id)&&payload.versions[0].version_id!==m.previousVersionId,'promotion-scope')
  const bytes=await fetchSafe(API+path,{method,headers:{Authorization:'Bearer '+token,Accept:'application/json',...(payload?{'Content-Type':'application/json'}:{})},...(payload?{body:JSON.stringify(payload)}:{})},1100000,fetcher)
  let value;try{value=JSON.parse(bytes.toString('utf8'))}catch{throw new Stop('http-json')}
  require(object(value)&&value.success===true&&Array.isArray(value.errors)&&value.errors.length===0&&Array.isArray(value.messages)&&value.messages.length===0&&object(value.result),'http-envelope')
  return value.result
 }
}
async function cli(){
 try{
  require(process.argv.length===3&&process.argv[2]==='--execute-reviewed-lab'&&process.env.GITHUB_ACTIONS==='true'&&process.env.GITHUB_REPOSITORY==='KonoLLo/MoeBLog'&&process.env.GITHUB_EVENT_NAME==='workflow_dispatch'&&process.env.GITHUB_REF==='refs/heads/main','workflow-guard')
  const m=validateManifest(JSON.parse(process.env.CLOUDFLARE_LAB_MANIFEST??'null'))
  const artifact=await fetchSafe(PIN.artifact,{method:'GET',headers:{Accept:'application/javascript'}},PIN.bytes)
  const result=await deployPinned({manifest:m,artifact,request:apiRequest(process.env.CLOUDFLARE_LAB_API_TOKEN,m),stage:s=>console.log('lab deployment stage:',s)})
  // Anonymous disabled health only; no account/session data read.
  let response;try{response=await fetch('https://'+PIN.host+'/',{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000)})}catch{throw new Stop('closed-health-uncertain')}
  require(response.status===404,'closed-health-uncertain')
  require((await boundedBody(response,256)).toString('utf8')==='Private reader unavailable','closed-health-uncertain')
  console.log('lab deployment verified:',result.versionId,result.deploymentId)
 }catch(e){console.error('lab deployment stopped:',e instanceof Stop?e.message:'unexpected');process.exitCode=1}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await cli()
