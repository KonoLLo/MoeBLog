/**
 * HLS 去广告（客户端侧），照 MoonTVPlus 的 `hls-ad-filter.client.ts` 思路：
 * 用自定义 hls.js loader 只拦 manifest / level 两种响应，在 hls 解析之前把播放列表改写掉，
 * 所以分片本身不用动，直连和走本站代理两条路都自动生效。
 *
 * 参考实现的默认规则是「关键字命中就丢段」，但我们实测的采集站广告长这样：
 *   正片 https://bf.modujx17.com/20261113/Me9g2eHX/1396kb/hls/...  147 段 / 51 段
 *   广告 /20261119/scO5af3x/10137kb/hls/...                        6 段 / 6 段（各 18 秒）
 * 地址里一个广告关键字都没有，靠目录和时长才认得出来。所以这里两条并用：
 *   1. 关键字命中 ⇒ 丢
 *   2. 被 DISCONTINUITY 切出来的短块，且目录不是本片主目录 ⇒ 丢
 * 长块一律保留：电视剧把上下集拼在一条列表里也是这个形状，砍了就等于删内容。
 */

const AD_KEYWORDS = ['sponsor', '/ad/', '/ads/', 'advert', '/adjump', 'redtraffic', '/gg/', '/api/gg']

/** 一个「块」= 两个 DISCONTINUITY 之间的连续分段 */
interface Block {
  /** 分段目录（去掉文件名的部分），用来认是不是同一批视频 */
  dir: string
  sec: number
  /** 该块里 #EXTINF 与其后地址行组成的原文 */
  chunk: string[]
}

/** 段时长超过这个值就算正片，不因为目录不同而丢弃 */
const MAX_AD_SECONDS = 90

export interface AdFilterStat {
  原段数: number
  丢段数: number
  丢秒数: number
  /** true 表示用的是后台自定义规则，秒数算不出来 */
  自定义?: boolean
}

/**
 * 后台自定义规则：访客浏览器里执行管理员填的一段 JS，约定它定义
 * `function run(m3u8) { ...; return 处理后的字符串 }`。
 * 抛错、没定义 run、返回值不像播放列表的，一律当没配，退回内置规则——
 * 不能让一条写错的规则把整条流清空。
 */
function runCustom(code: string, m3u8: string): string | null {
  if (!code || !code.trim()) return null
  try {
    const out = new Function('m3u8', code + '\nreturn typeof run === "function" ? run(m3u8) : null;')(m3u8) as unknown
    return typeof out === 'string' && out.includes('#EXTM3U') ? out : null
  } catch {
    return null
  }
}

/**
 * 改写播放列表。返回改后的文本；解析不出结构（不是媒体列表）时原样返回。
 * stat 带出丢了多少，调用方可以用来显示或打日志。
 */
export function filterAdsFromM3U8(m3u8: string, stat?: AdFilterStat, customCode?: string): string {
  if (!m3u8 || m3u8.indexOf('#EXTINF') < 0) return m3u8

  const custom = runCustom(customCode || '', m3u8)
  if (custom && stat) {
    const before = (m3u8.match(/#EXTINF/g) || []).length
    const after = (custom.match(/#EXTINF/g) || []).length
    stat.原段数 = before
    stat.丢段数 = Math.max(0, before - after)
    stat.自定义 = true
    return custom
  }
  if (custom) return custom

  const lines = m3u8.split(/\r?\n/)
  const blocks: Block[] = []
  let cur: Block = { dir: '', sec: 0, chunk: [] }
  const head: string[] = []
  let pendingInf = ''

  for (const line of lines) {
    if (/#EXT-X-DISCONTINUITY/.test(line)) {
      if (cur.chunk.length) blocks.push(cur)
      cur = { dir: '', sec: 0, chunk: [] }
      continue
    }

    const inf = line.match(/^#EXTINF:\s*([\d.]+)/)
    if (inf) {
      pendingInf = line
      cur.sec += Number(inf[1]) || 0
      continue
    }

    if (!line || line.startsWith('#')) {
      if (cur.chunk.length || pendingInf) cur.chunk.push(line)
      else head.push(line)
      continue
    }

    // 非注释、非空行＝分段地址
    if (!cur.dir) cur.dir = line.replace(/[^/?#]*([?#].*)?$/, '')
    cur.chunk.push(pendingInf ? pendingInf + '\n' + line : line)
    pendingInf = ''
  }
  if (cur.chunk.length) blocks.push(cur)
  if (!blocks.length) return m3u8

  // 主目录＝占用时长最大的那份，其余短块按广告处理
  const byDir = new Map<string, number>()
  for (const b of blocks) byDir.set(b.dir, (byDir.get(b.dir) || 0) + b.sec)
  const mainDir = [...byDir.entries()].sort((a, b) => b[1] - a[1])[0][0]

  const kept: string[] = []
  for (const b of blocks) {
    const low = b.chunk.join('\n').toLowerCase()
    const hitKeyword = AD_KEYWORDS.some((k) => low.includes(k))
    const looksAd = b.dir !== mainDir && b.sec <= MAX_AD_SECONDS
    if (stat) {
      if (hitKeyword || looksAd) {
        stat.丢段数 += (b.chunk.join('\n').match(/#EXTINF/g) || []).length
        stat.丢秒数 += Math.round(b.sec)
      }
    }
    if (hitKeyword || looksAd) continue
    kept.push(b.chunk.join('\n'))
  }

  if (stat) stat.原段数 = (m3u8.match(/#EXTINF/g) || []).length

  // 广告块被摘掉后断点已经没有意义，留着反而让部分播放器花屏
  return head.join('\n') + '\n' + kept.join('\n')
}

/**
 * 生成带去广告的 hls.js loader 类。基类只能从动态 import 的 Hls 上拿，
 * 所以返回类型写 any——硬标 hls.js 的 Loader 会因为缺成员而编译不过。
 */
export function createAdFilteringHlsLoader(HlsLib: any, onStat?: (s: AdFilterStat) => void, getCode?: () => string): any {
  return class AdFilterHlsLoader extends HlsLib.DefaultConfig.loader {
    constructor(config: any) {
      super(config)
      const load = this.load.bind(this)
      this.load = function (context: any, cfg: any, callbacks: any) {
        if (context?.type === 'manifest' || context?.type === 'level') {
          const onSuccess = callbacks.onSuccess
          callbacks.onSuccess = function (response: any, stats: any, ctx: any, net: any) {
            if (response.data && typeof response.data === 'string') {
              const s: AdFilterStat = { 原段数: 0, 丢段数: 0, 丢秒数: 0 }
              response.data = filterAdsFromM3U8(response.data, s, getCode?.())
              if (s.丢段数 && onStat) onStat(s)
            }
            return onSuccess(response, stats, ctx, net)
          }
        }
        load(context, cfg, callbacks)
      }
    }
  }
}
