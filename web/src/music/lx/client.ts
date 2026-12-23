import { api } from '@/lib/api'
import { abortError, onAbort, throwIfAborted } from '@/lib/abort'
import { lxCatalogRouteUrl,parseLxCatalog,type LxCatalog, type LxCatalogTrack } from '../../../../src/modules/lxCatalog'
import { LX_SCRIPT_MAX_BYTES, lxUtf8Bytes } from '../../../../src/modules/lxLimits'
import type { LxPlaybackRequest } from './runtime'

export interface LxSummary {id:string;name:string;enabled:boolean;scriptHash:string;catalogHash:string|null;approvedRoutes?:string[]}
export interface LxBundle {source:LxSummary & {catalogHash:string};script:string;catalog:LxCatalog}
const BASE='/api/music/lx',ID=/^[a-z0-9_-]{1,48}$/,HASH=/^[a-f0-9]{64}$/
const sha=async(raw:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw))),b=>b.toString(16).padStart(2,'0')).join('')
export const lxListPath=(admin=false)=>BASE+(admin?'/admin':'')+'/sources'
export async function loadLxSources(admin=false,signal?:AbortSignal){
  const list=await api<{items:LxSummary[]}>(lxListPath(admin),{signal,...(!admin?{credentials:'omit' as const}:{})})
  if(!Array.isArray(list.items))throw Error('LX 清单列表无效')
  return admin ? list.items : list.items.filter(s=>s.enabled && typeof s.catalogHash==='string' && HASH.test(s.catalogHash))
}
let active:{bundle:LxBundle;at:number}|undefined
export function clearLxBundle(){active=undefined}
export async function loadLxBundle(source:LxSummary,admin=false,signal?:AbortSignal):Promise<LxBundle>{
  throwIfAborted(signal)
  if(!ID.test(source.id)||!HASH.test(source.scriptHash)||typeof source.catalogHash!=='string'||!HASH.test(source.catalogHash))throw Error('LX 清单标识无效')
  if(!admin&&active&&Date.now()-active.at<30_000&&active.bundle.source.id===source.id&&active.bundle.source.scriptHash===source.scriptHash&&active.bundle.source.catalogHash===source.catalogHash)return active.bundle
  const qs=new URLSearchParams({scriptHash:source.scriptHash,catalogHash:source.catalogHash})
  const res=await api<LxBundle>(`${lxListPath(admin)}/${source.id}/bundle?${qs}`,{signal,...(!admin?{credentials:'omit' as const}:{})})
  throwIfAborted(signal)
  if(!res.source||res.source.id!==source.id||res.source.scriptHash!==source.scriptHash||res.source.catalogHash!==source.catalogHash||(!admin&&!res.source.enabled)||typeof res.script!=='string'||lxUtf8Bytes(res.script)>LX_SCRIPT_MAX_BYTES||!Array.isArray(res.source.approvedRoutes)||res.source.approvedRoutes.length>4||res.source.approvedRoutes.some(u=>!u||lxCatalogRouteUrl(u)!==u||u.length>512))throw Error('LX 清单内容已变化或格式无效')
  const catalog=parseLxCatalog(JSON.stringify(res.catalog))
  if(await sha(res.script)!==source.scriptHash||await sha(JSON.stringify(catalog))!==source.catalogHash)throw Error('LX 清单或脚本完整性校验失败')
  throwIfAborted(signal)
  const bundle={...res,catalog};if(!admin)active={bundle,at:Date.now()}
  return bundle
}
export async function findLxBundle(id:string,signal?:AbortSignal){
  if(active&&active.bundle.source.id===id&&Date.now()-active.at<30_000)return active.bundle
  const sources=await loadLxSources(false,signal),source=sources.find(s=>s.id===id&&s.enabled)
  if(!source)throw Error('LX 音源未启用或已移除')
  return loadLxBundle(source,false,signal)
}
export async function resolveLxBundleTrack(bundle:LxBundle,track:LxCatalogTrack,quality:string,signal?:AbortSignal):Promise<{url:string;rawLrc?:string}>{
  throwIfAborted(signal)
  const canonical=bundle.catalog.tracks.find(t=>t.id===track.id)
  if(!canonical||canonical.media.kind!=='lx'||track.media.kind!=='lx'||canonical.media.provider!==track.media.provider||canonical.media.trackId!==track.media.trackId)throw Error('LX 曲目标识已变化，请重新选择')
  const media=canonical.media
  const q=media.provider==='local'?null:quality==='super'?'flac':quality==='high'?'320k':'128k'
  // Vue refs make nested catalog arrays reactive proxies. Construct only the
  // approved primitive fields in fresh ordinary arrays/objects before crossing
  // the Worker boundary; never clone the catalog, source object, or credentials.
  const routes=Array.from(bundle.source.approvedRoutes||[])
  const audioUrls=Array.from(media.audioUrls)
  if(routes.length>4||routes.some(u=>typeof u!=='string'||!u||u.length>512||lxCatalogRouteUrl(u)!==u)||audioUrls.length<1||audioUrls.length>8||audioUrls.some(u=>typeof u!=='string'||!u||lxCatalogRouteUrl(u)!==u))throw Error('LX 请求能力或播放地址无效')
  const request:LxPlaybackRequest={source:media.provider,quality:q,musicInfo:{songmid:media.trackId,name:canonical.name,singer:canonical.singer,albumName:canonical.albumName,interval:canonical.duration?`${Math.floor(canonical.duration/60)}:${String(Math.floor(canonical.duration%60)).padStart(2,'0')}`:undefined}}
  const message={script:bundle.script,routes,audioUrls,request}
  const worker=new Worker(new URL('./worker.ts',import.meta.url),{type:'module'})
  try{
    const url=await new Promise<string>((resolve,reject)=>{
      let cleanup:()=>void=()=>{}
      const timer=setTimeout(()=>{cleanup();reject(Error('LX 播放解析超时'))},8000)
      const finish=()=>{clearTimeout(timer);cleanup()}
      cleanup=onAbort(signal,()=>{finish();reject(abortError())})
      worker.onmessage=({data})=>{finish();if(data?.error)reject(Error('LX 播放未获确认：脚本能力、网页跨域或授权地址不匹配'));else if(typeof data?.url==='string'&&lxCatalogRouteUrl(data.url)===data.url&&audioUrls.includes(data.url))resolve(data.url);else reject(Error('LX 播放地址未审核'))}
      worker.onerror=worker.onmessageerror=()=>{finish();reject(Error('LX 播放组件不可用'))}
      if(!signal?.aborted)try{worker.postMessage(message)}catch(e){finish();reject(e)}
    })
    throwIfAborted(signal)
    return {url,...(canonical.lyric?{rawLrc:canonical.lyric}:{})}
  }finally{worker.terminate()}
}
