import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { normalizeEmbyUrl, type EmbyServer } from '../../../shared/media/emby'
import type { Bindings } from '../../lib/types'
import { installEmbyAccess } from './embyAccess'

type Env = { Bindings: Bindings }
type Row = { id: string; name: string; url: string; enabled: number; is_default: number; bound: number }
const LIST = `SELECT id, name, url, enabled, is_default, credential IS NOT NULL AS bound
  FROM emby_servers ORDER BY rowid`

function list(rows: Row[]) {
  const servers: EmbyServer[] = rows.map(({ id, name, url, enabled, is_default, bound }) =>
    ({ id, name, url, enabled: !!enabled, isDefault: !!is_default, bound: !!bound }))
  return { servers }
}

// 首次启用、停用或删除默认服务器时，原子地选出列表中首个启用项。
async function change(c: Context<Env>, write: D1PreparedStatement, create = false) {
  const db = c.env.DB
  try {
    const [result, , saved] = await db.batch<Row>([
      write,
      db.prepare(`UPDATE emby_servers SET is_default = 1
        WHERE rowid = (SELECT MIN(rowid) FROM emby_servers WHERE enabled = 1)
          AND NOT EXISTS (SELECT 1 FROM emby_servers WHERE is_default = 1)`),
      db.prepare(LIST),
    ])
    if (!result.meta.changes) {
      if (create) return c.json({ error: '最多保存 20 台 Emby 服务器' }, 409)
      return c.json({ error: '服务器不存在或不可用，请重新加载' }, 404)
    }
    return c.json(list(saved.results), create ? 201 : 200)
  } catch (error) {
    if (String(error).includes('UNIQUE')) return c.json({ error: '该服务器地址已存在' }, 409)
    throw error
  }
}

/** 只挂在视频管理员路由下。普通编辑和列表接口不接收或返回凭据。 */
export function embyRoutes() {
  const app = new Hono<Env>()
  app.use('*', bodyLimit({ maxSize: 8192, onError: c => c.json({ error: '请求内容过大' }, 413) }))
  installEmbyAccess(app)
  app.get('/', async c => c.json(list((await c.env.DB.prepare(LIST).all<Row>()).results)))

  async function save(c: Context<Env>) {
    if (c.req.header('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
      return c.json({ error: '需要 JSON 请求' }, 415)
    const body = await c.req.json<Record<string, unknown>>().catch(() => null)
    if (!body || Object.keys(body).some(key => !['name', 'url', 'enabled'].includes(key)))
      return c.json({ error: '仅支持设置名称、地址和启用状态' }, 400)
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    const url = normalizeEmbyUrl(body.url)
    if (!name || name.length > 40) return c.json({ error: '请输入 1 至 40 字的服务器名称' }, 400)
    if (!url) return c.json({ error: '请输入 HTTPS 站点地址，请去掉账号、密码、参数和片段' }, 400)
    if (typeof body.enabled !== 'boolean') return c.json({ error: '请指定启用状态' }, 400)
    const enabled = Number(body.enabled)
    const db = c.env.DB
    const id = crypto.randomUUID()
    if (c.req.method === 'POST') {
      return change(c, db.prepare(`INSERT INTO emby_servers (id, name, url, enabled)
        SELECT ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM emby_servers) < 20`)
        .bind(id, name, url, enabled), true)
    }
    // 更换地址时同步解除绑定并分配新 ID，客户端不能将旧登录态带到新地址。
    return change(c, db.prepare(`UPDATE emby_servers SET id = CASE WHEN url = ? THEN id ELSE ? END,
      credential = CASE WHEN url = ? THEN credential ELSE NULL END,
      name = ?, url = ?, enabled = ?, is_default = is_default AND ? WHERE id = ?`)
      .bind(url, id, url, name, url, enabled, enabled, c.req.param('id')))
  }
  app.post('/', save)
  app.put('/:id', save)
  app.put('/:id/default', c => {
    const id = c.req.param('id')
    return change(c, c.env.DB.prepare(`UPDATE emby_servers SET is_default = (id = ?)
      WHERE (is_default = 1 OR id = ?) AND EXISTS (SELECT 1 FROM emby_servers WHERE id = ? AND enabled = 1)`)
      .bind(id, id, id))
  })
  app.delete('/:id', c => change(c, c.env.DB.prepare('DELETE FROM emby_servers WHERE id = ?').bind(c.req.param('id'))))
  return app
}
