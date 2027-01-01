import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { Bindings } from './lib/types'
import { rateLimit } from './lib/ratelimit'
import { ensureSchema } from './lib/schema'
import {
  bumpSessionEpoch,
  clearSessionCookie,
  hasSessionCookie,
  isAdmin,
  issueSession,
  setPassword,
  setSessionCookie,
  verifyPassword,
} from './lib/auth'
import blog from './modules/blog'
import rss from './modules/blog/rss'
import seo from './modules/blog/seo'
import meta from './modules/meta'
import video from './modules/video'
import drive from './modules/drive'
import ai from './modules/ai'
import img from './modules/img'
import comic from './modules/comic'
import read from './modules/read'
import listen from './modules/listen'
import { handleStream } from './modules/video/proxy'
import { handleFetch } from './modules/proxy/fetch'
import extra from './modules/extra'
import monitor from './modules/monitor'
import progress from './modules/progress'
import dnshe, { runDnsheSchedule } from './modules/dnshe'
import { siteBootstrap } from './lib/bootstrap'
import { maintenanceApiResponse, readMaintenance, renderMaintenanceHtml } from './lib/maintenance'
import maintenance, { MAINTENANCE_CRON, runMaintenance } from './modules/maintenance'

declare module 'hono' {
  interface ContextVariableMap {
    publicConfig?: Record<string, string>
  }
}

const app = new Hono<{ Bindings: Bindings }>()

// Workers 可能复用原始 bindings，每个请求单独持有用于合并缓存读取的标识。
app.use('*', async (c, next) => {
  c.env = { ...c.env }
  await next()
})

function logError(message: string, err: unknown, extra: Record<string, unknown> = {}): void {
  const detail = err instanceof Error ? { error: err.message, stack: err.stack?.slice(0, 1200) } : { error: String(err) }
  console.error('[moehub]', JSON.stringify({ level: 'error', message, ...extra, ...detail }))
}

app.onError((err, c) => {
  const requestId = crypto.randomUUID()
  logError('unhandled error', err, {
    requestId,
    method: c.req.method,
    path: c.req.path,
  })
  const res = c.json({ error: '服务器内部错误' }, 500, { 'Content-Type': 'application/json; charset=utf-8' })
  res.headers.set('X-Request-Id', requestId)
  if (c.req.path === '/proxy/fetch') {
    res.headers.set('X-Moe-Response-Origin', 'gateway')
    res.headers.set('Cache-Control', 'no-store')
  }
  return res
})

/** 统一给 JSON 响应补 charset，避免部分手机 WebView 把 UTF-8 错误信息解成乱码。 */
app.use('*', async (c, next) => {
  await next()
  const ct = c.res?.headers.get('content-type')
  if (ct && /^application\/json(?:\s*;|$)/i.test(ct) && !/charset=/i.test(ct)) {
    c.res.headers.set('Content-Type', `${ct}; charset=utf-8`)
  }
})

app.use('/api/*', rateLimit())
// 转发要 600/分钟：一页漫画封面或一章正文就是几十上百张图，每张都要过一次 /proxy/fetch，
// 60 的额度连一页列表都撑不住。转发本身有签名密钥把着，放宽只影响滥用时的量级。
app.use('/proxy/*', rateLimit(600))

// 首次使用数据库时检查表结构，成功后由 ensureSchema 缓存一天，失败时短暂退避。
let schemaRetryAt = 0
app.use('*', async (c, next) => {
  const path = c.req.path
  const needsDb =
    (path.startsWith('/api/') && path !== '/api/health') ||
    path.startsWith('/proxy/') ||
    path === '/rss.xml' ||
    path === '/sitemap.xml' ||
    path === '/robots.txt'
  if (needsDb && Date.now() >= schemaRetryAt) {
    try {
      await ensureSchema(c.env.DB)
    } catch (err) {
      schemaRetryAt = Date.now() + 30_000
      logError('schema check failed', err, { path })
    }
  }
  await next()
})

/** 维护模式：非管理员访问前台时返回 503 维护页；后台、登录、健康检查和静态资源不受限。 */
app.use('*', async (c, next) => {
  const path = c.req.path
  if (
    // 探针在节点鉴权查询中一并检查维护开关，避免定时上报反复回填站点配置。
    (path === '/api/monitor/report' && c.req.method === 'POST') ||
    path === '/admin' ||
    path.startsWith('/admin/') ||
    path.startsWith('/api/auth/') ||
    path === '/api/health' ||
    path === '/api/site-config' ||
    path.startsWith('/api/blog/admin/') ||
    path.startsWith('/assets/') ||
    path.startsWith('/fonts/') ||
    path === '/favicon.svg' ||
    path === '/logo.png'
  ) {
    return next()
  }

  const cfg = await readMaintenance(c.env)
  if (cfg.publicConfig) c.set('publicConfig', cfg.publicConfig)
  if (!cfg.enabled) return next()
  if (await isAdmin(c)) return next()

  if (path.startsWith('/api/') || path.startsWith('/proxy/')) {
    return maintenanceApiResponse(cfg.message)
  }
  return new Response(renderMaintenanceHtml(cfg), {
    status: 503,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Retry-After': '300',
    },
  })
})

app.get('/api/health', (c) => c.json({ ok: true }))

// 兼容旧版页面及已保存的站内图标地址。
app.get('/favicon.svg', (c) => c.redirect('/logo.png', 301))

/* ---------- 登录 ---------- */
// 登录失败计数：只统计失败，成功的登录不受影响。
// 否则输错几次之后，连正确密码也会被限流挡住。
const loginFails = new Map<string, { count: number; reset: number }>()
const LOGIN_WINDOW = 60_000
const LOGIN_MAX_FAILS = 5
let loginSweepAt = 0

function sweepLoginFails(now: number): void {
  if (now - loginSweepAt < LOGIN_WINDOW && loginFails.size < 5000) return
  loginSweepAt = now
  for (const [ip, bucket] of loginFails) {
    if (now >= bucket.reset) loginFails.delete(ip)
  }
  if (loginFails.size > 5000) {
    for (const ip of loginFails.keys()) {
      if (loginFails.size <= 4000) break
      loginFails.delete(ip)
    }
  }
}

const authBodyLimit = bodyLimit({ maxSize: 4096, onError: (c) => c.json({ error: '请求体太大' }, 413) })
app.post('/api/auth/login', authBodyLimit, async (c) => {
  const ip = c.req.header('CF-Connecting-IP') ?? 'local'
  const now = Date.now()
  sweepLoginFails(now)
  const bucket = loginFails.get(ip)

  if (bucket && now < bucket.reset && bucket.count >= LOGIN_MAX_FAILS) {
    c.header('Retry-After', String(Math.ceil((bucket.reset - now) / 1000)))
    return c.json({ error: '失败次数过多，请一分钟后再试' }, 429)
  }

  let body: { password?: unknown }
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: '请求格式错误' }, 400)
  }

  if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.password !== 'string') return c.json({ error: '请求格式错误' }, 400)
  const password = body.password
  if (password.length > 512 || !(await verifyPassword(c.env, c.env.DB, password))) {
    const b = bucket && now < bucket.reset ? bucket : { count: 0, reset: now + LOGIN_WINDOW }
    b.count++
    loginFails.set(ip, b)
    return c.json({ error: '密码不对' }, 401)
  }

  loginFails.delete(ip)
  setSessionCookie(c, await issueSession(c.env, c.env.DB))
  return c.json({ ok: true })
})

app.post('/api/auth/logout', async (c) => {
  try {
    if (await isAdmin(c)) await bumpSessionEpoch(c.env.DB)
  } catch {
    // 登出始终清 Cookie
  }
  clearSessionCookie(c)
  return c.json({ ok: true })
})

app.get('/api/auth/me', async (c) => c.json({ admin: await isAdmin(c) }))

/** 改密码。要登录态，并且再验一次当前密码 */
app.post('/api/auth/password', authBodyLimit, async (c) => {
  if (!(await isAdmin(c))) return c.json({ error: '需要登录' }, 401)

  let body: { current?: unknown; next?: unknown }
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: '请求格式错误' }, 400)
  }

  if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.next !== 'string' || typeof body.current !== 'string') return c.json({ error: '请求格式错误' }, 400)
  const next = body.next
  if (next.length < 8 || next.length > 512) return c.json({ error: '新密码需要 8–512 位' }, 400)

  if (!(await verifyPassword(c.env, c.env.DB, body.current))) {
    return c.json({ error: '当前密码不对' }, 401)
  }

  await setPassword(c.env.DB, next)
  await bumpSessionEpoch(c.env.DB)
  setSessionCookie(c, await issueSession(c.env, c.env.DB))
  return c.json({ ok: true })
})

/* ---------- 模块 ---------- */
// 新增模块 = src/modules/xxx/ + 这里加一行 app.route() + 部署
app.route('/api/blog', blog)
app.route('/', rss)
app.route('/', seo)
app.route('/api', meta)
app.route('/api/video', video)
app.route('/api/drive', drive)
app.route('/api/ai', ai)
app.route('/api/img', img)
app.route('/api/comic', comic)
app.route('/api/read', read)
app.route('/api/listen', listen)
app.route('/api/extra', extra)
app.route('/api/monitor', monitor)
app.route('/api/dnshe/admin', dnshe)
app.route('/api/media-progress', progress)
app.route('/api/maintenance', maintenance)
app.get('/proxy/stream/:key', handleStream)
app.all('/proxy/fetch', handleFetch)

// 兜底必须放在具体路由之后，否则会抢走已注册接口的匹配
app.all('/api/*', (c) => c.json({ error: '接口不存在' }, 404))
app.all('/proxy/*', (c) => c.json({ error: '代理路径不存在' }, 404))

const SPA_ROUTES = new Set([
  '',
  'index.html',
  'blog',
  'blog/post',
  'video',
  'video/emby',
  'drive',
  'comic',
  'tavern',
  'read',
  'listen',
  'gallery',
  'monitor',
  'play',
  'gba',
  'links',
  'about',
  'admin',
])

function spaStatus(path: string): number {
  const clean = path.replace(/^\/+|\/+$/g, '')
  return SPA_ROUTES.has(clean) ? 200 : 404
}

// 单页应用：非接口路径一律返回 index.html，由前端路由接管。
// 注意 assets 的 not_found_handling 必须保持 none，
// 否则 /api/* 找不到静态文件时会直接返回 404.html，走不到 Worker 路由。
app.notFound(async (c) => {
  const path = c.req.path

  if (path.startsWith('/api/') || path.startsWith('/proxy/')) {
    return c.json({ error: '接口不存在' }, 404)
  }

  // 带扩展名的是静态资源，找不到就老实 404，别返回 HTML 冒充
  if (/\.[a-z0-9]+$/i.test(path) && !path.endsWith('.html')) {
    return c.json({ error: '资源不存在' }, 404)
  }

  if (path.replace(/\/+$/, '').toLowerCase() === '/video/emby') {
    c.header('Cache-Control', 'private, no-store')
    if (!await isAdmin(c)) return c.redirect('/video/', 302)
  }
  const res = await c.env.ASSETS.fetch(new Request(new URL('/index.html', c.req.url)))
  const headers = new Headers(res.headers)
  // 旧 index.html 会指向本次构建已经删除的 /assets/* 入口，缓存旧 HTML 会直接白屏
  headers.set('Cache-Control', 'no-store')
  headers.set('CDN-Cache-Control', 'no-store')
  const status = spaStatus(path)
  const config = c.get('publicConfig')
  const html = new Response(res.body, { status, headers })
  if (!config || status !== 200 || !res.ok || c.req.method !== 'GET') return html

  // 复用维护模式检查读过的公开配置。只在首页默认页提前请求列表，和入口 JS 并行。
  const head = siteBootstrap(config, path === '/' && !c.req.query('page'), !hasSessionCookie(c))
  if (!head) return html
  html.headers.delete('ETag')
  html.headers.delete('Content-Length')
  return new HTMLRewriter()
    // 放在 viewport 之后、阻塞渲染的样式和入口脚本之前。
    .on('meta[name="theme-color"]', { element(el) { el.after(head, { html: true }) } })
    .transform(html)
})

export default Object.assign(app, {
  scheduled(controller: ScheduledController, env: Bindings, ctx: ExecutionContext) {
    const now = new Date(controller.scheduledTime)
    ctx.waitUntil(controller.cron === MAINTENANCE_CRON ? runMaintenance(env, now) : runDnsheSchedule(env, now, controller.cron))
  },
})
