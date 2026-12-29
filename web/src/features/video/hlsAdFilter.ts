/**
 * HLS 去广告（客户端侧）：用自定义 hls.js loader 只拦 manifest / level 两种响应，
 * 在 hls 解析之前把播放列表改写掉，所以分片本身不用动，直连和走本站代理两条路都自动生效。
 *
 * 默认规则：分段地址命中广告关键字的连同前面的 #EXTINF 一起丢掉，
 * 保留所有 discontinuity / discontinuity-sequence 边界，避免破坏时间轴。
 * 对直播、密钥、字节范围等依赖原始媒体序号的清单不自动删片。
 */

const AD_KEYWORDS = ['sponsor', '/ad/', '/ads/', 'advert', 'advertisement', '/adjump', 'redtraffic']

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
 * 改写简单 VOD 播放列表：丢掉命中广告关键字的分段，保留所有边界和其他标签；
 * 空输入返回空串。
 */
export function filterAdsFromM3U8(m3u8: string, customCode?: string): string {
  if (!m3u8) return ''

  const custom = runCustom(customCode || '', m3u8)
  if (custom) return custom

  // 删除片段会移动媒体序号。对直播/加密（尤其隐式 IV）/字节范围/低延迟
  // 和精确日期时间的清单保守透传，不能为去广告而让整条流不可播放。
  if (!/^#EXT-X-ENDLIST\s*$/m.test(m3u8) || /^#EXT-X-(?:KEY|MAP|BYTERANGE|I-FRAMES-ONLY|PART|PRELOAD-HINT|SKIP|PROGRAM-DATE-TIME|DATERANGE)(?::|\s*$)/m.test(m3u8)) return m3u8
  const lines = m3u8.split('\n')
  const filteredLines: string[] = []

  let i = 0
  while (i < lines.length) {
    const line = lines[i]

    if (line.startsWith('#EXTINF:')) {
      if (i + 1 < lines.length) {
        const nextLine = lines[i + 1]
        const uri = nextLine.trim()
        const containsAdKeyword = !!uri && !uri.startsWith('#') && AD_KEYWORDS.some((keyword) =>
          uri.toLowerCase().includes(keyword),
        )
        if (containsAdKeyword) {
          i += 2
          continue
        }
      }
    }

    filteredLines.push(line)
    i++
  }

  if (!filteredLines.some(line => line.startsWith('#EXTINF:'))) return m3u8
  return filteredLines.join('\n')
}

/**
 * 生成带去广告的 hls.js loader 类。基类只能从动态 import 的 Hls 上拿，
 * 所以返回类型写 any——硬标 hls.js 的 Loader 会因为缺成员而编译不过。
 */
export function createAdFilteringHlsLoader(HlsLib: any, getCode?: () => string): any {
  return class AdFilterHlsLoader extends HlsLib.DefaultConfig.loader {
    constructor(config: any) {
      super(config)
      const load = this.load.bind(this)
      this.load = function (context: any, cfg: any, callbacks: any) {
        if (context?.type === 'manifest' || context?.type === 'level') {
          const onSuccess = callbacks.onSuccess
          callbacks.onSuccess = function (response: any, stats: any, ctx: any, net: any) {
            if (response.data && typeof response.data === 'string') {
              response.data = filterAdsFromM3U8(response.data, getCode?.())
            }
            return onSuccess(response, stats, ctx, net)
          }
        }
        load(context, cfg, callbacks)
      }
    }
  }
}
