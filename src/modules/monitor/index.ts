import { Hono } from 'hono'
import type { Bindings } from '../../lib/types'
import { isAdmin, requireAdmin } from '../../lib/auth'
import { cacheJson } from '../../lib/cache'
import { maintenanceApiResponse } from '../../lib/maintenance'
import { siteEnabled } from '../../lib/site'

/**
 * 服务器监控。探针脚本在服务器上定时采集并 POST /report，数据落 D1。
 * 读取接口公开，上报和节点管理要密钥。
 */
const monitor = new Hono<{ Bindings: Bindings }>()

const num = (v: unknown): number | null => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null)

/* ---------- 探针上报 ---------- */
monitor.post('/report', async (c) => {
  const auth = c.req.header('Authorization') ?? ''
  const token = auth.replace(/^Bearer\s+/i, '').trim()
  // 始终返回一行，缺少密钥或查不到节点时也要优先执行维护模式检查。
  const node = await c.env.DB.prepare(`
    SELECT n.id, n.last_seen, (SELECT value FROM site_config WHERE key = 'maintenance_enabled') AS enabled
    FROM (SELECT 1) LEFT JOIN monitor_nodes n ON n.token = ?`)
    .bind(token || null)
    .first<{ id: number | null; last_seen: number | null; enabled: string | null }>()
  if (!node) throw new Error('探针状态查询未返回结果')
  if (siteEnabled(node.enabled ?? undefined, false) && !(await isAdmin(c))) {
    try {
      const row = await c.env.DB.prepare("SELECT value FROM site_config WHERE key = 'maintenance_message'")
        .first<{ value: string }>()
      return maintenanceApiResponse(row?.value)
    } catch {
      return maintenanceApiResponse()
    }
  }
  if (!token) return c.json({ error: '缺少密钥' }, 401)
  if (node.id == null) return c.json({ error: '密钥无效' }, 401)

  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: '请求格式错误' }, 400)
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: '请求格式错误' }, 400)
  const now = Math.floor(Date.now() / 1000)
  const interval = Number(body.interval_sec ?? 60)
  const intervalSec = Number.isInteger(interval) && interval >= 60 && interval <= 120 ? interval : 60
  if (node.last_seen && now - node.last_seen < 30) return c.json({ ok: true, throttled: true })

  const statements = [c.env.DB.prepare(
    `INSERT OR REPLACE INTO monitor_records
     (node_id, ts, cpu, load1, load5, load15, mem_used, mem_total, swap_used, swap_total,
      disk_used, disk_total, net_in, net_out, uptime)
     SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
     WHERE EXISTS (SELECT 1 FROM monitor_nodes WHERE id = ? AND COALESCE(last_seen, 0) <= ?)`,
  )
    .bind(
      node.id,
      now,
      num(body.cpu),
      num(body.load1),
      num(body.load5),
      num(body.load15),
      num(body.mem_used),
      num(body.mem_total),
      num(body.swap_used),
      num(body.swap_total),
      num(body.disk_used),
      num(body.disk_total),
      num(body.net_in),
      num(body.net_out),
      num(body.uptime),
      node.id, now - 30,
    ),
    c.env.DB.prepare('UPDATE monitor_nodes SET last_seen = ?, interval_sec = ? WHERE id = ? AND COALESCE(last_seen, 0) <= ?').bind(now, intervalSec, node.id, now - 30),
  ]
  try {
    const [record] = await c.env.DB.batch(statements)
    if (!record.meta.changes) return c.json({ ok: true, throttled: true })
  } catch (error) {
    if (String(error).includes('maintenance restore in progress')) return maintenanceApiResponse()
    throw error
  }

  // 按节点走 (node_id, ts) 索引，离线节点也清理，避免每次上报扫描全部历史
  if (!node.last_seen || Math.floor(node.last_seen / 3600) < Math.floor(now / 3600)) c.executionCtx.waitUntil(
    c.env.DB.prepare('DELETE FROM monitor_records WHERE node_id IN (SELECT id FROM monitor_nodes) AND ts < ?')
      .bind(now - 7 * 86400)
      .run().catch(() => undefined),
  )

  return c.json({ ok: true })
})

/* ---------- 公开读取 ---------- */
/** 节点列表，每台带上最新一条上报 */
monitor.get('/nodes', async (c) => {
  const data = await cacheJson(c.executionCtx, 'monitor-nodes:v2', 45, async () => {
    // /report 在同一事务里更新 last_seen 和采样，直接按主键读最新一条。
    // 原来查 MAX(ts) 的索引查询改为取前一条时间，供图表检查中间有无漏点。
    const { results } = await c.env.DB.prepare(
      `SELECT n.id, n.name, n.note, n.last_seen, n.interval_sec, n.created_at,
            (SELECT MAX(ts) FROM monitor_records WHERE node_id = n.id AND ts < n.last_seen) AS previous_ts,
            r.ts, r.cpu, r.load1, r.load5, r.load15,
            r.mem_used, r.mem_total, r.swap_used, r.swap_total,
            r.disk_used, r.disk_total, r.net_in, r.net_out, r.uptime
     FROM monitor_nodes n
     LEFT JOIN monitor_records r
       ON r.node_id = n.id AND r.ts = n.last_seen
     ORDER BY n.id`,
    ).all()
    return { nodes: results ?? [], sampledAt: Math.floor(Date.now() / 1000) }
  })
  return c.json(data)
})

/** 某节点的历史记录，画趋势图用 */
monitor.get('/records', async (c) => {
  const id = Number(c.req.query('id'))
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'ID 无效' }, 400)
  const rawHours = Number(c.req.query('hours') || 1)
  const hours = Number.isFinite(rawHours) ? Math.min(168, Math.max(1, Math.trunc(rawHours))) : 1

  const data = await cacheJson(c.executionCtx, `monitor-records:v2:${id}:${hours}`, 30, async () => {
    const since = Math.floor(Date.now() / 1000) - hours * 3600
    // 按固定时间桶降采样，滑动窗口时旧数据和增量数据可以直接合并。
    const step = Math.max(1, Math.ceil(hours * 3600 / 2000))
    const { results } = await c.env.DB.prepare(
      `SELECT ts, cpu, load1, mem_used, mem_total, swap_used, swap_total,
            disk_used, disk_total, net_in, net_out
     FROM monitor_records WHERE node_id = ? AND ts IN (
       SELECT MAX(ts) FROM monitor_records WHERE node_id = ? AND ts >= ?
       GROUP BY CAST(ts / ? AS INTEGER)
     ) ORDER BY ts ASC`,
    )
      .bind(id, id, since, step)
      .all()
    return { records: results ?? [], step }
  })

  return c.json(data)
})

/* ---------- 后台：节点管理 ---------- */
const admin = new Hono<{ Bindings: Bindings }>()
admin.use('*', requireAdmin())

admin.get('/nodes', async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT id, name, token, note, last_seen, created_at FROM monitor_nodes ORDER BY id',
  ).all()
  return c.json({ nodes: results ?? [] })
})

admin.post('/nodes', async (c) => {
  let body: { name?: unknown; note?: unknown }
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: '请求格式错误' }, 400)
  }

  const name = String(body.name ?? '').trim().slice(0, 40)
  if (!name) return c.json({ error: '名称不能为空' }, 400)
  const note = String(body.note ?? '').trim().slice(0, 100) || null

  const token = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '').slice(0, 8)
  const now = Math.floor(Date.now() / 1000)

  await c.env.DB.prepare('INSERT INTO monitor_nodes (name, token, note, created_at) VALUES (?, ?, ?, ?)')
    .bind(name, token, note, now)
    .run()

  return c.json({ ok: true, token }, 201)
})

admin.delete('/nodes/:id', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ error: 'ID 无效' }, 400)

  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM monitor_records WHERE node_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM monitor_nodes WHERE id = ?').bind(id),
  ])
  return c.json({ ok: true })
})

monitor.route('/admin', admin)

export default monitor
