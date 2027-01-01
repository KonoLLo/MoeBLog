import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { Bindings } from '../../lib/types'
import { rateLimit } from '../../lib/ratelimit'
import { linkAddress, linkFormError, linkStatuses, type FriendLink, type LinkApplication } from '../../../shared/friendLinks'

type Env = { Bindings: Bindings }
export const publicLinks = new Hono<Env>()
export const adminLinks = new Hono<Env>()
const limit = bodyLimit({ maxSize: 12_288, onError: c => c.json({ error: '申请内容过长' }, 413) })
const pageSize = 24
function offset(raw?: string) {
  const page = Number(raw)
  return Number.isSafeInteger(page) && page > 0 && page <= 100000 ? (page - 1) * pageSize : 0
}

publicLinks.get('/', async c => {
  // 申请说明只在后台读取。首页和其他路由不预取友链。
  const { results } = await c.env.DB.prepare(
    "SELECT id,name,url,description,logo FROM friend_links WHERE status='approved' ORDER BY id DESC LIMIT ? OFFSET ?",
  ).bind(pageSize + 1, offset(c.req.query('page'))).all<FriendLink>()
  c.header('Cache-Control', 'no-store')
  return c.json({ items: results.slice(0, pageSize), hasNext: results.length > pageSize })
})

publicLinks.post('/', rateLimit(5, 10 * 60_000, 'friend-link-apply'), limit, async c => {
  if (c.req.header('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return c.json({ error: '请使用友链申请表提交' }, 415)
  }
  const body = await c.req.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: '申请格式有误' }, 400)
  const field = (key: string) => typeof body[key] === 'string' ? body[key].trim() : ''
  const form = { name: field('name'), url: field('url'), description: field('description'), logo: field('logo'), note: field('note') }
  const error = linkFormError(form)
  if (error) return c.json({ error }, 400)
  // 状态由数据库固定为待审核。唯一索引同时阻止并发重复提交，拒绝后可重新申请。
  const result = await c.env.DB.prepare(
    'INSERT INTO friend_links (name,url,description,logo,note,created_at) VALUES (?,?,?,?,?,?) ON CONFLICT DO NOTHING',
  ).bind(form.name, linkAddress(form.url), form.description, linkAddress(form.logo, true), form.note, Math.floor(Date.now()/1000)).run()
  if (!result.meta.changes) return c.json({ error: '该地址已在审核中或已展示，无需重复申请' }, 409)
  return c.json({ ok: true }, 201)
})

// 挂载于 blog/admin 的 requireAdmin 中间件之后。
adminLinks.use('*', async (c, next) => {
  c.header('Cache-Control', 'private, no-store')
  await next()
})
adminLinks.get('/', async c => {
  const status = linkStatuses.find(s => s === (c.req.query('status') ?? 'pending'))
  if (!status) return c.json({ error: '无效的审核状态' }, 400)
  const { results } = await c.env.DB.prepare(
    'SELECT id,name,url,description,logo,note,status,created_at FROM friend_links WHERE status=? ORDER BY id DESC LIMIT ? OFFSET ?',
  ).bind(status, pageSize + 1, offset(c.req.query('page'))).all<LinkApplication>()
  return c.json({ items: results.slice(0, pageSize), hasNext: results.length > pageSize })
})

adminLinks.put('/:id', limit, async c => {
  const id = Number(c.req.param('id'))
  const body = await c.req.json().catch(() => null)
  const status = body?.status
  if (!Number.isSafeInteger(id) || id < 1 || (status !== 'approved' && status !== 'rejected')) {
    return c.json({ error: '审核参数无效' }, 400)
  }
  const result = await c.env.DB.prepare("UPDATE friend_links SET status=? WHERE id=? AND status='pending'").bind(status, id).run()
  if (!result.meta.changes) return c.json({ error: '该申请已处理或不存在' }, 409)
  return c.json({ ok: true })
})

adminLinks.delete('/:id', async c => {
  const id = Number(c.req.param('id'))
  if (!Number.isSafeInteger(id) || id < 1) return c.json({ error: '无效的友链编号' }, 400)
  const result = await c.env.DB.prepare("DELETE FROM friend_links WHERE id=? AND status<>'pending'").bind(id).run()
  if (!result.meta.changes) return c.json({ error: '友链已移除或尚未审核' }, 409)
  return c.json({ ok: true })
})
