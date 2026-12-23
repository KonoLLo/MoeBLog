import { newQuickJSWASMModuleFromVariant, newVariant } from 'quickjs-emscripten-core'
import variant from '@jitl/quickjs-wasmfile-release-sync'
import wasmLocation from '@jitl/quickjs-wasmfile-release-sync/wasm?url'
import { lxCatalogRouteUrl } from '../../../../src/modules/lxCatalog'
import { runReviewedLxPlayback, type LxPlaybackRequest } from './runtime'

const engine=newQuickJSWASMModuleFromVariant(newVariant(variant,{wasmLocation}))
const MAX_BYTES=32*1024
/** This is a browser CORS request to one exact, admin-reviewed public URL. No
 * source-controlled HTTP options, cookies, redirects, or server-side proxy. */
export async function readApprovedLxResponse(url:string,signal:AbortSignal){
  if(lxCatalogRouteUrl(url)!==url||!url||url.length>512)throw Error('LX 请求地址未审核')
  const r=await fetch(url,{method:'GET',mode:'cors',credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',signal})
  if(r.status!==200||r.url!==url||!r.body||!/(?:^application\/(?:json|[a-z0-9.+-]+\+json)(?:;|$)|^text\/plain(?:;|$))/i.test(r.headers.get('content-type')||'')){
    void r.body?.cancel().catch(()=>{});throw Error('LX 授权接口不可用或响应格式不支持')
  }
  const reader=r.body.getReader();const bytes:Uint8Array[]=[];let total=0
  try{while(true){const chunk=await reader.read();if(chunk.done)break;total+=chunk.value.byteLength;if(total>MAX_BYTES)throw Error('LX 响应超过上限');bytes.push(chunk.value)}}catch(e){await reader.cancel().catch(()=>{});throw e}finally{reader.releaseLock()}
  const data=new Uint8Array(total);let offset=0;for(const part of bytes){data.set(part,offset);offset+=part.length}
  return {status:200 as const,body:new TextDecoder('utf-8',{fatal:true}).decode(data)}
}
let started=false
self.onmessage=async({data}:{data:{script:string;routes:string[];audioUrls:string[];request:LxPlaybackRequest}})=>{
  if(started)return;started=true
  try{
    if(!Array.isArray(data.routes)||data.routes.length>4||data.routes.some(url=>typeof url!=='string'||!url||lxCatalogRouteUrl(url)!==url||url.length>512))throw Error('LX 请求能力无效')
    const result=await runReviewedLxPlayback(await engine,data.script,data.request,{responses:data.routes.map(url=>({url,read:signal=>readApprovedLxResponse(url,signal)})),audioUrls:data.audioUrls})
    if(!result.audioUrl)throw Error('LX 未返回经审核的播放地址')
    self.postMessage({url:result.audioUrl})
  }catch{self.postMessage({error:'LX 播放未获确认：脚本能力、网页跨域或授权地址不匹配'})}
}
