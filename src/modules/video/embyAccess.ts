import type { Hono } from 'hono'
import { credentialVault } from '../../lib/credentialVault'
import type { Bindings } from '../../lib/types'

type Account = { userId: string; name: string; token: string }
type Server = { id: string; url: string; credential: string | null }

function vault(env: Bindings, server: Server) {
  return credentialVault<Account>(env, 'Emby', server.id, server.url)
}

// 只挂在 requireAdmin() 之后。列表和普通视频配置均不返回授权信息。
export function installEmbyAccess(app: Hono<{ Bindings: Bindings }>) {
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
    const encrypted = await (await vault(c.env, { id, url, credential: null })).seal({ userId, name, token })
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
    const server = await c.env.DB.prepare('SELECT id, url, credential FROM emby_servers WHERE enabled = 1 AND id = ?')
      .bind(c.req.param('id')).first<Server>()
    if (!server?.credential) return c.json({ error: '影库未绑定或已停用' }, 404)
    try {
      const account = await (await vault(c.env, server)).open(server.credential)
      return c.json({ id: server.id, url: server.url, ...account })
    } catch {
      return c.json({ error: '无法读取授权，请在后台重新绑定 Emby 账号' }, 409)
    }
  })
}
