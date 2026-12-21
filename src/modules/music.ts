import { Hono } from 'hono'
import type { Bindings } from '../lib/types'
import { requireAdmin } from '../lib/auth'
import { parsePublicHttpUrl } from '../lib/net'
import { invalidate } from '../lib/cache'
import { readSiteConfig } from '../lib/site'
import { musicCatalog, type Plugin, catalog, listeningCharts } from './musicCatalog'

const music = new Hono<{ Bindings: Bindings }>()
const paths = new Set([
  'search.kuwo.cn/r.s',
  'nmobi.kuwo.cn/mobi.s',
  'kbangserver.kuwo.cn/ksong.s',
  'nplserver.kuwo.cn/pl.svc',
  'wapi.kuwo.cn/openapi/v1/www/lyric/getlyric',
  'm.kuwo.cn/newh5/singles/songinfoandlrc',
  'wapi.kuwo.cn/api/pc/bang/list',
  'wapi.kuwo.cn/api/pc/classify/playlist/getRcmPlayList',
  'c.y.qq.com/splcloud/fcgi-bin/fcg_get_diss_by_tag.fcg',
  'c.y.qq.com/v8/fcg-bin/fcg_v8_playlist_cp.fcg',
  'app.u.nf.migu.cn/bmw/rank/rank-index/v2.0',
  'app.c.nf.migu.cn/bmw/rank/rank-info/v1.0',
  'app.c.nf.migu.cn/pc/v1.0/template/musiclistplaza-listbytag/release',
  'app.c.nf.migu.cn/MIGUM3.0/resource/playlist/song/v2.0',
  'c.musicapp.migu.cn/MIGUM3.0/resource/playlist/v2.0',
  'songsearch.kugou.com/song_search_v2',
  'm.kugou.com/app/i/getSongInfo.php',
  'lyrics.kugou.com/search',
  'lyrics.kugou.com/download',
  'api-vehicle.volcengine.com/v2/search/type',
  'beta-luna.douyin.com/luna/h5/seo_track',
  'jadeite.migu.cn/music_search/v3/search/searchAll',
  'app.c.nf.migu.cn/MIGUM2.0/v2.0/content/listen-url',
  'app.c.nf.migu.cn/resource/song/by-contentids/v2.0',
])

export function allowed(url: URL, method: string, body: string) {
  if (url.username || url.password || url.port || url.hash || url.href.length > 4096) return false
  const key = url.hostname + url.pathname
  // The plugin's legacy Kugou public catalog has HTTP-only endpoints. No user headers or credentials.
  if (url.protocol === 'http:') {
    if (method !== 'GET' || body) return false
    if (key === 'mobilecdnbj.kugou.com/api/v3/rank/list')
      return url.search === '?version=9108&plat=0&area_code=1&with_res_tag=0&pagesize=100&page=1'
    if (key === 'mobilecdnbj.kugou.com/api/v3/rank/song')
      return /^\?[a-z_0-9=&]+$/.test(url.search) && /^\d+$/.test(url.searchParams.get('rankid') || '')
    if (key === 'www2.kugou.kugou.com/yueku/v9/special/getSpecial')
      return url.search === '?is_ajax=1&cdn=cdn&t=5&c=&p=1'
    return !url.search && /^www2\.kugou\.kugou\.com\/yueku\/v9\/special\/single\/\d+-5-9999\.html$/.test(key)
  }
  if (url.protocol !== 'https:') return false
  if (method === 'GET' && !body) {
    if (key === 'u.y.qq.com/cgi-bin/musicu.fcg') {
      try {
        const values = url.searchParams.getAll('data')
        if (values.length !== 1) return false
        const data = JSON.parse(values[0])
        const op = data.topList || data.detail
        return (
          Object.keys(data).length === 2 &&
          !!data.comm &&
          !data.comm.module &&
          !data.comm.method &&
          op?.module === 'musicToplist.ToplistInfoServer' &&
          op.method === (data.topList ? 'GetAll' : 'GetDetail')
        )
      } catch {
        return false
      }
    }
    return paths.has(key) || /^api5-lq\.qishui\.com\/luna\/charts\/\d+$/.test(key)
  }
  if (method === 'POST' && url.search === '?charge=0') {
    if (key === 'api5-lq.qishui.com/luna/discover/mix')
      return (
        body ===
        '{"block_type":"discover_playlist_mix","feed_discover_extra":{},"latest_douyin_liked_playlist_show_ts":0,"sub_channel_id":0}'
      )
    return key === 'api5-lq.qishui.com/luna/playlist/detail' && /^\{"playlist_id":"\d+"\}$/.test(body)
  }
  if (method !== 'POST' || url.search || body.length > 16384) return false
  if (key === 'moro.cn.mt/api/kwting' && body.startsWith('{"action":"sheetsByTag",')) {
    const match = /,"page":([1-9]|[1-4][0-9]|50)\}$/.exec(body)
    if (!match) return false
    const page = Number(match[1])
    return listeningCharts.some(({ id }) =>
      body === JSON.stringify({ action: 'sheetsByTag', tagId: id, page }),
    )
  }
  if (key === 'gateway.kugou.com/v3/album_audio/audio') {
    try {
      const value = JSON.parse(body)
      return Array.isArray(value.data) && value.data.length <= 100 && value.appid === 1005
    } catch {
      return false
    }
  }
  if (key.startsWith('moro.cn.mt/api/')) {
    return (
      catalog.some((p) => key === 'moro.cn.mt/api/' + (p.id === 'qq' ? 'tx' : p.id)) &&
      /^\{"action":"(?:open|plan)"\}$/.test(body)
    )
  }
  if (key === 'u.y.qq.com/cgi-bin/musicu.fcg') {
    try {
      const data = JSON.parse(body)
      return (
        Object.keys(data).length === 1 &&
        data.req_1?.module === 'music.search.SearchCgiService' &&
        data.req_1.method === 'DoSearchForQQMusicDesktop'
      )
    } catch {
      return false
    }
  }
  return (
    [
      'interface3.music.163.com/eapi/toplist/detail/v2',
      'interface3.music.163.com/eapi/playlist/list',
      'interface3.music.163.com/eapi/v6/playlist/detail',
      'interface3.music.163.com/eapi/v3/song/detail',
      'interface3.music.163.com/eapi/cloudsearch/pc',
      'interface3.music.163.com/eapi/song/lyric/v1',
      'interface3.music.163.com/eapi/song/enhance/player/url/v1',
    ].includes(key) && /^params=[\da-f]+$/i.test(body)
  )
}

async function limited(stream: ReadableStream | null, limit: number) {
  if (!stream) throw Error()
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let result = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) return result + decoder.decode()
    limit -= value.byteLength
    if (limit < 0) {
      await reader.cancel()
      throw Error()
    }
    result += decoder.decode(value, { stream: true })
  }
}

const admin = new Hono<{Bindings: Bindings}>()
admin.use('*',requireAdmin())
async function remoteText(raw:string,limit:number){
  const url=parsePublicHttpUrl(raw)
  if(!url||url.protocol!=='https:'||url.port)throw Error('请输入公开 HTTPS 地址')
  const res=await fetch(url.href,{redirect:'error',signal:AbortSignal.timeout(10000)})
  if(!res.ok)throw Error('下载失败')
  return limited(res.body,limit)
}
admin.post('/subscription',async c=>{
  try{
    const {url}=await c.req.json()
    const feed=JSON.parse(await remoteText(url,500000))
    const entries=Array.isArray(feed)?feed:feed.plugins??feed.data
    if(!Array.isArray(entries))throw Error()
    const base=new URL(feed.baseUrl||url,url)
    const items=entries.slice(0,100).flatMap(entry=>{
      try{
        const raw=typeof entry==='string'?entry:entry.url||entry.file||entry.srcUrl
        if(!raw)return []
        const link=parsePublicHttpUrl(new URL(raw,base).href)
        if(link?.protocol!=='https:'||link.port)return []
        const id=link.pathname.split('/').pop()!.replace(/\.js$/i,'').toLowerCase()
        return [{id,name:entry.name||entry.platform||id,url:link.href}]
      }catch{return []}
    })
    return c.json({items})
  }catch{return c.json({error:'无法读取订阅，请检查 JSON 地址及格式'},400)}
})

async function manifest(env:Bindings){
  const cfg=await readSiteConfig(env.DB,['music_plugins','music_sources','music_default'])
  return {cfg,items:musicCatalog(cfg.music_plugins),enabled:new Set(cfg.music_sources?.split(',')??catalog.map(p=>p.id))}
}
async function saveManifest(env:Bindings,items:Plugin[],enabled:Set<string>,preferred:string,changes:D1PreparedStatement[]){
  // Only installations using imported plugins or credentials need this table.
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS music_source_data (id TEXT PRIMARY KEY, script TEXT, login TEXT)').run()
  const all=musicCatalog(JSON.stringify(items.filter(p=>p.custom||p.authHost)))
  const ids=all.filter(p=>enabled.has(p.id)).map(p=>p.id)
  const values={music_plugins:JSON.stringify(items.filter(p=>p.custom||p.authHost)),
    music_sources:ids.join(','),music_default:ids.includes(preferred)?preferred:''}
  await env.DB.batch([...changes,...Object.entries(values).map(([key,value])=>env.DB.prepare(
    'INSERT INTO site_config (key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at'
  ).bind(key,value,Math.floor(Date.now()/1000)))])
  await invalidate(env,'site-config')
}
admin.put('/sources/:id',async c=>{
  const id=c.req.param('id')
  if(!/^[a-z0-9_-]{1,48}$/.test(id))return c.json({error:'标识仅支持小写字母、数字、下划线和短横线'},400)
  const changes:D1PreparedStatement[]=[]
  const input=await c.req.json().catch(()=>null)
  if(!input)return c.json({error:'参数无效'},400)
  const {items,enabled,cfg}=await manifest(c.env)
  const old=items.find(x=>x.id===id)
  let item=old
  if(input.script||input.url){
    let script=''
    try{script=String(input.script||await remoteText(input.url,350000))}catch{return c.json({error:'插件下载失败'},400)}
    const bytes=new TextEncoder().encode(script)
    if(bytes.length>350000||!/(module\s*(?:\.|\[)|exports\s*[.\[])/.test(script)||/^\s*</.test(script))
      return c.json({error:'请使用不超过 350 KB 的 MusicFree CommonJS 插件'},400)
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('')
    if(old?.hash===hash&&old.custom)return c.json({ok:true,unchanged:true})
    changes.push(c.env.DB.prepare('INSERT OR REPLACE INTO music_source_data (id,script) VALUES (?,?)').bind(id,script))
    item={id,name:String(input.name||id).trim().slice(0,48),hash,custom:true}
    if(!old)enabled.add(id)
  }else if(old&&input.login!==undefined){
    if(input.login===null){
      changes.push(c.env.DB.prepare('UPDATE music_source_data SET login=NULL WHERE id=?').bind(id))
      delete old.authHost
    }else{
      const {host,cookie,token}=input.login
      const url=parsePublicHttpUrl('https://'+host)
      if(!url||url.hostname!==host||!(cookie||token)||[cookie,token].some(v=>typeof v!=='string'||v.length>4096||/[^ -~]/.test(v)))
        return c.json({error:'请填写完整接口域名与有效 Cookie 或令牌'},400)
      changes.push(c.env.DB.prepare('INSERT INTO music_source_data (id,login) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET login=excluded.login')
        .bind(id,JSON.stringify({host,cookie,token,hash:old.hash})))
      old.authHost=host
    }
  }else return c.json({error:'缺少插件或登录配置'},400)
  await saveManifest(c.env,[...items.filter(x=>x.id!==id),item!],enabled,cfg.music_default,changes)
  return c.json({ok:true})
})
admin.delete('/sources/:id',async c=>{
  const id=c.req.param('id')
  const {items,enabled,cfg}=await manifest(c.env)
  const old=items.find(x=>x.id===id)
  if(!old?.custom)return c.json({error:'内置源可停用'},400)
  if(!catalog.some(x=>x.id===id))enabled.delete(id)
  await saveManifest(c.env,items.filter(x=>x!==old),enabled,cfg.music_default,[
    c.env.DB.prepare('DELETE FROM music_source_data WHERE id=?').bind(id)
  ])
  return c.json({ok:true})
})
music.route('/admin',admin)

// Always serve third-party script as inert data; the client checks the pinned digest before use.
music.get('/plugin/:id', async (c) => {
  const hash=c.req.query('v')
  if(hash&&/^[a-f0-9]{64}$/.test(hash)&&(c.req.query('custom')==='1'||!catalog.some(x=>x.id===c.req.param('id')&&x.hash===hash))){
    const {items,enabled}=await manifest(c.env)
    if(!items.some(x=>x.custom&&x.id===c.req.param('id')&&x.hash===hash&&enabled.has(x.id)))return c.notFound()
    const script=await c.env.DB.prepare('SELECT script FROM music_source_data WHERE id=?').bind(c.req.param('id')).first<string>('script')
    if(!script)return c.json({error:'音源同步中，请稍后重试'},503)
    return c.text(script,200,{'X-Content-Type-Options':'nosniff','Cache-Control':'public,max-age=86400'})
  }
  const item = catalog.find((x) => x.id === c.req.param('id'))
  if (!item) return c.notFound()
  try {
    const res = await fetch('https://moro.cn.mt/plugins/' + item.id + '.js', {
      redirect: 'manual',
      signal: AbortSignal.timeout(9000),
      cf: { cacheTtl: 3600, cacheEverything: true },
    })
    if (res.ok)
      return c.body(await limited(res.body, 350000), 200, {
        'Content-Type': 'text/plain; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'public, max-age=86400',
      })
    c.header('X-Music-Status', String(res.status))
  } catch (e) {
    c.header('X-Music-Status', e instanceof TypeError ? 'network' : 'unavailable')
  }
  return c.json({ error: '插件下载失败' }, 502)
})

music.post('/request', async (c) => {
  if (
    !c.req.header('content-type')?.startsWith('application/json') ||
    (c.req.header('origin') && c.req.header('origin') !== new URL(c.req.url).origin)
  )
    return c.body(null, 403)
  let input, url
  try {
    input = JSON.parse(await limited(c.req.raw.body, 24576))
    url = new URL(input.url)
    if (typeof input.body !== 'string' || !allowed(url, input.method, input.body)) return c.body(null, 403)
  } catch {
    return c.body(null, 400)
  }

  const headers = new Headers({ 'User-Agent': 'Mozilla/5.0' })
  for (const [k, v] of Object.entries(url.protocol === 'https:' ? input.headers || {} : {})) {
    if (
      /^(x-ts|x-sig|uiversion|deviceid|timestamp|sign|channel|kg-rc|kg-thash|user-agent)$/i.test(k) &&
      /^[\x20-\x7e]{1,300}$/.test(String(v))
    )
      headers.set(k, String(v))
  }
  // Credentials are injected only for an existing allowed endpoint, never exposed to plugin code.
  if(input.loginId && /^[a-z0-9_-]{1,48}$/.test(input.loginId) && url.protocol==='https:'&&!url.port){
    const {items,enabled}=await manifest(c.env)
    if(!enabled.has(input.loginId)||!items.some(p=>p.id===input.loginId&&p.hash===input.hash&&p.authHost===url.hostname))return c.body(null,403)
    const login=JSON.parse(await c.env.DB.prepare('SELECT login FROM music_source_data WHERE id=?').bind(input.loginId).first<string>('login')||'null')
    if(login?.host===url.hostname&&login.hash===input.hash){
      if(login.cookie)headers.set('Cookie',login.cookie)
      if(login.token)headers.set('Authorization',/^Bearer /i.test(login.token)?login.token:'Bearer '+login.token)
    }
  }
  if (url.hostname.endsWith('.kuwo.cn')) headers.set('Referer', 'https://www.kuwo.cn/')
  if (url.hostname === 'gateway.kugou.com') headers.set('x-router', 'kmr.service.kugou.com')
  if (url.hostname === 'u.y.qq.com' || url.hostname === 'c.y.qq.com')
    headers.set('Referer', 'https://y.qq.com/')
  if (input.method === 'POST')
    headers.set(
      'Content-Type',
      url.hostname.endsWith('.163.com') ? 'application/x-www-form-urlencoded' : 'application/json',
    )
  try {
    const r = await fetch(url, {
      method: input.method,
      headers,
      body: input.body || undefined,
      signal: AbortSignal.timeout(9000),
      redirect: 'manual',
    })
    if (r.ok)
      return c.text(await limited(r.body, 1200000), 200, {
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      })
    c.header('X-Music-Status', String(r.status))
  } catch (e) {
    c.header('X-Music-Status', e instanceof TypeError ? 'network' : 'unavailable')
  }
  return c.body(null, 502)
})

export default music
