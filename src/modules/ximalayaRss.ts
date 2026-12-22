// DRAFT, deliberately not mounted in src/index.ts or enabled in site config.
// Official Apple public podcast discovery + Ximalaya publisher RSS only.
// Never fetch, proxy, cache or rewrite an audio enclosure URL on the server.
import { Hono } from 'hono'
import { Parser } from 'htmlparser2'
import { fetchWithTimeout, readBoundedBody } from '../lib/net'
import type { Bindings } from '../lib/types'
import { retryDeadline } from '../lib/musicCooldown'

const APPLE = 'https://itunes.apple.com'
const XM = 'https://www.ximalaya.com'
const AUDIO = 'https://jt.ximalaya.com'
const CDN = 'https://podcast.xmcdn.com'
const MAX_FEED = 128 * 1024
const MAX_ITEMS = 80
const MAX_CATALOG = 128 * 1024
const DIGITS = /^\d{1,15}$/
const GATED = /付费|付費|收费|收費|會員|会员|限免|试听|試聽|试读|試讀|试看|試看|解锁|解鎖|訂閱後|订阅后|\bVIP\b|subscriber[ -]?only|paid[ -]?only|preview[ -]?only/i
const PUBLIC_TYPES = new Set(['audio/mpeg','audio/mp3','audio/x-m4a','audio/mp4','audio/m4a'])

class CatalogError extends Error {
  readonly code: 'bad_request'|'rate_limited'|'unavailable'|'not_found'|'empty'
  constructor(code: CatalogError['code'], message:string) {
    super(message)
    this.code=code
  }
}
function unavailable(message='公开播客源暂时不可用') { return new CatalogError('unavailable',message) }
function clean(value:unknown,max:number) {
  return typeof value==='string' ? value.replace(/<[^>]*>/g,' ').replace(/[\x00-\x1f\x7f]/g,' ').replace(/\s+/g,' ').trim().slice(0,max) : ''
}
function url(raw:unknown) {
  if(typeof raw!=='string'||raw.length>4096||/[\x00-\x20\x7f]/.test(raw))return null
  try {
    const u=new URL(raw)
    return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!u.hash?u:null
  }catch{return null}
}
function feedId(raw:unknown):string {
  const u=url(raw)
  if(!u||u.origin!==XM||u.search)return ''
  return /^\/album\/(\d{1,15})\.xml$/.exec(u.pathname)?.[1]??''
}
function appleLink(id:string) {return 'https://podcasts.apple.com/cn/podcast/id'+id}
function officialLink(id:string) {return XM+'/album/'+id}
function artwork(raw:unknown) {
  const u=url(raw)
  return u&&u.origin==='https://fdfs.xmcdn.com'&&!u.search&&/\.(?:jpe?g|png|webp)$/i.test(u.pathname)?u.href:''
}
function isBlocked(value:unknown) {return /^(?:yes|true|1)$/i.test(String(value??'').trim())}

export type XimalayaPodcast = {id:string;appleId:string;albumId:string;title:string;artist:string;artwork:string;providerUrl:string;appleUrl:string}
type CatalogEntry = XimalayaPodcast & {feedUrl:string}
export type XimalayaTrack = {id:string;trackId:string;albumId:string;appleId:string;title:string;artist:string;artwork:string;duration:number;providerUrl:string}
type InternalTrack = XimalayaTrack & {enclosure:string}
type Album = {albumItem:XimalayaPodcast;musicList:InternalTrack[];isEnd:true;total:number}

export function parseAppleCatalog(payload:unknown, lookup?:string):CatalogEntry[] {
  const rows=(payload as {results?:unknown}|null)?.results
  if(!Array.isArray(rows))throw unavailable('播客目录返回格式无效')
  const seen=new Set<string>(), result:CatalogEntry[]=[]
  for(const raw of rows.slice(0,25)){
    if(!raw||typeof raw!=='object'||raw.kind!=='podcast'||raw.wrapperType!=='track'||
      raw.collectionPrice!==0||raw.trackPrice!==0||raw.collectionExplicitness==='explicit'||raw.trackExplicitness==='explicit')continue
    const appleId=typeof raw.collectionId==='number'&&Number.isSafeInteger(raw.collectionId)?String(raw.collectionId):''
    const albumId=feedId(raw.feedUrl)
    const title=clean(raw.collectionName,200), artist=clean(raw.artistName,100)
    if(!DIGITS.test(appleId)||!albumId||!title||GATED.test(title)||seen.has(appleId)||lookup&&appleId!==lookup)continue
    seen.add(appleId)
    result.push({id:'xmly_rss_'+appleId,appleId,albumId,title,artist,artwork:'',
      providerUrl:officialLink(albumId),appleUrl:appleLink(appleId),feedUrl:XM+'/album/'+albumId+'.xml'})
  }
  return result
}

/** Validate the publisher's original public enclosure, including its nested
 * official CDN redirect destination, without extracting/using that destination. */
export function publicEnclosure(raw:unknown, type:unknown, length:unknown, albumId:string, trackId:string):string {
  const u=url(raw)
  if(!u||u.origin!==AUDIO||!/^\/{1,2}[A-Za-z0-9_-]{5,128}(?:\.mp3)?\.(?:mp3|m4a)$/i.test(u.pathname)||
      typeof type!=='string'||!PUBLIC_TYPES.has(type.toLowerCase())||!/^\d{1,12}$/.test(String(length))||Number(length)<=0)return ''
  const keys=[...u.searchParams.keys()]
  if(keys.length!==5||new Set(keys).size!==5||keys.some(k=>!['channel','album_id','track_id','uid','jt'].includes(k )))return ''
  if(u.searchParams.get('channel')!=='rss'||u.searchParams.get('album_id')!==albumId||
     u.searchParams.get('track_id')!==trackId||!DIGITS.test(u.searchParams.get('uid')||''))return ''
  const downstream=url(u.searchParams.get('jt'))
  if(!downstream||downstream.origin!==CDN||downstream.search||!/^\/storages\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)+\.(?:mp3|m4a)$/i.test(downstream.pathname))return ''
  // Do not reconstruct, strip tracking, bypass the published redirect, or alter any parameter.
  return raw as string
}

type Fields={ title?:string; description?:string; link?:string; guid?:string; author?:string; block?:string; explicit?:string; duration?:string; episodeType?:string; image?:string; enclosure?:{url?:string;type?:string;length?:string} }
const tagFields:Record<string,keyof Fields>={
  title:'title',description:'description',link:'link',guid:'guid','itunes:author':'author',
  'itunes:block':'block','itunes:explicit':'explicit','itunes:duration':'duration','itunes:episodeType':'episodeType',
}
function seconds(value:unknown) {
  if(typeof value!=='string'||!/^(?:\d{1,3}:){0,2}\d{1,5}$/.test(value.trim()))return 0
  const n=value.trim().split(':').reduce((sum,p)=>sum*60+Number(p),0)
  return n>0&&n<=86400?n:0
}
export function parseXimalayaRss(xml:string, entry:CatalogEntry):Album {
  if(!xml||/<!DOCTYPE|<!ENTITY/i.test(xml))throw unavailable('播客 RSS 格式无效')
  if(new TextEncoder().encode(xml).byteLength>MAX_FEED)throw unavailable('播客 RSS 超出免费版目录上限')
  const stack:string[]=[], channel:Fields={}, items:Fields[]=[]
  let current:Fields|null=null, tags=0, roots=0, channels=0
  const parser=new Parser({
    onopentag(name,attrs){
      stack.push(name)
      if(++tags>30000||stack.length>32)throw unavailable('播客 RSS 过大')
      if(stack.length===1){if(name!=='rss'||attrs.version!=='2.0'||++roots!==1)throw unavailable('播客 RSS 格式无效')}
      if(stack.length===2){if(name==='channel'){if(++channels!==1)throw unavailable('播客 RSS 格式无效')}}
      if(stack[0]!=='rss'||stack[1]!=='channel')return
      if(stack.length===3&&name==='item'){
        if(items.length>=MAX_ITEMS)throw unavailable('播客节目数量超限')
        current={};return
      }
      if(stack.length===3&&name==='itunes:image')channel.image=attrs.href
      if(stack.length===4&&current&&stack[2]==='item'){
        if(name==='itunes:image')current.image=attrs.href
        if(name==='enclosure'){
          if(current.enclosure)throw unavailable('节目音频格式无效')
          current.enclosure={url:attrs.url,type:attrs.type,length:attrs.length}
        }
      }
    },
    ontext(text){
      if(stack[0]!=='rss'||stack[1]!=='channel')return
      const item=stack[2]==='item'
      const field=tagFields[stack[item?3:2]||'']
      const target=item?current:channel
      if(!target||!field||field==='enclosure'||field==='image')return
      const value=String(target[field]??'')+text
      if(value.length>32768)throw unavailable('播客字段过长')
      target[field]=value
    },
    onclosetag(name){
      if(stack.pop()!==name)throw unavailable('播客 RSS 格式无效')
      if(name==='item'&&current&&stack.length===2){items.push(current);current=null}
    },
    onerror(){throw unavailable('播客 RSS 格式无效')},
  },{xmlMode:true,decodeEntities:true})
  try{parser.end(xml)}catch(e){if(e instanceof CatalogError)throw e;throw unavailable('播客 RSS 格式无效')}
  const title=clean(channel.title,200)
  if(roots!==1||channels!==1||!title||channel.link?.trim()!==officialLink(entry.albumId)||
     isBlocked(channel.block)||isBlocked(channel.explicit)||GATED.test((channel.title||'')+' '+(channel.description||'')))throw unavailable('该播客未确认公开免费')
  const artist=clean(channel.author,100)||entry.artist
  const albumArtwork=artwork(channel.image)
  const seen=new Set<string>(), output:InternalTrack[]=[]
  for(const it of items){
    if(isBlocked(it.block)||isBlocked(it.explicit)||it.episodeType&&it.episodeType.trim().toLowerCase()!=='full'||
       GATED.test((it.title||'')+' '+(it.description||'')))continue
    const trackId=/^xmly_track_(\d{1,15})$/.exec(it.guid?.trim()||'')?.[1]
    const itemTitle=clean(it.title,240), duration=seconds(it.duration)
    if(!trackId||!itemTitle||seen.has(trackId)||it.link?.trim()!==XM+'/sound/'+trackId||!duration)continue
    const enclosure=publicEnclosure(it.enclosure?.url,it.enclosure?.type,it.enclosure?.length,entry.albumId,trackId)
    if(!enclosure)continue
    seen.add(trackId)
    output.push({id:'xmly_rss_track_'+trackId,trackId,appleId:entry.appleId,albumId:entry.id,title:itemTitle,artist,
      artwork:artwork(it.image)||albumArtwork,duration,providerUrl:XM+'/sound/'+trackId,enclosure})
  }
  if(!output.length)throw new CatalogError('empty','此播客暂无确认公开的完整节目')
  const {feedUrl,...publicEntry}=entry
  // RSS publishes latest-first by default; sequential audiobook narration reads oldest-first.
  const musicList=output.reverse()
  return {albumItem:{...publicEntry,title,artist,artwork:albumArtwork},musicList,isEnd:true,total:musicList.length}
}

const cooldowns=new Map<string,number>()
function rejectStatus(response:Response, target:URL) {
  void response.body?.cancel().catch(()=>undefined)
  if(response.status===429){
    cooldowns.set(target.origin,Math.max(cooldowns.get(target.origin)||0,retryDeadline(response.headers.get('Retry-After'))))
    throw new CatalogError('rate_limited','公开播客目录暂时限流，请稍后重试')
  }
  throw unavailable()
}
async function fetchText(target:URL,max:number,type:'json'|'xml') {
  // Only fixed official endpoints are constructed below. No follow, no auth,
  // no user-provided URL, no retries on provider denial or timeout.
  if((cooldowns.get(target.origin)||0)>Date.now())throw new CatalogError('rate_limited','公开播客目录暂时限流，请稍后重试')
  const r=await fetchWithTimeout(target,{method:'GET',headers:{Accept:type==='json'?'application/json':'application/rss+xml,application/xml,text/xml'},redirect:'manual'},8000)
  if(!r.ok)rejectStatus(r,target)
  const ct=(r.headers.get('Content-Type')||'').toLowerCase()
  if(type==='json'&&!/json|text\/plain/.test(ct)||type==='xml'&&!/xml/.test(ct))rejectStatus(r,target)
  try{return new TextDecoder().decode(await readBoundedBody(r,max,10000))}
  catch{throw unavailable(type==='xml'?'播客 RSS 过大或响应超时':'播客目录响应过大或超时')}
}
type CacheEntry<T>={data:T;expires:number}
// A bounded, short per-isolate metadata cache only; no persistent writes, no
// audio bodies and no client-side media URL cache.
const catalogCache=new Map<string,CacheEntry<CatalogEntry>>()
const searchCache=new Map<string,CacheEntry<XimalayaPodcast[]>>()
const albumCache=new Map<string,CacheEntry<Album>>()
const pending=new Map<string,Promise<Album>>()
function remember<T>(cache:Map<string,CacheEntry<T>>,key:string,data:T,limit:number) {
  const now=Date.now()
  for(const [id,value] of cache)if(value.expires<=now)cache.delete(id)
  if(cache.size>=limit&&!cache.has(key)){const first=cache.keys().next().value;if(first!==undefined)cache.delete(first)}
  cache.set(key,{data,expires:now+120000})
}
export async function searchXimalayaPodcasts(term:unknown):Promise<XimalayaPodcast[]> {
  if(typeof term!=='string'||!term.trim()||term.trim().length>80||/[\x00-\x1f\x7f]/.test(term))throw new CatalogError('bad_request','请输入有效的书名')
  const query=term.trim()
  const hit=searchCache.get(query)
  if(hit&&hit.expires>Date.now())return hit.data
  const u=new URL('/search',APPLE)
  u.search=new URLSearchParams({term:query,country:'CN',media:'podcast',entity:'podcast',limit:'15'}).toString()
  const rows=parseAppleCatalog(JSON.parse(await fetchText(u,MAX_CATALOG,'json')))
  for(const row of rows)remember(catalogCache,row.appleId,row,64)
  const result=rows.map(({feedUrl,...entry})=>entry)
  remember(searchCache,query,result,32)
  return result
}
async function loadCatalog(appleId:string):Promise<CatalogEntry>{
  const hit=catalogCache.get(appleId)
  if(hit&&hit.expires>Date.now())return hit.data
  const u=new URL('/lookup',APPLE)
  u.search=new URLSearchParams({id:appleId,country:'CN',entity:'podcast'}).toString()
  const row=parseAppleCatalog(JSON.parse(await fetchText(u,MAX_CATALOG,'json')),appleId)[0]
  if(!row)throw new CatalogError('not_found','未找到公开的喜马拉雅播客')
  remember(catalogCache,appleId,row,64)
  return row
}
async function loadXimalayaPodcast(appleId:string):Promise<Album> {
  if(!DIGITS.test(appleId))throw new CatalogError('bad_request','播客标识无效')
  const hit=albumCache.get(appleId)
  if(hit&&hit.expires>Date.now())return hit.data
  const waiting=pending.get(appleId)
  if(waiting)return waiting
  if(pending.size>=8)throw new CatalogError('rate_limited','公开播客目录繁忙，请稍后重试')
  const task=(async()=>{
    const entry=await loadCatalog(appleId)
    const xml=await fetchText(new URL(entry.feedUrl),MAX_FEED,'xml')
    const data=parseXimalayaRss(xml,entry)
    remember(albumCache,appleId,data,8)
    return data
  })().finally(()=>pending.delete(appleId))
  pending.set(appleId,task)
  return task
}
export async function ximalayaPodcastDetails(appleId:string){
  const album=await loadXimalayaPodcast(appleId)
  return {...album,musicList:album.musicList.map(({enclosure,...track})=>track)}
}
export async function ximalayaPodcastMedia(appleId:string,trackId:string){
  if(!DIGITS.test(trackId))throw new CatalogError('bad_request','节目编号无效')
  const album=await loadXimalayaPodcast(appleId)
  const track=album.musicList.find(t=>t.trackId===trackId)
  if(!track)throw new CatalogError('not_found','未找到公开节目')
  return {url:track.enclosure,providerUrl:track.providerUrl}
}

// Optional mount only after a real public audio playback acceptance succeeds.
// This module alone does not expose any production API or enable a source.
const ximalayaRss=new Hono<{Bindings:Bindings}>()
ximalayaRss.onError((error,c)=>{
  const code=error instanceof CatalogError?error.code:'unavailable'
  const message=error instanceof CatalogError?error.message:'公开播客源暂时不可用'
  const status=code==='bad_request'?400:code==='rate_limited'?429:code==='not_found'||code==='empty'?404:502
  c.header('Cache-Control','no-store')
  return c.json({code,error:message},status)
})
ximalayaRss.use('*',async(c,next)=>{await next();c.header('Cache-Control','no-store');c.header('X-Content-Type-Options','nosniff')})
ximalayaRss.get('/search',async c=>c.json({data:await searchXimalayaPodcasts(c.req.query('q')),isEnd:true}))
ximalayaRss.get('/album/:appleId',async c=>c.json(await ximalayaPodcastDetails(c.req.param('appleId'))))
ximalayaRss.get('/media/:appleId/:trackId',async c=>c.json(await ximalayaPodcastMedia(c.req.param('appleId'),c.req.param('trackId'))))
export default ximalayaRss
