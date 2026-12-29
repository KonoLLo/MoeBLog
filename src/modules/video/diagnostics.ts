import type { Context } from 'hono'
import type { Bindings } from '../../lib/types'
import { parsePublicHttpUrl, readBoundedBody } from '../../lib/net'
import { buildUrl, CHROME_UA, episodesFromContent, parseCmsJson, parsePlaySources, searchList, type SiteRow } from './sites'
import { loadRules, matchRule } from './proxy'
import {
  videoProbeConcurrency, videoProbeRequests, videoProbeTimeout, type VideoProbeReport, type VideoProbeStage,
} from '../../../shared/media/videoDiagnostics'

type Rules = Awaited<ReturnType<typeof loadRules>>
type Site = Pick<SiteRow, 'id' | 'api_url' | 'timeout_ms' | 'enabled'>
type Range = { offset: number; length: number }
const firstBlock = { offset: 0, length: 1024 }

// 只向后台返回本地生成的说明，绝不回显上游地址、密钥、响应正文或原始异常。
class ProbeError extends Error {}

function checked(raw: string, base?: URL) {
  let url: URL | null = null
  try { url = parsePublicHttpUrl(new URL(raw, base).href) } catch {}
  if (!url) throw new ProbeError('地址不是公开的 HTTP(S) 地址')
  return url
}

async function sample(response: Response, range: Range, signal: AbortSignal) {
  const reader = response.body?.getReader()
  if (!reader) throw new ProbeError('空响应')
  const stop = () => { void reader.cancel().catch(() => undefined) }
  signal.addEventListener('abort', stop, { once: true })
  try {
    signal.throwIfAborted()
    if (range.offset && (response.status !== 206 ||
      !response.headers.get('content-range')?.startsWith('bytes ' + range.offset + '-'))) {
      throw new ProbeError('源站不支持指定分段范围')
    }
    const type = response.headers.get('content-type') || ''
    if (/(?:html|json|xml|mpegurl)/i.test(type)) throw new ProbeError('响应不是媒体')
    const { value } = await reader.read()
    signal.throwIfAborted()
    if (!value?.length) throw new ProbeError('空响应')
    // 部分 CDN 以 200 返回纯文本错误，另一些会把二进制分片也标为 text/plain。
    const head = new TextDecoder().decode(value.subarray(0, 256), { stream: value.byteLength > 256 }).trimStart()
    const textOnly = !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ufffd]/.test(head)
    const denial = /^(?:(?:HTTP\/[\d.]+\s+)?[45]\d\d[\s:.-]*)?(?:access\s*denied\b|forbidden\b|unauthorized\b|not\s+found\b|bad\s+gateway\b|service\s+unavailable\b|too\s+many\s+requests\b|拒绝访问|禁止访问|访问被拒)/i
    if (textOnly && (denial.test(head) || /^(?:<[\w!?]|#EXTM3U|\{\s*"|\[\s*[{"])/i.test(head))) {
      throw new ProbeError('响应不是媒体')
    }
    return value.byteLength
  } finally {
    signal.removeEventListener('abort', stop)
    stop() // 即使源站忽略 Range，也不等待剩余分片。
  }
}

function firstUri(text: string, base: URL) {
  if (!/^#EXTM3U(?:\s|$)/.test(text.trimStart())) throw new ProbeError('HLS 清单无效')
  let variant = false
  let range = firstBlock
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (line.startsWith('#EXT-X-STREAM-INF:')) variant = true
    if (line.startsWith('#EXT-X-BYTERANGE:')) {
      const match = /^#EXT-X-BYTERANGE:(\d+)@(\d+)$/.exec(line)
      const length = Number(match?.[1]), offset = Number(match?.[2])
      if (!Number.isSafeInteger(offset + length) || length < 1) throw new ProbeError('分段范围无效')
      range = { offset, length: Math.min(length, firstBlock.length) }
    }
    if (line && !line.startsWith('#')) return { url: checked(line, base), variant, range }
  }
  throw new ProbeError('清单没有媒体地址')
}

async function diagnose(id: number, site: Site | undefined, keyword: string, rules: () => Promise<Rules>, parent: AbortSignal) {
  const result: VideoProbeReport = { id, requests: 0, steps: {} }
  const { steps } = result
  if (!site?.enabled) {
    steps.search = { status: 'skip', text: site ? '已停用' : '采集站不存在' }
    return result
  }

  const timeout = Math.max(1000, Math.min(site.timeout_ms || 6000, 10_000))
  const deadline = Date.now() + videoProbeTimeout
  const limit = AbortSignal.any([parent, AbortSignal.timeout(videoProbeTimeout)])
  let stage: VideoProbeStage = 'search'
  let started = Date.now()
  let signal = AbortSignal.any([limit, AbortSignal.timeout(timeout)])
  function advance(next: VideoProbeStage, text: string, status: 'pass' | 'skip' = 'pass') {
    signal.throwIfAborted()
    steps[stage] = { status, text, ms: Date.now() - started }
    stage = next
    started = Date.now()
    signal = AbortSignal.any([limit, AbortSignal.timeout(timeout)])
  }

  // 每个目标仅能来自配置、详情或刚读取的清单。所有重定向重新检查地址并计入总次数。
  async function request(initial: URL, mediaRules?: Rules, range?: Range) {
    let url = initial
    for (;;) {
      signal.throwIfAborted()
      const rule = mediaRules && matchRule(mediaRules, url.hostname)
      if (mediaRules?.length && !rule) throw new ProbeError('域名不在代理白名单')
      if (result.requests >= videoProbeRequests) throw new ProbeError('达到请求上限')
      const headers = new Headers({ Accept: mediaRules ? '*/*' : 'application/json', 'User-Agent': rule?.user_agent || CHROME_UA })
      if (mediaRules) headers.set('Referer', rule?.referer || initial.href)
      if (rule?.origin) headers.set('Origin', rule.origin)
      if (range) headers.set('Range', 'bytes=' + range.offset + '-' + (range.offset + range.length - 1))
      result.requests++
      const res = await fetch(url.href, { headers, redirect: 'manual', signal })
      if (res.ok) return { res, url }
      void res.body?.cancel().catch(() => undefined)
      const location = res.headers.get('location')
      if (!location || ![301, 302, 303, 307, 308].includes(res.status)) throw new ProbeError('HTTP ' + res.status)
      url = checked(location, url)
    }
  }

  async function readText(res: Response) {
    try {
      const remaining = Math.min(deadline, started + timeout) - Date.now()
      const bytes = await readBoundedBody(res, 256 * 1024, Math.max(1, remaining))
      signal.throwIfAborted()
      return new TextDecoder().decode(bytes)
    } catch (error) {
      if (error instanceof Error && error.message === '响应过大') throw new ProbeError('响应超过 256 KiB')
      if (error instanceof Error && error.message === '响应超时') throw new ProbeError('请求超时')
      throw error
    }
  }

  async function cms(url: URL) {
    const text = await readText((await request(url)).res)
    if (/^\s*暂不支持搜索/.test(text)) return { msg: '暂不支持搜索' }
    try {
      return parseCmsJson(text)
    } catch {
      throw new ProbeError('接口未返回有效 JSON')
    }
  }

  try {
    const api = checked(site.api_url)
    const inner = api.searchParams.get('url')
    const origin = inner ? checked(inner).origin : api.origin
    const endpoint = (params: Record<string, string>) => checked(buildUrl(api.href, { ...params, format: 'json' }))
    let data = await cms(endpoint({ ac: 'list', wd: keyword, pg: '1' }))
    const suggest = String(data?.msg || '').includes('暂不支持搜索')
    if (suggest) data = await cms(checked(origin + '/index.php/ajax/suggest?mid=1&wd=' + encodeURIComponent(keyword) + '&format=json'))
    let list
    try { list = searchList(data) } catch { throw new ProbeError('搜索列表无效') }
    if (!list.length) {
      steps.search = { status: 'skip', text: '没有结果，请换片名', ms: Date.now() - started }
      return result
    }
    const vodId = String(list[0]?.[suggest ? 'id' : 'vod_id'] ?? '').trim()
    if (!vodId || vodId.length > 40 || /[,\s]/.test(vodId)) throw new ProbeError('影片编号无效')
    advance('detail', (suggest ? '联想搜索 ' : '') + list.length + ' 条结果')

    const detail = await cms(endpoint({ ac: 'videolist', ids: vodId }))
    const item = Array.isArray(detail?.list) && detail.list[0]
    if (!item || String(item.vod_id ?? vodId) !== vodId) throw new ProbeError('没有对应详情')
    const sources = parsePlaySources(String(item.vod_play_from || ''), String(item.vod_play_url || ''))
    const best = sources.reduce((a, b) => b.episodes.length > a.episodes.length ? b : a, sources[0])
    const episodes = best?.episodes || episodesFromContent(String(item.vod_content || ''))
    if (!episodes.length) throw new ProbeError('未找到播放地址')
    advance('playlist', episodes.length + ' 集')

    let target = checked(episodes[0].url)
    let range = firstBlock
    const isFile = /\.(mp4|webm|m4v|mov|ogg|ts|flv)$/i.test(target.pathname)
    if (!isFile && !/\.m3u8$/i.test(target.pathname)) {
      steps.playlist = { status: 'skip', text: '仅抽测 HLS 和直链文件' }
      return result
    }
    const mediaRules = await rules()
    if (isFile) {
      advance('segment', '直链文件，无清单', 'skip')
    } else {
      for (let depth = 0; depth < 2; depth++) {
        const { res, url } = await request(target, mediaRules)
        const first = firstUri(await readText(res), url)
        target = first.url
        range = first.range
        if (!first.variant) break
        if (depth) throw new ProbeError('清单超过两层')
      }
      advance('segment', 'HLS 清单可读')
    }
    const { res } = await request(target, mediaRules, range)
    const size = await sample(res, range, signal)
    steps.segment = { status: 'pass', text: '读到 ' + size + ' B', ms: Date.now() - started }
  } catch (error) {
    const text = parent.aborted ? '已停止' : signal.aborted ? '请求超时'
      : error instanceof ProbeError ? error.message : '请求失败'
    steps[stage] = { status: parent.aborted ? 'skip' : 'fail', text, ms: Date.now() - started }
  }
  return result
}

/** 由 adminRoutes 的登录中间件保护。只读，不刷新公共目录或写入站点健康状态。 */
export async function diagnoseVideoSources(c: Context<{ Bindings: Bindings }>) {
  c.header('Cache-Control', 'no-store')
  let body: { ids?: unknown; keyword?: unknown }
  try {
    const bytes = await readBoundedBody(new Response(c.req.raw.body), 2048, 3000)
    body = JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    return c.json({ error: '请求格式错误或超过 2 KiB' }, 400)
  }
  const ids = body?.ids
  const keyword = typeof body?.keyword === 'string' ? body.keyword.trim() : ''
  if (!body || Object.keys(body).some(key => key !== 'ids' && key !== 'keyword') ||
    !Array.isArray(ids) || !ids.length || ids.length > videoProbeConcurrency || new Set(ids).size !== ids.length ||
    ids.some(id => !Number.isSafeInteger(id) || id < 1) || !keyword || keyword.length > 40 || /https?:\/\/|[\x00-\x1f]/i.test(keyword)) {
    return c.json({ error: '请指定有效的采集站和搜索片名' }, 400)
  }
  const { results } = await c.env.DB.prepare(
    'SELECT id, api_url, timeout_ms, enabled FROM video_sites WHERE id IN (' + ids.map(() => '?').join(',') + ')',
  ).bind(...ids).all<Site>()
  let pending: Promise<Rules> | undefined
  const rules = () => pending ??= loadRules(c.env)
  const reports = await Promise.all(ids.map(id =>
    diagnose(id, results.find(site => site.id === id), keyword, rules, c.req.raw.signal)))
  return c.json({ reports })
}
