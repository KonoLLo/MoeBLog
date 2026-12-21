import { Hono } from 'hono'
import type { Bindings } from '../lib/types'
import { catalog, listeningCharts } from './musicCatalog'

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

// Always serve third-party script as inert data; the client checks the pinned digest before use.
music.get('/plugin/:id', async (c) => {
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
