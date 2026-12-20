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
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    url.hash ||
    url.href.length > 4096
  )
    return false
  const key = url.hostname + url.pathname
  if (method === 'GET') return !body && paths.has(key)
  if (method !== 'POST' || url.search || body.length > 16384) return false
  if (
    key === 'moro.cn.mt/api/kwting' &&
    listeningCharts.some(({ id }) => body === JSON.stringify({ action: 'sheetsByTag', tagId: id, page: 1 }))
  )
    return true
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
  for (const [k, v] of Object.entries(input.headers || {})) {
    if (
      /^(x-ts|x-sig|uiversion|deviceid|timestamp|sign|channel|kg-rc|kg-thash|user-agent)$/i.test(k) &&
      /^[\x20-\x7e]{1,300}$/.test(String(v))
    )
      headers.set(k, String(v))
  }
  if (url.hostname.endsWith('.kuwo.cn')) headers.set('Referer', 'https://www.kuwo.cn/')
  if (url.hostname === 'u.y.qq.com') headers.set('Referer', 'https://y.qq.com/')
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
