import { Hono } from 'hono'
import type { Bindings } from '../../lib/types'
import { fetchWithTimeout, parsePublicHttpUrl } from '../../lib/net'
import { driveMediaKind } from '../../../shared/driveMedia'
import { getLink, listDir, normalizePath, resolveConfig } from './openlist'
import { adminRoutes } from './admin'

const drive = new Hono<{ Bindings: Bindings }>()

/** fetch 失败时运行时给的原文案是英文，转成能直接看懂的提示 */
function reason(e: unknown, fallback: string): string {
  const msg = e instanceof Error ? e.message : fallback
  if (/network|fetch failed|connection|econnrefused/i.test(msg)) {
    return '连不上 OpenList 服务，检查地址和它是否在运行'
  }
  return msg.slice(0, 120)
}

/** 列目录：只读元数据，文件内容不经过本站 */
drive.get('/list', async (c) => {
  // 列表中的 sign / thumb 可能随上游授权而过期，不写入浏览器或共享缓存。
  c.header('Cache-Control', 'private, no-store')
  const path = normalizePath(c.req.query('path') ?? '/')
  if (!path) return c.json({ error: '路径不合法' }, 400)

  const { cfg, error } = await resolveConfig(c.env, c.env.DB)
  if (!cfg) return c.json({ error: error || '还没有配置 OpenList' }, 503)

  try {
    const r = await listDir(cfg, path, Math.max(1, Math.min(100000, Math.trunc(Number(c.req.query("page"))) || 1)))
    return c.json({ path, ...r })
  } catch (e) {
    return c.json({ error: reason(e, '读取失败') }, 502)
  }
})

// 跨域重定向可能让浏览器忽略 download。仅音视频的显式下载需要本站返回附件。
async function mediaAttachment(url: string, name: string, range?: string): Promise<Response | null> {
  const headers = new Headers()
  if (range) headers.set('Range', range)
  // 仅使用 OpenList 返回的公网地址，每一跳重新校验，不携带用户凭据。
  for (let hop = 0; hop <= 3; hop++) {
    const target = parsePublicHttpUrl(url)
    if (!target) return null
    const res = await fetchWithTimeout(target, { headers, redirect: 'manual' })
    if (res.status >= 300 && res.status < 400) {
      void res.body?.cancel().catch(() => {})
      const next = res.headers.get('Location')
      if (!next) return null
      url = new URL(next, target).href
      continue
    }
    if ((res.status !== 200 && res.status !== 206) || !res.body || /^text\/html/i.test(res.headers.get('Content-Type') || '')) {
      void res.body?.cancel().catch(() => {})
      return null
    }
    const filename = encodeURIComponent(name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16))
    const out = new Headers({
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': "attachment; filename*=UTF-8''" + filename,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    })
    for (const key of ['Accept-Ranges', 'Content-Range', 'Content-Length', 'Last-Modified', 'ETag']) {
      const value = res.headers.get(key)
      if (value) out.set(key, value)
    }
    return new Response(res.body, { status: res.status, headers: out })
  }
  return null
}

/** 播放和普通文件仍走 302 直连。 */
drive.get('/link', async (c) => {
  c.header('Cache-Control', 'private, no-store')
  c.header('Referrer-Policy', 'no-referrer')
  const path = normalizePath(c.req.query('path') ?? '')
  if (!path || path === '/') return c.json({ error: '路径不合法' }, 400)

  const { cfg, error } = await resolveConfig(c.env, c.env.DB)
  if (!cfg) return c.json({ error: error || '还没有配置 OpenList' }, 503)

  try {
    const url = await getLink(cfg, path)
    if (c.req.query('download') === '1' && driveMediaKind(path)) {
      const range = c.req.header('Range')
      if (range && !/^bytes=(?:\d+-\d*|-\d+)$/.test(range)) return c.body(null, 416)
      const attachment = await mediaAttachment(url, path.slice(path.lastIndexOf('/') + 1), range).catch(() => null)
      // 部分网盘签名绑定客户端 IP，无法从本站读取时保留原直链。
      if (attachment) return attachment
    }
    return c.redirect(url, 302)
  } catch (e) {
    return c.json({ error: reason(e, '取直链失败') }, 502)
  }
})

/** 连接状态（不暴露令牌） */
drive.get('/status', async (c) => {
  const { cfg, error } = await resolveConfig(c.env, c.env.DB)
  if (!cfg) return c.json({ configured: false, error })

  try {
    const r = await listDir(cfg, '/')
    return c.json({ configured: true, ok: true, rootCount: r.files.length, provider: r.provider })
  } catch (e) {
    return c.json({ configured: true, ok: false, error: reason(e, '连不上') })
  }
})

drive.route('/admin', adminRoutes())

export default drive
