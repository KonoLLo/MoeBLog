import type { Hono } from 'hono'
import { credentialVault } from '../../lib/credentialVault'
import type { Bindings } from '../../lib/types'

type Account = { userId: string; name: string; token: string }
type Server = { id: string; url: string }
type BoundServer = Server & { credential: string }
type SessionServer = BoundServer & { name: string; is_default: number }

function vault(env: Bindings, server: Server) {
  return credentialVault<Account>(env, 'Emby', server.id, server.url)
}

async function readAccess(env: Bindings, server: BoundServer) {
  const { userId, name, token } = await (await vault(env, server)).open(server.credential)
  return { id: server.id, url: server.url, userId, name, token }
}

// 只挂在 requireAdmin() 之后。列表和普通视频配置均不返回授权信息。
export function installEmbyAccess(app: Hono<{ Bindings: Bindings }>) {
  // 视频页只需要一台影库。首选不可用时沿用默认项、添加顺序的选择规则。
  app.get('/session', async c => {
    const preferred = c.req.query('preferred') ?? ''
    if ((preferred && !/^[\w-]{1,128}$/.test(preferred)) || (c.req.queries('preferred')?.length ?? 0) > 1)
      return c.json({ error: '首选影库 ID 无效' }, 400)
    const row = await c.env.DB.prepare(`SELECT id, name, url, is_default, credential FROM emby_servers
      WHERE enabled = 1 AND credential IS NOT NULL
      ORDER BY (id = ?) DESC, is_default DESC, rowid LIMIT 1`).bind(preferred).first<SessionServer>()
    if (!row) return c.json({ server: null })
    const server = { id: row.id, name: row.name, url: row.url, enabled: true, bound: true, isDefault: !!row.is_default }
    try {
      return c.json({ server, access: await readAccess(c.env, row) })
    } catch {
      return c.json({ error: '无法读取授权，请在后台重新绑定 Emby 账号' }, 409)
    }
  })

  app.post('/:id/bind', async c => {
    if (c.req.header('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
      return c.json({ error: '需要 JSON 请求' }, 415)
    const body = await c.req.json<Record<string, unknown>>().catch(() => null)
    if (!body || Object.keys(body).some(key => !['userId','name','token','url'].includes(key)))
      return c.json({ error: '只接受 Emby 用户授权' }, 400)
    const { userId, name, token, url } = body
    if (typeof userId !== 'string' || !/^[\w-]{1,128}$/.test(userId) ||
        typeof name !== 'string' || !name.trim() || name.length > 128 ||
        typeof token !== 'string' || !/^[\x21-\x7e]{1,2048}$/.test(token) || typeof url !== 'string')
      return c.json({ error: 'Emby 授权信息无效' }, 400)
    const id = c.req.param('id')
    const encrypted = await (await vault(c.env, { id, url })).seal({ userId, name, token })
    const result = await c.env.DB.prepare('UPDATE emby_servers SET credential = ? WHERE id = ? AND url = ? AND enabled = 1')
      .bind(encrypted, id, url).run()
    if (!result.meta.changes) return c.json({ error: '服务器已变更或停用，请刷新设置' }, 409)
    return c.json({ ok: true })
  })

  app.delete('/:id/bind', async c => {
    const result = await c.env.DB.prepare('UPDATE emby_servers SET credential = NULL WHERE id = ?')
      .bind(c.req.param('id')).run()
    if (!result.meta.changes) return c.json({ error: '服务器不存在' }, 404)
    return c.json({ ok: true })
  })

  app.get('/:id/access', async c => {
    const server = await c.env.DB.prepare('SELECT id, url, credential FROM emby_servers WHERE enabled = 1 AND id = ? AND credential IS NOT NULL')
      .bind(c.req.param('id')).first<BoundServer>()
    if (!server?.credential) return c.json({ error: '影库未绑定或已停用' }, 404)
    try {
      return c.json(await readAccess(c.env, server))
    } catch {
      return c.json({ error: '无法读取授权，请在后台重新绑定 Emby 账号' }, 409)
    }
  })
}
