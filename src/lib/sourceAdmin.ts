import type { Hono } from 'hono'
import { BOOK_NON_AUDIO_SQL } from './bookSourceKind'
import { setSourceSpecial } from './sourceLevel'
import { bookPublicConfigSummary, invalidateSourceConfig, parseBookPublicConfigUpdate, type SourceKind } from './sourceConfig'
import type { Bindings } from './types'

const tables = { book: 'book_sources', comic: 'comic_sources', video: 'video_sites' } as const

function sourceIds(raw: unknown) {
  return Array.isArray(raw) ? raw.map(Number).filter(Number.isInteger) : []
}

/** 在各模块的管理员鉴权和缓存中间件之后注册，表名只由模块决定。 */
export function installSourceAdminRoutes(admin: Hono<{ Bindings: Bindings }>, kind: SourceKind | 'video') {
  const table = tables[kind]
  const path = kind === 'video' ? '/sites' : '/sources'
  const label = kind === 'video' ? '采集站' : '书源'

  admin.put(path + '/:id/special', async c => {
    const body = await c.req.json<{ special?: unknown }>().catch(() => null)
    const result = await setSourceSpecial(c.env.DB, table, Number(c.req.param('id')), body?.special)
    if (result === 'invalid') return c.json({ error: '源 ID 或特殊标识无效' }, 400)
    if (result === 'missing') return c.json({ error: label + '不存在' }, 404)
    return c.json({ ok: true })
  })

  if (kind !== 'video') {
    admin.put('/sources/:id/config', async c => {
      const id = Number(c.req.param('id'))
      if (!Number.isInteger(id)) return c.json({ error: 'ID 无效' }, 400)
      let body: Record<string, unknown>
      try { body = await c.req.json() } catch { return c.json({ error: '请求格式错误' }, 400) }
      const parsed = parseBookPublicConfigUpdate(body)
      if (!parsed.ok) return c.json({ error: parsed.error }, 400)

      const current = await c.env.DB.prepare(`SELECT headers FROM ${table} WHERE id = ?`)
        .bind(id).first<{ headers: string | null }>()
      if (!current) return c.json({ error: '书源不存在' }, 404)
      // 未提供或空字符串保留原值，null 清除。响应只返回是否配置了公开请求头。
      const { headers } = parsed.update
      if (headers !== undefined) {
        await c.env.DB.prepare(`UPDATE ${table} SET headers = ? WHERE id = ?`).bind(headers, id).run()
        await invalidateSourceConfig(c.env, kind, id)
      }
      return c.json({ ok: true, config: bookPublicConfigSummary({ ...current, ...parsed.update }) })
    })
  }

  admin.put(path + '/order', async c => {
    let body: { ids?: unknown }
    try { body = await c.req.json() } catch { return c.json({ error: '请求格式错误' }, 400) }
    const ids = sourceIds(body.ids)
    if (!ids.length) return c.json({ error: '没有可排序的' + label }, 400)
    if (ids.length > 100) return c.json({ error: '一次最多排 100 个' }, 400)
    await c.env.DB.batch(ids.map((id, i) =>
      c.env.DB.prepare(`UPDATE ${table} SET sort_order = ? WHERE id = ? AND sort_order IS NOT ?`).bind(i, id, i)))
    return c.json({ ok: true })
  })

  admin.post(path + '/batch', async c => {
    let body: { ids?: unknown; action?: unknown }
    try { body = await c.req.json() } catch { return c.json({ error: '请求格式错误' }, 400) }
    const ids = sourceIds(body.ids)
    const action = String(body.action ?? '')
    if (!ids.length) return c.json({ error: '没有选中任何' + label }, 400)
    if (ids.length > 100) return c.json({ error: '一次最多操作 100 个' }, 400)
    if (!['enable', 'disable', 'delete'].includes(action)) return c.json({ error: '操作不支持' }, 400)

    const guard = kind === 'book' && action === 'enable' ? ' AND ' + BOOK_NON_AUDIO_SQL : ''
    await c.env.DB.batch(ids.map(id => action === 'delete'
      ? c.env.DB.prepare(`DELETE FROM ${table} WHERE id = ?`).bind(id)
      : c.env.DB.prepare(`UPDATE ${table} SET enabled = ? WHERE id = ?${guard}`).bind(action === 'enable' ? 1 : 0, id)))
    if (kind === 'book' || (kind === 'comic' && action === 'delete')) {
      await Promise.all(ids.map(id => invalidateSourceConfig(c.env, kind, id)))
    }
    return c.json({ ok: true, count: ids.length })
  })
}
