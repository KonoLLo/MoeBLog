type Named = { name: string }
function episodeNumber(s: string) {
  return s
    .normalize('NFKC')
    .replace(/\s/g, '')
    .match(/^(?:第|ep?)?0*(\d+)(?:集|话|期)?$/i)?.[1]
}
export function episodeLabel(s: string, i: number) {
  return episodeNumber(s)?.padStart(2, '0') || s || String(i + 1).padStart(2, '0')
}
// 仅对严格倒序的数字剧集反转。混合预告、特别篇等列表保留原顺序。
export function orderedEpisodes<T extends Named>(episodes: T[]) {
  const numbers = episodes.map((e) => Number(episodeNumber(e.name)))
  return numbers.length > 1 && numbers.every((n, i) => Number.isSafeInteger(n) && (!i || numbers[i - 1] > n))
    ? episodes.slice().reverse()
    : episodes
}
export function matchEpisode(list: Named[], name: string) {
  const normalize = (s: string) => s.normalize('NFKC').replace(/\s/g, '').toLowerCase()
  const key = normalize(name)
  if (!key) return -1
  const exact = list.findIndex((e) => normalize(e.name) === key)
  if (exact >= 0) return list.some((e, i) => i !== exact && normalize(e.name) === key) ? -1 : exact
  const number = episodeNumber
  const n = number(name)
  if (!n) return -1
  const matches = list.map((e, i) => (number(e.name) === n ? i : -1)).filter((i) => i >= 0)
  return matches.length === 1 ? matches[0] : -1
}

export function targetBuffer(mode: number, stalls: number, bandwidth: number) {
  if ([15, 30, 60, 120].includes(mode)) return mode
  return stalls >= 2 ? 60 : bandwidth > 6000000 && !stalls ? 15 : 30
}

type Quality = { ms: number; stalls: number; kbps: number; at: number; failed: boolean; probe?: boolean; height?: number }
export type LinePreference = 'balanced' | 'quality' | 'smooth'
type Line = { siteId: number; srcName: string; line?: number }
// 不同影片的线路顺序可能相反。用站点和线路名匹配，不保存片名、链接或签名。
export function qualityKey(d: Line) {
  return d.siteId + ':' + (d.srcName?.trim().toLowerCase() || '#' + (d.line ?? 0))
}

// 只允许测速更新仍在等待选集的原始详情。
export function canApplyProbe(initial: unknown, current: unknown, selected: boolean, episode: number) {
  return !!initial && initial === current && !selected && episode < 0
}

const cooldown = 5 * 60_000
function recent(id: string): Quality | undefined {
  try {
    const q: Quality = JSON.parse(localStorage.getItem('media.quality.' + id) || 'null')
    if (!q || ![q.ms, q.stalls, q.kbps, q.at].every(n => Number.isFinite(n) && n >= 0)) return
    const age = Date.now() - q.at
    if (age >= 0 && age < (q.failed ? cooldown : q.probe ? 60_000 : 6 * 3600_000)) return q
  } catch {}
}

export function coolingDown(d: Line) {
  return !!recent(qualityKey(d))?.failed
}

export function rememberQuality(id: string, sample: Omit<Quality, 'at'>) {
  // 首段可读不等于能解码，测速不能覆盖真实播放结果。
  if (sample.probe && recent(id)?.probe === false) return
  try {
    localStorage.setItem('media.quality.' + id, JSON.stringify({ probe: false, ...sample, at: Date.now() }))
  } catch {}
}
export function rank(id: string, detailMs: number, url: string, preference: LinePreference = 'balanced') {
  const q = recent(id)
  const cost = Math.min(12000, detailMs) * 0.1
  if (q?.failed) return 60000 + cost
  if (q) {
    // 只复用最近实际播放的数据，不为推荐顺序提前下载各条线路的分片。
    const height = Number.isFinite(q.height) ? Math.min(4320, Math.max(0, q.height!)) : 0
    const bonus = preference === 'quality' ? height * 2 : 0
    const delay = q.stalls * (preference === 'smooth' ? 3600 : 1200)
    return Math.min(30000, q.ms * 0.6 + delay + 1200000 / Math.max(500, q.kbps || 1500)) + cost - bonus
  }
  const direct = /^https:\/\/[^?#]+\.(m3u8|mpd|mp4|webm|mov|m4v|ogg)(?:[?#]|$)/i.test(url)
  return (direct ? 3000 : 5500) + cost
}

/** 只测用户选择的直连媒体。限量读取，服务端忽略 Range 也不下载整片。 */
export async function probeStream(url: string, signal: AbortSignal) {
  const allowed = (value: string) => {
    const target = new URL(value)
    // 生产仅探测 HTTPS。本机开发模式允许同源相对分片。
    if (target.protocol === 'https:') return
    if (
      target.protocol === 'http:' &&
      typeof location !== 'undefined' &&
      location.origin === target.origin &&
      ['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname)
    )
      return
    throw Error('直测受限')
  }
  const start = performance.now()
  async function read(src: string, playlist: boolean) {
    allowed(src)
    const res = await fetch(src, {
      signal,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      headers: playlist ? {} : { Range: 'bytes=0-131071' },
    })
    if (!res.ok || !res.body) throw Error('媒体不可用')
    if (!playlist && /^(text\/html|application\/json)/i.test(res.headers.get('content-type') || '')) {
      void res.body.cancel().catch(() => {})
      throw Error('响应不是媒体')
    }
    const stream = res.body.getReader()
    const decoder = new TextDecoder()
    let size = 0,
      text = ''
    try {
      while (size < 131072) {
        const { done, value } = await stream.read()
        if (done) break
        size += value.length
        if (playlist) text += decoder.decode(value, { stream: true })
      }
    } finally {
      void stream.cancel().catch(() => {})
    }
    if (!size) throw Error('空响应')
    return { text, size, base: res.url }
  }
  let src = url
  if (/\.m3u8(?:[?#]|$)/i.test(url)) {
    for (let depth = 0; depth < 2; depth++) {
      const { text, base } = await read(src, true)
      if (!text.trimStart().startsWith('#EXTM3U')) throw Error('播放列表无效')
      const line = text
        .split(/\r?\n/)
        .map((x) => x.trim())
        .find((x) => x && !x.startsWith('#'))
      if (!line) throw Error('空列表')
      src = new URL(line, base).href
      allowed(src)
      if (!text.includes('#EXT-X-STREAM-INF')) break
      if (depth === 1) throw Error('播放列表层数过多')
    }
  } else if (!/\.(mp4|webm|mov|m4v|ogg)(?:[?#]|$)/i.test(url)) throw Error('需要播放页解析')
  const segment = performance.now()
  const { size } = await read(src, false)
  return {
    ms: Math.round(performance.now() - start),
    kbps: Math.round((size * 8) / Math.max(1, performance.now() - segment)),
  }
}
