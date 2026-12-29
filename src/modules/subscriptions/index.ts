import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { SUBSCRIPTION_BATCH_SIZE, type SourceSubscription, type SubscriptionBackup } from '../../../shared/media/subscriptions'
import type { SourceKind } from '../../lib/sourceConfig'
import type { Bindings } from '../../lib/types'
import { applySelection, rollback } from './apply'
import { candidates, tables } from './compare'
import { message, subscriptionUrl } from './download'
import { applyVideoSelection, videoCandidates, rollbackVideo } from './video'

function selection(raw: unknown) {
  if (!Array.isArray(raw) || !raw.length || raw.length > SUBSCRIPTION_BATCH_SIZE) return null
  const selected = new Map<string, string>()
  for (const row of raw) {
    if (typeof row?.key !== 'string' || !row.key || row.key.length > 2048 || selected.has(row.key) ||
        typeof row.token !== 'string' || !/^[\w-]{43}$/.test(row.token)) return null
    selected.set(row.key, row.token)
  }
  return selected
}

// Mounted inside each existing admin router, after requireAdmin and before
// the general source-write cache middleware. Checking alone never evicts KV.
export function subscriptionRoutes(kind: SourceKind | 'video') {
  const app = new Hono<{ Bindings: Bindings }>()
  const { table, backups } = kind === 'video' ? { table: 'video_sites', backups: 'video_source_backups' } : tables[kind]
  // 已部署的 source_subscriptions 有书漫专用的 CHECK 约束，视频独立建表以免重建旧表。
  const feeds = kind === 'video' ? 'video_subscriptions' : 'source_subscriptions'
  app.use('*', async (c, next) => {
    await next()
    c.header('Cache-Control', 'private, no-store')
  })
  app.use('*', bodyLimit({ maxSize: 64 * 1024, onError: c => c.json({ error: '请求内容过大' }, 413) }))

  app.get('/', async c => {
    const db = c.env.DB
    const subscriptions = await db.prepare(`SELECT id, name, url FROM ${feeds} WHERE kind = ? ORDER BY id`)
      .bind(kind).all<SourceSubscription>()
    const saved = await db.prepare(
      `SELECT s.id AS sourceId, s.name, b.updated_at AS updatedAt FROM ${backups} b
       JOIN ${table} s ON s.id = b.source_id ORDER BY b.updated_at DESC, s.id`,
    ).all<SubscriptionBackup>()
    return c.json({ subscriptions: subscriptions.results, backups: saved.results })
  })

  app.post('/rollback', async c => {
    const body = await c.req.json().catch(() => null)
    const id = body?.sourceId
    if (!Number.isSafeInteger(id) || id <= 0) return c.json({ error: '源 ID 无效' }, 400)
    const restored = kind === 'video' ? await rollbackVideo(c.env, id) : await rollback(c.env, kind, id)
    if (!restored) return c.json({ error: '备份不存在或源内容已另行修改，无法回退' }, 409)
    return c.json({ ok: true })
  })

  async function save(c: Context<{ Bindings: Bindings }>) {
    const id = Number(c.req.param('id'))
    const create = c.req.method === 'POST'
    if (!create && (!Number.isSafeInteger(id) || id <= 0))
      return c.json({ error: '订阅 ID 无效' }, 400)
    const body = await c.req.json().catch(() => null)
    const name = typeof body?.name === 'string' ? body.name.trim() : ''
    const url = subscriptionUrl(body?.url)
    if (!name || name.length > 60) return c.json({ error: '请输入 1 至 60 字的订阅名称' }, 400)
    if (!url) return c.json({ error: '请输入不超过 2048 字的公网 HTTP(S) 地址' }, 400)
    const db = c.env.DB
    try {
      let sub: SourceSubscription | null
      if (create) {
        sub = await db.prepare(
          `INSERT INTO ${feeds}(kind, name, url)
           SELECT ?, ?, ? WHERE (SELECT COUNT(*) FROM ${feeds} WHERE kind = ?) < 20
           RETURNING id, name, url`,
        ).bind(kind, name, url, kind).first<SourceSubscription>()
      } else {
        const update = db.prepare(
          `UPDATE ${feeds} SET name = ?, url = ? WHERE kind = ? AND id = ? RETURNING id, name, url`,
        ).bind(name, url, kind, id)
        if (kind === 'video') {
          // 站点标识仅在原订阅地址内有效。改名保留关联，改地址时解绑，保存失败则一并撤销。
          const [, result] = await db.batch<SourceSubscription>([
            db.prepare(`DELETE FROM video_subscription_sites WHERE subscription_id = ?
              AND EXISTS (SELECT 1 FROM video_subscriptions WHERE id = ? AND url <> ?)`).bind(id, id, url),
            update,
          ])
          sub = result.results[0] ?? null
        } else sub = await update.first<SourceSubscription>()
      }
      if (!sub) return c.json({ error: create ? '每类最多保存 20 条订阅' : '订阅不存在' }, create ? 409 : 404)
      return c.json({ subscription: sub }, create ? 201 : 200)
    } catch (e) {
      if (String(e).includes('UNIQUE')) return c.json({ error: '该订阅地址已存在' }, 409)
      throw e
    }
  }
  app.post('/', save)
  app.put('/:id', save)

  app.delete('/:id', async c => {
    const id = Number(c.req.param('id'))
    if (!Number.isSafeInteger(id) || id <= 0) return c.json({ error: '订阅 ID 无效' }, 400)
    const result = await c.env.DB.prepare(`DELETE FROM ${feeds} WHERE kind = ? AND id = ?`)
      .bind(kind, id).run()
    if (!result.meta.changes) return c.json({ error: '订阅不存在' }, 404)
    return c.json({ ok: true })
  })

  app.post('/:id/:action', async c => {
    const id = Number(c.req.param('id'))
    const action = c.req.param('action')
    if (!Number.isSafeInteger(id) || id <= 0 || !['check', 'apply'].includes(action))
      return c.json({ error: '订阅 ID 或操作无效' }, 400)
    const sub = await c.env.DB.prepare(`SELECT id, name, url FROM ${feeds} WHERE kind = ? AND id = ?`)
      .bind(kind, id).first<SourceSubscription>()
    if (!sub) return c.json({ error: '订阅不存在' }, 404)
    try {
      if (action === 'check') {
        const rows = kind === 'video' ? await videoCandidates(c.env.DB, sub) : await candidates(c.env.DB, kind, sub)
        return c.json({ items: rows.map(row => row.item) })
      }
      const body = await c.req.json().catch(() => null)
      const selected = selection(body?.items)
      if (!selected) return c.json({ error: '请选择 1 至 ' + SUBSCRIPTION_BATCH_SIZE + ' 个已检查的源' }, 400)
      const results = kind === 'video' ? await applyVideoSelection(c.env, sub, selected) : await applySelection(c.env, kind, sub, selected)
      return c.json({ results })
    } catch (e) {
      return c.json({ error: message(e) }, 502)
    }
  })
  return app
}
