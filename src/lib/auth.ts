import type { Context, MiddlewareHandler } from 'hono'
import { getCookie, setCookie, deleteCookie } from 'hono/cookie'
import type { Bindings } from './types'
import { getSecret } from './secret'
import { safeEqual } from './net'

type Env = { Bindings: Bindings }

const COOKIE = 'moehub_session'
const SESSION_TTL = 7 * 24 * 3600

const enc = new TextEncoder()

function bytesToB64url(bytes: Uint8Array): string {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function b64urlToBytes(s: string): Uint8Array {
  const b = s.replace(/-/g, '+').replace(/_/g, '/')
  const pad = b + '='.repeat((4 - (b.length % 4)) % 4)
  const bin = atob(pad)
  return Uint8Array.from(bin, (c) => c.charCodeAt(0))
}

async function hmac(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payload))
  return bytesToB64url(new Uint8Array(sig))
}

const SESSION_EPOCH_KEY = 'session_epoch'

async function readEpoch(db: D1Database): Promise<number> {
  const row = await db
    .prepare("SELECT value FROM site_config WHERE key = 'session_epoch'")
    .first<{ value: string }>()
  const n = Number(row?.value ?? 0)
  return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : 0
}

export async function bumpSessionEpoch(db: D1Database): Promise<void> {
  await db
    .prepare(
      `INSERT INTO site_config (key, value, updated_at) VALUES (?, '1', ?)
       ON CONFLICT(key) DO UPDATE SET
         value = CAST(COALESCE(CAST(value AS INTEGER), 0) + 1 AS TEXT),
         updated_at = excluded.updated_at`,
    )
    .bind(SESSION_EPOCH_KEY, Math.floor(Date.now() / 1000))
    .run()
}

export async function issueSession(env: Bindings, db: D1Database): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL
  const epoch = await readEpoch(db)
  const secret = await getSecret(env, db, 'session')
  const sig = await hmac(secret, `v2.${exp}.${epoch}`)
  return `v2.${exp}.${epoch}.${sig}`
}

export async function validSession(env: Bindings, db: D1Database, token: string | undefined): Promise<boolean> {
  if (!token) return false
  const parts = token.split('.')
  const now = Math.floor(Date.now() / 1000)
  const secret = await getSecret(env, db, 'session')

  let exp: number
  let epoch: number
  let sig: string

  if (parts.length === 4 && parts[0] === 'v2') {
    exp = Number(parts[1])
    epoch = Number(parts[2])
    sig = parts[3]
    if (!Number.isInteger(exp) || !Number.isInteger(epoch) || epoch < 0 || exp < now) return false
    const expect = await hmac(secret, `v2.${exp}.${epoch}`)
    if (!safeEqual(sig, expect)) return false
    try {
      return epoch === (await readEpoch(db))
    } catch {
      return false
    }
  }

  if (parts.length === 2) {
    exp = Number(parts[0])
    sig = parts[1]
    if (!Number.isInteger(exp) || exp < now) return false
    const expect = await hmac(secret, String(exp))
    if (!safeEqual(sig, expect)) return false
    try {
      return (await readEpoch(db)) === 0
    } catch {
      return false
    }
  }

  return false
}

async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', enc.encode(text))
  let out = ''
  for (const b of new Uint8Array(buf)) out += b.toString(16).padStart(2, '0')
  return out
}

const PBKDF2_PREFIX = 'pbkdf2-sha256$'
const PBKDF2_ITERATIONS = 100_000

async function pbkdf2(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    key,
    256,
  )
  return new Uint8Array(bits)
}

/**
 * 密码来源按优先级：后台改过的（数据库里存的是加盐哈希）> 环境变量 ADMIN_PASSWORD；未配置则拒绝登录。
 * 兼容旧版 salt:sha256 和现行 pbkdf2-sha256$... 两种格式。
 */
export async function verifyPassword(env: Bindings, db: D1Database, input: string): Promise<boolean> {
  const row = await db
    .prepare("SELECT value FROM site_config WHERE key = 'admin_password_hash'")
    .first<{ value: string }>()

  if (row?.value) {
    const stored = row.value
    if (stored.startsWith(PBKDF2_PREFIX)) {
      const parts = stored.split('$')
      if (parts.length !== 4) return false
      const iterations = Number(parts[1])
      if (!Number.isInteger(iterations) || iterations < 10_000 || iterations > 1_000_000) return false
      try {
        const salt = b64urlToBytes(parts[2])
        const hash = bytesToB64url(await pbkdf2(input, salt, iterations))
        return safeEqual(hash, parts[3])
      } catch {
        return false
      }
    }
    const colon = stored.indexOf(':')
    if (colon <= 0) return false
    const salt = stored.slice(0, colon)
    const hash = stored.slice(colon + 1)
    return safeEqual(await sha256(salt + input), hash)
  }

  return !!env.ADMIN_PASSWORD && safeEqual(input, env.ADMIN_PASSWORD)
}

export async function setPassword(db: D1Database, next: string): Promise<void> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const hash = await pbkdf2(next, salt, PBKDF2_ITERATIONS)
  const value = `${PBKDF2_PREFIX}${PBKDF2_ITERATIONS}$${bytesToB64url(salt)}$${bytesToB64url(hash)}`
  await db
    .prepare(
      `INSERT INTO site_config (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind('admin_password_hash', value, Math.floor(Date.now() / 1000))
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

/** 仅用来排除确定没有会话的访客，不代表已登录。 */
export function hasSessionCookie(c: Context<Env>): boolean {
  return !!getCookie(c, COOKIE)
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
