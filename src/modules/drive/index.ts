import { Hono } from 'hono'
import type { Bindings } from '../../lib/types'
import { getLink, listDir, normalizePath, publicDrivePath, resolveConfig } from './openlist'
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
    const r = await listDir(cfg, publicDrivePath(cfg, path)!, Math.max(1, Math.min(100000, Math.trunc(Number(c.req.query("page"))) || 1)))
    return c.json({ path, ...r })
  } catch (e) {
    return c.json({ error: reason(e, '读取失败') }, 502)
  }
})

/** 取下载直链：302 跳转，文件字节走浏览器到网盘直连 */
drive.get('/link', async (c) => {
  c.header('Cache-Control', 'private, no-store')
  c.header('Referrer-Policy', 'no-referrer')
  const path = normalizePath(c.req.query('path') ?? '')
  if (!path || path === '/') return c.json({ error: '路径不合法' }, 400)

  const { cfg, error } = await resolveConfig(c.env, c.env.DB)
  if (!cfg) return c.json({ error: error || '还没有配置 OpenList' }, 503)

  try {
    const url = await getLink(cfg, publicDrivePath(cfg, path)!)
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
    const r = await listDir(cfg, cfg.root)
    return c.json({ configured: true, ok: true, rootCount: r.files.length, provider: r.provider })
  } catch (e) {
    return c.json({ configured: true, ok: false, error: reason(e, '连不上') })
  }
})

drive.route('/admin', adminRoutes())

export default drive
