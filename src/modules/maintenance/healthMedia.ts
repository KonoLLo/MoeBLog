import { normalizeEmbyUrl } from '../../../shared/media/emby'
import { healthBatchSize, sourceNames, type SourceKind, type SourcePage } from '../../../shared/maintenance/health'
import { fetchWithTimeout, parsePublicHttpUrl } from '../../lib/net'
import type { Bindings } from '../../lib/types'
import { tmdbStatus } from '../video/tmdb'
import { check, finding } from './healthChecks'

const sourceQuery = {
  book: 'SELECT id, source_url AS target FROM book_sources',
  comic: 'SELECT id, substr(script, 1, 16384) AS target FROM comic_sources',
  video: 'SELECT id, api_url AS target FROM video_sites',
}
type Source = { id: number; target: string }

async function sources(env: Bindings, kind: SourceKind, after: number, limit: number) {
  const sql = sourceQuery[kind] + ' WHERE enabled = 1 AND id > ? ORDER BY id LIMIT ?'
  const { results } = await env.DB.prepare(sql).bind(after, limit).all<Source>()
  return results
}

// 不执行脚本，不附带源规则中的请求头、路径、参数、凭据，也不跟随重定向。
async function reach(raw: string, signal: AbortSignal, tmdb = false) {
  const url = parsePublicHttpUrl(raw)
  if (!url || url.port) return finding('warn', '地址不符合公网检查条件，未请求', '核对域名及 HTTP(S) 默认端口。')
  signal.throwIfAborted()
  try {
    const res = await fetchWithTimeout(url.origin + (tmdb ? '/3/trending/all/week' : '/'), {
      method: 'HEAD', redirect: 'manual', signal,
    }, 3000)
    void res.body?.cancel().catch(() => {})
    if (res.ok || (tmdb && res.status === 401)) {
      return finding('ok', `站点可达（HTTP ${res.status}），未验证业务接口或登录`)
    }
    const reason = `HTTP ${res.status}`
    if (res.status < 400) return finding('warn', reason + '，未跟随跳转', '检查是否需要更新地址。')
    if (res.status < 500) return finding('warn', reason + '，站点响应受限', '请在对应模块验证实际功能。')
    return finding('error', reason + '，上游服务异常', '请稍后重试或更换服务。')
  } catch (error) {
    signal.throwIfAborted()
    const timeout = error instanceof Error && error.name === 'AbortError'
    return finding('error', timeout ? '外部请求超时' : '外部请求失败', '核对域名、证书及上游可用性。')
  }
}

function probeSource(kind: SourceKind, row: Source, signal: AbortSignal) {
  let target = row.target
  if (kind === 'comic') {
    // 只读取开头片段中的静态站点声明，不从脚本中的普通链接推断地址。
    target = /(?:^|[\s.{,;])(?:base_?url|api_?url|domain|host)\s*[:=]\s*["'](https?:\/\/[^"'\s]+)["']/im.exec(target)?.[1] ?? ''
    if (!target) return finding('skip', '无法识别漫画脚本中的静态站点地址', '请打开漫画页，切换到该源并试读。')
  }
  return reach(target, signal)
}

export async function sourcePage(env: Bindings, kind: SourceKind, after: number, signal: AbortSignal): Promise<SourcePage> {
  const rows = await sources(env, kind, after, healthBatchSize + 1)
  const next = rows.length > healthBatchSize ? rows[healthBatchSize - 1].id : null
  const items = []
  const batch = rows.slice(0, healthBatchSize)
  for (let i = 0; i < batch.length; i += 3) {
    signal.throwIfAborted()
    items.push(...await Promise.all(batch.slice(i, i + 3).map(row =>
      check(`${sourceNames[kind]} #${row.id}`, '请检查源地址，或在前台切换到该源试用。', async () => probeSource(kind, row, signal)),
    )))
  }
  signal.throwIfAborted()
  return { items, next }
}

async function config(env: Bindings) {
  // 只选取地址和配置存在标记。禁用与这些服务有关的登录、生成和写入操作。
  const { results } = await env.DB.prepare(`
    SELECT key, CASE WHEN key IN ('gemini_base', 'openlist_url', 'img_backend', 'img_webdav_url') THEN trim(value)
      WHEN length(trim(value)) > 0 THEN 'yes' ELSE '' END AS value
    FROM site_config WHERE key IN ('gemini_key','gemini_base','openlist_url','openlist_token','openlist_user','openlist_pass',
      'img_backend','img_webdav_url','img_tg_token','img_tg_chat')
  `).all<{ key: string; value: string }>()
  return new Map(results.map(row => [row.key, row.value]))
}

export async function deepChecks(env: Bindings, signal: AbortSignal) {
  const settings = config(env)
  const local = await Promise.all([
    check('Gemini 配置', '检查 AI 接入配置。', async () => {
      const cfg = await settings
      const base = cfg.get('gemini_base') || env.GEMINI_BASE?.trim()
      if (!cfg.get('gemini_key') && !env.GEMINI_API_KEY?.trim()) return finding('skip', '未设置密钥', '需要 AI 功能时再配置。')
      if (base && !parsePublicHttpUrl(base)) return finding('warn', '自定义地址不符合公网要求', '核对 Gemini 基础地址。')
      return finding('ok', '已设置密钥，仅检查配置，未调用模型')
    }),
    check('Emby 配置', '检查 Emby 服务器设置。', async () => {
      const { results } = await env.DB.prepare(
        'SELECT url, credential IS NOT NULL AS bound FROM emby_servers WHERE enabled = 1 LIMIT 20',
      ).all<{ url: string; bound: number }>()
      if (!results.length) return finding('skip', '未启用 Emby 服务器', '需要时再添加服务器。')
      const incomplete = results.filter(row => !row.bound || !normalizeEmbyUrl(row.url)).length
      return incomplete
        ? finding('warn', `${incomplete} 台地址异常或未绑定账号`, '检查 Emby 地址与登录状态。')
        : finding('ok', `${results.length} 台已配置，仅检查本地记录`)
    }),
    check('图床配置', '检查图床驱动与绑定。', async () => {
      const cfg = await settings
      const driver = (cfg.get('img_backend') || env.IMG_BACKEND?.trim())?.toLowerCase()
      if (!driver) return finding('skip', '未选择图床驱动', '需要时再设置图床。')
      const valid = driver === 'r2' && env.IMG_BUCKET
        || driver === 'telegram' && (cfg.get('img_tg_token') || env.IMG_TG_TOKEN?.trim()) && (cfg.get('img_tg_chat') || env.IMG_TG_CHAT?.trim())
        || driver === 'webdav' && parsePublicHttpUrl(cfg.get('img_webdav_url') || env.IMG_WEBDAV_URL || '')
      return valid ? finding('ok', '已设置图床，未测试上传')
        : finding('warn', '驱动设置不完整或地址不符合公网要求', '核对所选驱动、绑定与配置。')
    }),
    check('OpenList', '检查网盘配置。', async () => {
      const cfg = await settings
      const url = cfg.get('openlist_url') || env.OPENLIST_URL?.trim()
      if (!url) return finding('skip', '未设置网盘地址', '需要时再配置网盘。')
      if (!cfg.get('openlist_token') && !env.OPENLIST_TOKEN?.trim() && !(cfg.get('openlist_user') && cfg.get('openlist_pass'))) {
        return finding('warn', '未设置访问凭据', '请配置令牌或账号与密码。')
      }
      return reach(url, signal)
    }),
    check('TMDB', '检查 TMDB 接入配置。', async () => {
      if (!(await tmdbStatus(env, true)).kind) return finding('skip', '未设置 TMDB 密钥', '需要周榜时再配置。')
      return reach('https://api.themoviedb.org', signal, true)
    }),
  ])
  signal.throwIfAborted()
  const samples = await Promise.all((Object.keys(sourceNames) as SourceKind[]).map(kind =>
    check(sourceNames[kind] + '抽查', '检查源管理中的配置。', async () => {
      const [first] = await sources(env, kind, 0, 1)
      if (!first) return finding('skip', '没有启用的源', '需要时在源管理中启用。')
      const item = await probeSource(kind, first, signal)
      return { ...item, reason: `#${first.id} · ${item.reason}` }
    }),
  ))
  return [...local, ...samples]
}
