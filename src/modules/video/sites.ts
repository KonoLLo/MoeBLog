import { fetchWithTimeout, parsePublicHttpUrl, readBoundedBody } from '../../lib/net'

export interface SiteRow {
  id: number
  name: string
  api_url: string
  protocol: string
  enabled: number
  is_special?: number
  timeout_ms: number
}

export interface VideoItem {
  siteId: number
  siteName: string
  vodId: string
  name: string
  pic: string | null
  remarks: string | null
  year: string | null
  category: string | null
}

interface Episode {
  name: string
  url: string
}

/** 一个视频在某个采集站上的一个播放源。苹果 CMS 用 $$$ 分隔多个源 */
interface PlaySource {
  name: string
  episodes: Episode[]
}

interface VideoDetail extends VideoItem {
  actors: string | null
  director: string | null
  area: string | null
  score: number | null
  language: string | null
  content: string | null
  /** 集数最多的线路，兼容旧调用 */
  episodes: Episode[]
  /** 所有线路，供前端选源 */
  sources: PlaySource[]
}

/**
 * 拼采集站接口地址。苹果 CMS 的 ac=list 通常只有简表，ac=videolist 可带 wd 搜索或带 ids 取详情。
 *
 * 有些订阅把 api 写成「中转地址?url=真实采集站」，中转只认 url 这一个参数，
 * 所以 ac/wd/pg 得先拼到真实采集站上，再整体塞回 url 里。
 */
export function buildUrl(apiUrl: string, params: Record<string, string>): string {
  const u = new URL(apiUrl)

  const inner = u.searchParams.get('url')
  if (inner && /^https?:\/\//i.test(inner)) {
    const target = new URL(inner)
    for (const [k, v] of Object.entries(params)) target.searchParams.set(k, v)
    u.searchParams.set('url', target.toString())
    return u.toString()
  }

  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v)
  return u.toString()
}

/**
 * 采集站和它的 CDN 普遍按 UA 拦「非浏览器请求」，用自定义 UA 会拿到 403/444。
 * 这里照抄 MoonTVPlus 的写法：一律伪装成桌面 Chrome，全站共用一个常量。
 */
export const CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'

const SEARCH_UNSUPPORTED = '采集站不支持搜索接口'

function requestCms(url: string, signal: AbortSignal) {
  signal.throwIfAborted()
  return fetch(url, {
    signal,
    headers: { Accept: 'application/json', 'User-Agent': CHROME_UA },
  })
}

async function fetchJsonUrl(url: string, signal: AbortSignal): Promise<any> {
  const res = await requestCms(url, signal)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return parseCmsJson(await res.text())
}

export function parseCmsJson(text: string): any {
  if (/^\s*暂不支持搜索/.test(text)) throw new Error(SEARCH_UNSUPPORTED)
  // 部分站用 18 位整数做编号，直接解析为 JS 数字会丢掉末位，导致详情查无此片。
  return JSON.parse(text.replace(/("(?:vod_id|id)"\s*:\s*)(\d{16,})(?=\s*[,}])/g, '$1"$2"'))
}

async function fetchJson(site: SiteRow, params: Record<string, string>, signal: AbortSignal): Promise<any> {
  return fetchJsonUrl(buildUrl(site.api_url, params), signal)
}

function cmsOrigin(apiUrl: string): string | null {
  try {
    const outer = new URL(apiUrl)
    const inner = outer.searchParams.get('url')
    const target = inner && /^https?:\/\//i.test(inner) ? new URL(inner) : outer
    return target.origin
  } catch {
    return null
  }
}

// 图片相对真实采集站的根目录解析，不带中转站地址、接口路径和鉴权参数。
function searchCover(origin: string | null, ...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value !== 'string' || value.length > 4096) continue
    let pic = value.trim().replace(/&amp;/gi, '&')
    if (!pic || /[\x00-\x1f\x7f<>\\]/.test(pic)) continue
    if (pic.startsWith('//')) pic = 'https:' + pic
    else if (!/^https?:\/\//i.test(pic)) {
      if (!origin || /^[a-z][\w+.-]*:|^[?#]/i.test(pic)) continue
      const path = pic.split(/[?#]/, 1)[0]
      if (!path.includes('/') && !/\.(?:avif|gif|jpe?g|png|webp)$/i.test(path)) continue
      pic = origin + '/' + pic.replace(/^\//, '')
    }
    const safe = parsePublicHttpUrl(pic)
    if (safe) return safe.href
  }
  return null
}

export function searchList(data: any): any[] {
  if (Array.isArray(data?.list) && (data.list.length || data.code == null || [1, 200].includes(Number(data.code)))) return data.list
  if (!data?.list?.length && /暂无数据|没有找到|未找到|无相关|无匹配/.test(String(data?.msg))) return []
  throw new Error('搜索接口未返回有效列表')
}

/**
 * 有些采集站接口明确关闭了关键词搜索（返回「暂不支持搜索」），
 * 但站点自己的 AJAX 联想搜索和按 ids 取详情都能用，借这两步还原出搜索结果。
 */
async function searchViaSuggest(site: SiteRow, query: string, signal: AbortSignal): Promise<VideoItem[]> {
  const origin = cmsOrigin(site.api_url)
  if (!origin) throw new Error(SEARCH_UNSUPPORTED)
  const data = await fetchJsonUrl(
    `${origin}/index.php/ajax/suggest?mid=1&wd=${encodeURIComponent(query)}&format=json`,
    signal,
  )
  const hits: Array<{ vodId: string; name: string; pic: string | null }> = searchList(data)
    .slice(0, 20)
    .map((v: any) => ({
      vodId: str(v?.id) ?? '',
      name: str(v?.name) ?? '未命名',
      pic: searchCover(origin, v?.pic, v?.vod_pic),
    }))
    .filter((v: { vodId: string }) => v.vodId)
  if (!hits.length) return []

  let detailById = new Map<string, any>()
  try {
    const ids = [...new Set(hits.map((v) => v.vodId))]
    const details = await fetchJson(site, { ac: 'videolist', ids: ids.join(','), format: 'json' }, signal)
    if (Array.isArray(details?.list)) {
      detailById = new Map(details.list.map((v: any) => [String(v?.vod_id ?? ''), v]))
    }
  } catch {
    // 详情补齐失败时仍返回联想结果本身，至少能进详情页播放
  }

  return hits.map((hit) => {
    const v = detailById.get(hit.vodId)
    return {
      siteId: site.id,
      siteName: site.name,
      vodId: hit.vodId,
      name: str(v?.vod_name) ?? hit.name,
      pic: searchCover(origin, v?.vod_pic, v?.vod_pic_thumb, v?.pic) ?? hit.pic,
      remarks: str(v?.vod_remarks),
      year: str(v?.vod_year),
      category: str(v?.vod_class) || str(v?.type_name),
    }
  })
}

function str(v: unknown): string | null {
  const s = v == null ? '' : String(v).trim()
  return s || null
}

/** 采集站的简介包了一层 <p>，前台按纯文本渲染会把标签露出来；这里剥掉，不做 HTML 注入 */
function plain(v: unknown): string | null {
  const s = str(v)
  if (!s) return null
  const cut = s
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&amp;/gi, '&')
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .trim()
  return cut || null
}

// 通常一次请求即可拿到整页封面。操作不支持或响应过大时回退简表，
// 不因空结果、缺图、限流或超时重发，也不按影片逐条查详情。
async function searchPage(site: SiteRow, query: string, signal: AbortSignal) {
  for (const ac of ['videolist', 'list']) {
    const url = buildUrl(site.api_url, { ac, wd: query, pg: '1', format: 'json' })
    const res = await requestCms(url, signal)
    const canFallback = ac === 'videolist' && !res.headers.has('Retry-After')
    if (!res.ok) {
      void res.body?.cancel().catch(() => undefined)
      if (canFallback && [400, 404, 405, 422, 501].includes(res.status)) continue
      throw new Error(`HTTP ${res.status}`)
    }

    // 详细列表可能附带整季播放地址，限制响应体再做 JSON 解析。
    let bytes: ArrayBuffer
    try {
      bytes = await readBoundedBody(res, 2 * 1024 * 1024, site.timeout_ms || 6000)
    } catch (error) {
      // 长剧的整季播放地址可能让详细列表超限，仍可用原来的简表搜索。
      if (canFallback && error instanceof Error && error.message === '响应过大') continue
      throw error
    }
    const text = new TextDecoder().decode(bytes).trimStart()
    const data = text.startsWith('{') ? parseCmsJson(text) : null
    const msg = data ? String(data.msg ?? '') : text.slice(0, 200)
    if ([408, 429, 504].includes(Number(data?.code)) || /频繁|限流|超时|too many requests|rate limit/i.test(msg)
      || (res.headers.has('Retry-After') && !data?.list?.length)) throw new Error('采集站暂不可用')
    if (msg.includes('暂不支持搜索')) return null
    const unsupported = /参数错误|参数不正确|操作不支持|不支持(?:该|此)?(?:操作|接口|参数|videolist)|(?:invalid|unknown|unsupported) (?:action|ac|parameter)\b/i
    if (canFallback && !data?.list?.length && unsupported.test(msg)) continue
    return searchList(data)
  }
  throw new Error(SEARCH_UNSUPPORTED)
}

/** 搜索单个采集站。每源只返回前 20 条摘要，不把播放地址或简介写入搜索缓存。 */
export async function searchSite(site: SiteRow, query: string): Promise<VideoItem[]> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), site.timeout_ms || 6000)

  try {
    const list = await searchPage(site, query, ctrl.signal)
    if (list === null) return await searchViaSuggest(site, query, ctrl.signal)
    const origin = cmsOrigin(site.api_url)

    return list.slice(0, 20).map((v: any) => ({
      siteId: site.id,
      siteName: site.name,
      vodId: String(v?.vod_id ?? ''),
      name: str(v?.vod_name) ?? '未命名',
      pic: searchCover(origin, v?.vod_pic, v?.vod_pic_thumb, v?.pic),
      remarks: str(v?.vod_remarks),
      year: str(v?.vod_year),
      category: str(v?.vod_class) || str(v?.type_name),
    }))
  } catch (error) {
    if (ctrl.signal.aborted) {
      const timeout = new Error('搜索超时')
      timeout.name = 'TimeoutError'
      throw timeout
    }
    throw error
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 解析 vod_play_url。
 * 格式：第01集$http://a.m3u8#第02集$http://b.m3u8
 * 用 # 分集，$ 分「集名」和「地址」。
 */
/** 解析单个播放源里的剧集：第1集$地址#第2集$地址 */
function parseEpisodes(raw: string | null): Episode[] {
  if (!raw) return []
  const out: Episode[] = []

  for (const seg of raw.split('#')) {
    const s = seg.trim()
    if (!s) continue
    const i = s.indexOf('$')
    const name = i === -1 ? '' : s.slice(0, i).trim()
    const url = (i === -1 ? s : s.slice(i + 1)).trim()
    if (/^https?:\/\//i.test(url)) out.push({ name: name || `第 ${out.length + 1} 集`, url })
  }
  return out
}

/**
 * 解析全部播放源。vod_play_from 和 vod_play_url 都用 $$$ 分隔，
 * 两边按位置一一对应（kuyun$$$yun 对应 源1的剧集$$$源2的剧集）。
 */
export function parsePlaySources(from: string | null, url: string | null): PlaySource[] {
  if (!url) return []
  const names = (from ?? '').split('$$$')

  return url
    .split('$$$')
    .map((seg, i) => ({
      name: names[i]?.trim() || `源 ${i + 1}`,
      episodes: parseEpisodes(seg),
    }))
    .filter((s) => s.episodes.length)
}

/** 有些站把播放清单只写在简介里（vod_content），播放源字段是空的。MoonTV 也认这条路 */
const MANIFEST_IN_CONTENT = /(https?:\/\/[^"'\s<>]+?\.(?:m3u8|mpd)(?:\?[^"'\s<>]*)?)/gi

export function episodesFromContent(content: string | null): Episode[] {
  const hits = content?.match(MANIFEST_IN_CONTENT) ?? []
  return hits.map((url, i) => ({ name: `第 ${i + 1} 集`, url }))
}

/** 分类编号仅在所属采集站内有效。 */
export async function siteCategories(site: SiteRow) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), Math.min(4500, site.timeout_ms || 4500))
  try {
    const data = await fetchJson(site, { ac: 'list', format: 'json' }, ctrl.signal)
    const types = new Map<string, string>()
    for (const row of Array.isArray(data?.class) ? data.class : []) {
      const name = str(row?.type_name)
      const id = str(row?.type_id)
      if (name && name.length <= 40 && id && /^[1-9]\d{0,8}$/.test(id) && !types.has(name)) types.set(name, id)
      if (types.size >= 150) break
    }
    return Array.from(types, ([name, id]) => ({ site: site.id, name, id }))
  } finally {
    clearTimeout(timer)
  }
}

export async function latestSite(site: SiteRow, page = 1, typeId?: string): Promise<VideoItem[]> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), site.timeout_ms || 6000)

  try {
    const data = await fetchJson(site, {
      ac: 'videolist', pg: String(page), format: 'json', ...(typeId ? { t: typeId } : {}),
    }, ctrl.signal)
    const list = Array.isArray(data?.list) ? data.list : []

    return list.filter((v: any) => !typeId || !v?.type_id || String(v.type_id) === typeId
      || String(v.type_id_1) === typeId).slice(0, 40).map((v: any) => ({
      siteId: site.id,
      siteName: site.name,
      vodId: String(v?.vod_id ?? ''),
      name: str(v?.vod_name) ?? '未命名',
      pic: str(v?.vod_pic),
      remarks: str(v?.vod_remarks),
      year: str(v?.vod_year),
      category: str(v?.type_name) || str(v?.vod_class),
    }))
  } finally {
    clearTimeout(timer)
  }
}

// CMS 常用 0.0 表示暂无评分。只接受明确的十分制数字，不把站内评分标成豆瓣评分。
function detailScore(...values: unknown[]): number | null {
  for (const value of values) {
    if (typeof value !== 'string' && typeof value !== 'number') continue
    const text = String(value).trim()
    if (/^\d{1,2}(?:\.\d+)?$/.test(text) && Number(text) > 0 && Number(text) <= 10) return Number(text)
  }
  return null
}

export async function detailSite(site: SiteRow, vodId: string): Promise<VideoDetail | null> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), site.timeout_ms || 6000)

  try {
    const data = await fetchJson(site, { ac: 'videolist', ids: vodId, format: 'json' }, ctrl.signal)
    const v = Array.isArray(data?.list) ? data.list[0] : null
    if (!v) return null

    let sources = parsePlaySources(str(v.vod_play_from), str(v.vod_play_url))
    if (!sources.length) {
      const fb = episodesFromContent(str(v.vod_content))
      if (fb.length) sources = [{ name: '简介解析', episodes: fb }]
    }

    /**
     * 默认源取「分集最多」的那块而不是第一块：采集站的 $$$ 首块经常是预告或
     * 只剩几集的废线路，照原顺序取会让用户默认落在放不了的那条上。
     */
    const best = sources.reduce((a, b) => (b.episodes.length > a.episodes.length ? b : a), sources[0])

    return {
      siteId: site.id,
      siteName: site.name,
      vodId: String(v.vod_id ?? vodId),
      name: str(v.vod_name) ?? '未命名',
      pic: str(v.vod_pic),
      remarks: str(v.vod_remarks),
      year: str(v.vod_year),
      category: str(v.vod_class) || str(v.type_name),
      actors: plain(v.vod_actor)?.slice(0, 240) || null,
      director: plain(v.vod_director)?.slice(0, 120) || null,
      area: plain(v.vod_area)?.slice(0, 60) || null,
      score: detailScore(v.vod_douban_score, v.vod_score),
      language: plain(v.vod_lang)?.slice(0, 50) || null,
      // 先从原始简介提取线路，再从显示文案中移除清单地址及其签名。
      content: plain(v.vod_content)?.replace(MANIFEST_IN_CONTENT, '').trim() || null,
      episodes: best.episodes,
      sources,
    }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 苹果 CMS 经常给 /play/xxx、/share/xxx 这类「播放页」而不是文件地址，真实 m3u8 藏在页面里。
 * 两种写法都得认（实测速播/光速/红牛是第一种，量子是第二种）：
 *   1. 绝对地址内联在页面里；
 *   2. 相对路径带 sign 令牌，挂在 player 变量上：main="/20220708/558_4cdf5ae3/index.m3u8?sign=…"
 *      只匹配 http(s):// 的话这类源会退化成下面的拼接地址，必 403/404。
 * 都抓不到才按最常见的模板补 /index.m3u8 兜一下。
 */
async function fetchPlayPage(url: string, referer: string): Promise<{ html: string; finalUrl: string }> {
  let current = parsePublicHttpUrl(url)
  if (!current) throw new Error('播放地址不合法')

  for (let hop = 0; hop <= 3; hop++) {
    const res = await fetchWithTimeout(
      current.toString(),
      {
        headers: {
          Accept: 'text/html,application/xhtml+xml',
          'User-Agent': CHROME_UA,
          ...(referer ? { Referer: referer } : {}),
        },
        redirect: 'manual',
      },
      9000,
    )
    const location = res.headers.get('location')
    if ([301, 302, 303, 307, 308].includes(res.status) && location) {
      res.body?.cancel().catch(() => undefined)
      if (hop === 3) throw new Error('播放页重定向过多')
      let next: URL
      try {
        next = new URL(location, current)
      } catch {
        throw new Error('播放页重定向地址无效')
      }
      const safeNext = parsePublicHttpUrl(next.toString())
      if (!safeNext) throw new Error('播放页地址不合法')
      current = safeNext
      continue
    }
    const html = (await res.text()).slice(0, 200_000)
    return { html, finalUrl: current.toString() }
  }
  throw new Error('播放页地址不合法')
}

export async function resolvePlayUrl(url: string, referer: string): Promise<string> {
  const initial = parsePublicHttpUrl(url)
  if (!initial) throw new Error('播放地址不合法')
  const baseUrl = initial.toString()
  const base = baseUrl.split('?')[0].replace(/\/+$/, '')
  if (/\.(m3u8|mpd|mp4|webm|flv|ts|m4v|mov|ogg)$/i.test(base)) return baseUrl

  let html = ''
  let finalUrl = baseUrl
  try {
    const page = await fetchPlayPage(baseUrl, referer)
    html = page.html
    finalUrl = page.finalUrl
  } catch {
    /* 拿不到页面就走拼接 */
  }

  const accept = (raw: string): string | null => {
    const safe = parsePublicHttpUrl(raw)
    return safe ? safe.toString() : null
  }

  const hit =
    html.match(/["'](https?:\/\/[^"'\s]+\.(?:m3u8|mpd)(?:\?[^"'\s]+)?)["']/) ||
    html.match(/["'](https?:\/\/[^"'\s]+\.(?:mp4|webm|flv)(?:\?[^"'\s]+)?)["']/)
  if (hit) {
    const safe = accept(hit[1])
    if (safe) return safe
  }

  // 相对写法：取页面上第一个以 / 开头的媒体路径，按最终播放页 origin 补成绝对地址
  let origin = ''
  try {
    origin = new URL(finalUrl).origin
  } catch {
    /* finalUrl 本身不合法，下面拼接也会失败 */
  }
  if (origin) {
    const rel =
      html.match(/["'](\/[^"'\s]*?\.(?:m3u8|mpd)(?:\?[^"'\s]*)?)["']/) ||
      html.match(/["'](\/[^"'\s]*?\.(?:mp4|flv|webm)(?:\?[^"'\s]*)?)["']/)
    if (rel?.[1]) {
      try {
        const safe = accept(new URL(rel[1], origin).toString())
        if (safe) return safe
      } catch {
        /* 拼不出合法地址就走兜底 */
      }
    }
  }

  const fallback = accept(base + '/index.m3u8')
  if (!fallback) throw new Error('播放地址不合法')
  return fallback
}
