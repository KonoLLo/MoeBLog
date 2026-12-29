import type { Hono } from 'hono'
import { getSecret } from '../../lib/secret'
import type { Bindings } from '../../lib/types'

type Account = { userId: string; name: string; token: string }
type Server = { id: string; url: string; credential: string | null }
const text = new TextEncoder()

// 从站点密钥派生独立用途的密钥。每条授权绑定服务器 ID 和地址，不能移到别的服务器。
async function vault(env: Bindings, server: Server) {
  const secret = await getSecret(env, env.DB, 'session')
  const base = await crypto.subtle.importKey('raw', text.encode(secret), 'HKDF', false, ['deriveKey'])
  const key = await crypto.subtle.deriveKey({
    name: 'HKDF', hash: 'SHA-256', salt: text.encode(server.id), info: text.encode('MoeBLog/Emby/v1'),
  }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  const additionalData = text.encode(server.url)
  return {
    async seal(account: Account) {
      const iv = crypto.getRandomValues(new Uint8Array(12))
      const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, key,
        text.encode(JSON.stringify(account)))
      return btoa(String.fromCharCode(...iv, ...new Uint8Array(encrypted)))
    },
    async open(value: string): Promise<Account> {
      const data = Uint8Array.from(atob(value), c => c.charCodeAt(0))
      const raw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: data.subarray(0, 12), additionalData },
        key, data.subarray(12))
      return JSON.parse(new TextDecoder().decode(raw))
    },
  }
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
