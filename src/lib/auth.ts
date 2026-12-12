import type { Context, MiddlewareHandler } from 'hono'
import { getCookie, setCookie, deleteCookie } from 'hono/cookie'
import type { Bindings } from './types'
import { getSecret } from './secret'

type Env = { Bindings: Bindings }

const COOKIE = 'moehub_session'
const SESSION_TTL = 7 * 24 * 3600

const enc = new TextEncoder()

async function hmac(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payload))
  let bin = ''
  for (const b of new Uint8Array(sig)) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** 常量时间比较，避免通过响应时间猜密码 */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

export async function issueSession(env: Bindings, db: D1Database): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL
  const secret = await getSecret(env, db, 'session')
  return `${exp}.${await hmac(secret, String(exp))}`
}

export async function validSession(env: Bindings, db: D1Database, token: string | undefined): Promise<boolean> {
  if (!token) return false
  const dot = token.indexOf('.')
  if (dot < 1) return false

  const exp = Number(token.slice(0, dot))
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false

  const secret = await getSecret(env, db, 'session')
  return safeEqual(token.slice(dot + 1), await hmac(secret, String(exp)))
}

/** 首次部署的默认密码。登录后可以在后台改，改完存哈希，之后默认密码就不再生效 */
export const DEFAULT_PASSWORD = 'admin'

async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', enc.encode(text))
  let out = ''
  for (const b of new Uint8Array(buf)) out += b.toString(16).padStart(2, '0')
  return out
}

/**
 * 密码来源按优先级：后台改过的（数据库里存的是加盐哈希）> 环境变量 ADMIN_PASSWORD > 默认 admin。
 * 这样一键部署不用先配密钥也能登录，登录后再自己改。
 */
export async function verifyPassword(env: Bindings, db: D1Database, input: string): Promise<boolean> {
  const row = await db
    .prepare("SELECT value FROM site_config WHERE key = 'admin_password_hash'")
    .first<{ value: string }>()

  if (row?.value) {
    const [salt, hash] = row.value.split(':')
    if (!salt || !hash) return false
    return safeEqual(await sha256(salt + input), hash)
  }

  return safeEqual(input, env.ADMIN_PASSWORD || DEFAULT_PASSWORD)
}

export async function setPassword(db: D1Database, next: string): Promise<void> {
  const salt = crypto.randomUUID()
  const hash = await sha256(salt + next)
  await db
    .prepare(
      `INSERT INTO site_config (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind('admin_password_hash', `${salt}:${hash}`, Math.floor(Date.now() / 1000))
    .run()
}

export function setSessionCookie(c: Context<Env>, token: string): void {
  setCookie(c, COOKIE, token, {
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_TTL,
    secure: c.req.url.startsWith('https://'),
  })
}

export function clearSessionCookie(c: Context<Env>): void {
  deleteCookie(c, COOKIE, { path: '/' })
}

export async function isAdmin(c: Context<Env>): Promise<boolean> {
  return validSession(c.env, c.env.DB, getCookie(c, COOKIE))
}

export function requireAdmin(): MiddlewareHandler<Env> {
  return async (c, next) => {
    if (!(await isAdmin(c))) return c.json({ error: '需要登录' }, 401)
    await next()
  }
}
