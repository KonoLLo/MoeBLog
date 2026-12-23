import type { QuickJSWASMModule } from 'quickjs-emscripten-core'
import { LX_SCRIPT_MAX_BYTES, lxUtf8Bytes } from '../../../../src/modules/lxLimits'
import { lxCatalogRouteUrl } from '../../../../src/modules/lxCatalog'

/** Isolated LX v2 playback subset. No direct network primitive or public relay. */
export const LX_PROVIDERS=['kw','kg','tx','wy','mg','local'] as const
export const LX_QUALITIES=['128k','320k','flac','flac24bit'] as const
export type LxProvider=typeof LX_PROVIDERS[number]
export type LxQuality=typeof LX_QUALITIES[number]
export interface LxScriptInfo {name:string;description:string;version:string;author:string;homepage:string}
export interface LxSource {provider:LxProvider;name:string;type:'music';actions:readonly 'musicUrl'[];qualitys:LxQuality[]}
export interface LxMusicInfo {songmid:string;name:string;singer?:string;albumName?:string;interval?:string}
export interface LxPlaybackRequest {source:LxProvider;quality:LxQuality|null;musicInfo:LxMusicInfo}
/** Exact preapproved read capabilities, not a generic network bridge. */
export interface LxApprovedRead {url:string;read:(signal:AbortSignal)=>Promise<{status:200;body:string}>}
export interface LxPlaybackCapabilities {responses?:readonly LxApprovedRead[];audioUrls?:readonly string[]}
const SCRIPT_MAX=LX_SCRIPT_MAX_BYTES, SNAPSHOT_MAX=64*1024, RESPONSE_MAX=32*1024
const TIME_MAX=5000, VM_SLICE=250, MAX_REQUESTS=4, MAX_STEPS=64
const bytes=lxUtf8Bytes
const plain=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)
const bounded=(v:unknown,n:number):v is string=>typeof v==='string'&&v.length<=n&&!/[\x00-\x1f\x7f]/.test(v)
function fail(message:string):never{throw new Error(message)}
export function parseLxScriptInfo(script:string):LxScriptInfo{
  if(typeof script!=='string'||bytes(script)>SCRIPT_MAX)fail('LX source size limit')
  const header=script.replace(/^\uFEFF/,'').match(/^\s*\/\*([\s\S]*?)\*\//)?.[1]
  if(!header||header.length>4096)fail('LX metadata header required')
  const out:LxScriptInfo={name:'',description:'',version:'',author:'',homepage:''}
  const lengths={name:64,description:256,version:64,author:128,homepage:1024}
  for(const line of header.split(/\r?\n/)){
    const match=line.match(/^\s*\*?\s*@(name|description|version|author|homepage)\s+(.+)$/)
    if(!match)continue
    const key=match[1] as keyof LxScriptInfo
    const value=match[2].trim()
    if(out[key]||!bounded(value,lengths[key]))fail('Invalid LX metadata')
    out[key]=value
  }
  if(!out.name)fail('LX metadata name required')
  return out
}
function sources(value:unknown):LxSource[]{
  if(!plain(value)||!plain(value.sources))return fail('Invalid LX initialization')
  const result:LxSource[]=[]
  for(const [key,source] of Object.entries(value.sources)){
    if(!LX_PROVIDERS.includes(key as LxProvider)||!plain(source)||source.type!=='music')fail('Unsupported LX source')
    const provider=key as LxProvider
    if(!Array.isArray(source.actions)||source.actions.length<1||source.actions.length>3||!source.actions.includes('musicUrl')||source.actions.some(a=>a!=='musicUrl'&&(provider!=='local'||!['lyric','pic'].includes(a))))fail('Unsupported LX actions')
    const qualities=source.qualitys
    if(!Array.isArray(qualities)||qualities.length>4||qualities.some(q=>!LX_QUALITIES.includes(q))||(provider==='local'?qualities.length!==0:qualities.length===0))fail('Invalid LX qualities')
    if(source.name!==undefined&&!bounded(source.name,128))fail('Invalid LX source name')
    result.push({provider,name:typeof source.name==='string'?source.name:provider,type:'music',actions:['musicUrl'],qualitys:[...new Set(qualities)] as LxQuality[]})
  }
  if(!result.length)fail('No LX playback sources')
  return result
}
function playbackInfo(request:LxPlaybackRequest,available:LxSource[]){
  const source=available.find(s=>s.provider===request.source)
  if(!source||(request.source==='local'?request.quality!==null:!source.qualitys.includes(request.quality as LxQuality)))fail('LX provider or quality unavailable')
  const input=request.musicInfo
  if(!plain(input)||!bounded(input.songmid,128)||!input.songmid||!bounded(input.name,256))fail('Invalid LX track')
  const musicInfo:LxMusicInfo={songmid:input.songmid,name:input.name}
  for(const k of ['singer','albumName','interval'] as const){if(input[k]!==undefined){if(!bounded(input[k],256))fail('Invalid LX track metadata');musicInfo[k]=input[k]}}
  return {source:request.source,action:'musicUrl',info:{type:request.quality,musicInfo}}
}
const bridge=String.raw`
(function(meta){
  const queue=[], callbacks=new Map(); let seq=0, initialized=null, listener=null, started=false, done=false, data=null, failed=false;
  const eventNames=Object.freeze({inited:'inited',request:'request',updateAlert:'updateAlert'});
  const lx=Object.freeze({version:'2.0.0',env:'web',currentScriptInfo:Object.freeze(meta),EVENT_NAMES:eventNames,
    on(event,handler){if(event!=='request'||typeof handler!=='function'||listener)throw Error('Invalid event registration');listener=handler},
    send(event,value){if(event!=='inited'||initialized!==null||!value||typeof value!=='object')throw Error('Unsupported event');initialized=value},
    request(url,options,callback){
      if(!started||typeof url!=='string'||url.length>512||!options||typeof options!=='object'||typeof callback!=='function')throw Error('Request unavailable');
      const keys=Object.keys(options);if(keys.some(k=>k!=='method')||String(options.method||'GET').toUpperCase()!=='GET')throw Error('Only reviewed GET supported');
      const id=++seq;if(id>4)throw Error('Request limit');callbacks.set(id,callback);queue.push({id,url});return ()=>callbacks.delete(id)
    }
  });
  Object.defineProperty(globalThis,'lx',{value:lx,writable:false,configurable:false});
  const api=Object.freeze({
    init(){return JSON.stringify({initialized,registered:typeof listener==='function'})},
    start(request){if(started||!listener||initialized===null)throw Error('Not initialized');started=true;try{const p=listener(request);if(!p||typeof p.then!=='function')throw Error('Promise required');Promise.resolve(p).then(v=>{data=v;done=true},()=>{failed=true;done=true})}catch(e){failed=true;done=true}},
    snapshot(){let request=null;while(queue.length&&!request){const next=queue.shift();if(callbacks.has(next.id))request=next}return JSON.stringify({done,failed,data:done&&!failed?data:null,request})},
    settle(id,response){const callback=callbacks.get(id);if(!callback)return;callbacks.delete(id);if(response===null){callback(Error('LX request rejected'));return}let body=response.body;try{body=JSON.parse(body)}catch(e){};callback(null,{statusCode:200,statusMessage:'OK',headers:{},body},body)}
  });
  Object.defineProperty(globalThis,'__lxBridge',{value:api,writable:false,configurable:false});
})(JSON.parse(__META__));
`
const jsonArg=(v:unknown)=>`JSON.parse(${JSON.stringify(JSON.stringify(v))})`

/** Each call gets its own QuickJS context; bounded JSON is the only data boundary. */
export async function runReviewedLxPlayback(engine:QuickJSWASMModule,script:string,request:LxPlaybackRequest,capabilities:LxPlaybackCapabilities={},signal?:AbortSignal):Promise<{metadata:LxScriptInfo;sources:LxSource[];audioUrl?:string}>{
  const metadata=parseLxScriptInfo(script)
  if(signal?.aborted)fail('LX operation cancelled')
  const responses=capabilities.responses??[], audioUrls=capabilities.audioUrls??[]
  const validRequest=(u:unknown):u is string=>typeof u==='string'&&!!u&&u.length<=512&&lxCatalogRouteUrl(u)===u
  const validAudio=(u:unknown):u is string=>typeof u==='string'&&!!u&&lxCatalogRouteUrl(u)===u
  if(responses.length>MAX_REQUESTS||audioUrls.length>8||responses.some(r=>!validRequest(r.url)||typeof r.read!=='function')||audioUrls.some(u=>!validAudio(u)))fail('Invalid reviewed capability')
  const vm=engine.newContext()
  const deadline=Date.now()+TIME_MAX
  let until=Math.min(deadline,Date.now()+VM_SLICE)
  vm.runtime.setMemoryLimit(16*1024*1024)
  vm.runtime.setMaxStackSize(256*1024)
  vm.runtime.setInterruptHandler(()=>signal?.aborted===true||Date.now()>until)
  const check=()=>{if(signal?.aborted)fail('LX operation cancelled');if(Date.now()>=deadline)fail('LX operation timed out');until=Math.min(deadline,Date.now()+VM_SLICE)}
  const evaluate=(code:string):string=>{
    check();const r=vm.evalCode(code)
    if(r.error){r.error.dispose();return fail('LX script execution failed')}
    try{const out=vm.getString(r.value);if(bytes(out)>SNAPSHOT_MAX)fail('LX result size limit');return out}finally{r.value.dispose()}
  }
  const jobs=()=>{check();const result=vm.runtime.executePendingJobs(32);if(result.error){result.error.dispose();fail('LX task execution failed')}result.dispose()}
  /** Timed and cancellable injection, no host fetch or response redirect. */
  const read=async(capability:LxApprovedRead)=>{
    const controller=new AbortController()
    const onAbort=()=>controller.abort()
    signal?.addEventListener('abort',onAbort,{once:true})
    let timer:ReturnType<typeof setTimeout>|undefined
    let stop:()=>void=()=>{}
    try{
      const abortPromise=new Promise<never>((_,reject)=>{stop=()=>reject(Error('LX request cancelled or timed out'));controller.signal.addEventListener('abort',stop,{once:true})})
      if(signal?.aborted)controller.abort()
      timer=setTimeout(()=>controller.abort(),Math.max(1,Math.min(1000,deadline-Date.now())))
      const response=await Promise.race([capability.read(controller.signal),abortPromise])
      if(response.status!==200||typeof response.body!=='string'||bytes(response.body)>RESPONSE_MAX)fail('Invalid LX response')
      return {body:response.body}
    }finally{clearTimeout(timer);signal?.removeEventListener('abort',onAbort);controller.signal.removeEventListener('abort',stop)}
  }
  try{
    evaluate(bridge.replace('__META__',()=>JSON.stringify(JSON.stringify(metadata)))+';"ready"')
    evaluate(`;(function(){${script}\n})();"ready"`)
    jobs()
    const init=JSON.parse(evaluate('__lxBridge.init()'))
    if(!init.registered)fail('LX request event not registered')
    const available=sources(init.initialized)
    evaluate(`__lxBridge.start(${jsonArg(playbackInfo(request,available))});"ready"`)
    let count=0
    for(let step=0;step<MAX_STEPS;step++){
      jobs()
      const snapshot=JSON.parse(evaluate('__lxBridge.snapshot()'))
      if(snapshot.failed)fail('LX playback failed')
      if(snapshot.done){if(!validAudio(snapshot.data)||!audioUrls.includes(snapshot.data))fail('LX audio result not approved');return {metadata,sources:available,audioUrl:snapshot.data}}
      if(!snapshot.request)continue
      if(++count>MAX_REQUESTS)fail('LX request limit')
      const {id,url}=snapshot.request
      if(!Number.isSafeInteger(id)||id<1||id>MAX_REQUESTS||!validRequest(url))fail('LX request not approved')
      const capability=responses.find(r=>r.url===url)
      if(!capability)fail('LX request not approved')
      const response=await read(capability)
      evaluate(`__lxBridge.settle(${id},${jsonArg(response)});"ready"`)
    }
    return fail('LX playback did not complete')
  }finally{vm.dispose()}
}
