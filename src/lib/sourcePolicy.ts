import type { Bindings } from './types'
import { parsePublicHttpUrl } from './net'
type Scope = {kind:'book'|'comic'; id:number}
type Method = 'GET'|'POST'
export interface SourcePolicy {
  origin: string; path?: string; pathPrefix?: string; methods: Method[];
  credentials: boolean; explicit: boolean; imageOnly?: boolean; imageReferer?: string; headers: string[]; queryFields: string[]; bodyFields: string[];
}
const imageHeaders = new Set(['accept','accept-language','user-agent','referer'])
const credentialName = /(?:token|key|auth|sign|session|password|cookie|secret|credential)/i
const marker = /__MOE_SRC_[A-Z]+__/
const authHeaders = new Set(['authorization','proxy-authorization','cookie','token','api-key','x-api-key','x-auth-token','tokenparam','x-reader-token'])
const publicHeaders = new Set(['accept','accept-language','user-agent','referer','content-type','sec-fetch-dest','sec-fetch-mode','sec-fetch-site','sec-fetch-user','sec-fetch-storage-access','sec-ch-ua','sec-ch-ua-mobile','sec-ch-ua-platform','upgrade-insecure-requests','x-requested-with'])
const validPath = (v:unknown):v is string => typeof v==='string' && v.startsWith('/') && v.length<=500 && !/[?#\\]|%(?:2e|2f|5c|25)/i.test(v) && !v.split('/').some(x=>x==='.'||x==='..')
function fields(v:unknown):string[]|null {
  if(v===undefined)return []
  return Array.isArray(v)&&v.length<=32&&v.every(x=>typeof x==='string'&&/^[A-Za-z0-9_.:-]{1,100}$/.test(x))?v:null
}
function parseRule(v:unknown):SourcePolicy|null {
  if(!v||typeof v!=='object'||Array.isArray(v))return null
  const r=v as Record<string,unknown>
  if(Object.keys(r).some(k=>!['origin','path','pathPrefix','methods','credentials','headers','queryFields','bodyFields','imageOnly','imageReferer'].includes(k)))return null
  if(typeof r.origin!=='string')return null
  try{const u=new URL(r.origin);if(!['http:','https:'].includes(u.protocol)||u.origin!==r.origin||u.username||u.password)return null}catch{return null}
  if((r.path===undefined)===(r.pathPrefix===undefined)|| (r.path!==undefined&&!validPath(r.path))|| (r.pathPrefix!==undefined&&!validPath(r.pathPrefix)))return null
  if(!Array.isArray(r.methods)||!r.methods.length||r.methods.some(m=>m!=='GET'&&m!=='POST'))return null
  if(r.credentials!==undefined&&typeof r.credentials!=='boolean'||r.credentials&& !r.origin.startsWith('https:'))return null
  const headers=fields(r.headers),queryFields=fields(r.queryFields),bodyFields=fields(r.bodyFields)
  if(!headers||!queryFields||!bodyFields)return null
  if(r.imageOnly!==undefined&&typeof r.imageOnly!=='boolean')return null
  let imageReferer: string|undefined
  if(r.imageOnly){
    const u=parsePublicHttpUrl(r.origin)
    if(!u||u.protocol!=='https:'||u.port||r.credentials===true||r.methods.length!==1||r.methods[0]!=='GET'||
       headers.length||bodyFields.length||queryFields.some(k=>!/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(k)||credentialName.test(k)))return null
    if(r.imageReferer!==undefined){
      if(typeof r.imageReferer!=='string'||r.imageReferer.length>500)return null
      const ref=parsePublicHttpUrl(r.imageReferer)
      if(!ref||ref.protocol!=='https:'||ref.port||ref.search||ref.hash||marker.test(ref.href))return null
      imageReferer=ref.href
    }
  }else if(r.imageReferer!==undefined)return null
  return {origin:r.origin,path:r.path as string|undefined,pathPrefix:r.pathPrefix as string|undefined,methods:r.methods as Method[],credentials:r.credentials===true,explicit:true,...(r.imageOnly?{imageOnly:true,imageReferer}:{}),headers:headers.map(h=>h.toLowerCase()),queryFields,bodyFields}
}
function rules(env:Bindings,scope:Scope):SourcePolicy[]|null {
  if(!env.SOURCE_PROXY_POLICIES)return null
  try{
    const data=JSON.parse(env.SOURCE_PROXY_POLICIES)
    if(!data||typeof data!=='object'||Array.isArray(data))return []
    const list=data[scope.kind+':'+scope.id]
    if(list===undefined)return null
    if(!Array.isArray(list)||!list.length||list.length>64)return []
    const parsed=list.map(parseRule)
    if(parsed.some(p=>!p))return []
    const policies=parsed as SourcePolicy[]
    // An explicitly dedicated image origin must not silently fall back to a
    // generic GET/POST rule for the same source/origin.
    const imageOrigins=new Set(policies.filter(p=>p.imageOnly).map(p=>p.origin))
    if(policies.some(p=>!p.imageOnly&&imageOrigins.has(p.origin)))return []
    return policies
  }catch{return []}
}
export function sourcePolicyOrigins(env:Bindings,kind:Scope['kind'],id:number):Set<string>{
  return new Set((rules(env,{kind,id})||[]).map(r=>r.origin))
}
export function selectSourcePolicy(env:Bindings,scope:Scope,url:URL,method:Method):SourcePolicy|null{
  const list=rules(env,scope)
  if(list===null)return method==='GET'?{origin:url.origin,path:url.pathname,methods:['GET'],credentials:false,explicit:false,headers:[],queryFields:[],bodyFields:[]}:null
  if(!validPath(url.pathname))return null
  return list.filter(r=>{
    if(r.origin!==url.origin||!r.methods.includes(method))return false
    if(r.path!==undefined)return r.path===url.pathname
    const prefix=r.pathPrefix!.replace(/\/$/,'')||'/'
    return prefix==='/'||url.pathname===prefix||url.pathname.startsWith(prefix+'/')
  }).sort((a,b)=>(b.path?.length??b.pathPrefix!.length)-(a.path?.length??a.pathPrefix!.length)||Number(b.path!==undefined)-Number(a.path!==undefined))[0]??null
}
export function allowsRequestFields(policy:SourcePolicy,url:URL,headers:Headers,body?:string):boolean{
  if(marker.test(url.pathname)||marker.test(url.hash))return false
  if(policy.imageOnly){
    if(body!==undefined||url.origin!==policy.origin||url.hash||url.username||url.password)return false
    const seen=new Set<string>()
    for(const [k,v] of url.searchParams){
      if(seen.has(k)||!policy.queryFields.includes(k)||marker.test(v)||!/^[A-Za-z0-9_-]{1,32}$/.test(v))return false
      seen.add(k)
    }
    for(const [k,v] of headers.entries())if(!imageHeaders.has(k.toLowerCase())||marker.test(v))return false
    return (headers.get('referer')??'')===(policy.imageReferer??'')
  }
  for(const [k,v] of url.searchParams)if(marker.test(k)||policy.credentials&&!policy.queryFields.includes(k)||marker.test(v)&&(!policy.credentials||!policy.queryFields.includes(k)))return false
  for(const [k,v] of headers.entries()){
    const allowed=policy.headers.includes(k.toLowerCase())
    if(!policy.credentials&&authHeaders.has(k.toLowerCase())||!publicHeaders.has(k.toLowerCase())&&!allowed||marker.test(v)&&(!policy.credentials||!allowed))return false
  }
  if(!body)return true
  if(!policy.credentials)return !marker.test(body)
  const ct=headers.get('content-type')||''
  try{
    if(/application\/x-www-form-urlencoded/i.test(ct))return [...new URLSearchParams(body)].every(([k])=>!marker.test(k)&&policy.bodyFields.includes(k))
    if(/json/i.test(ct)){
      const obj=JSON.parse(body)
      return !!obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.entries(obj).every(([k,v])=>!marker.test(k)&&policy.bodyFields.includes(k)&&(!marker.test(JSON.stringify(v))||typeof v==='string'))
    }
  }catch{return false}
  return false
}
