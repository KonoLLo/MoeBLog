import { Hono } from 'hono'
import type { Bindings } from '../../lib/types'
import { requireAdmin } from '../../lib/auth'
import { cached, invalidate } from '../../lib/cache'
import { publicSourceLevels, setSourceSpecial } from '../../lib/sourceLevel'
import { parseHttpReferer, parsePublicHttpUrl } from '../../lib/net'
import { makeFetchKey, type FetchScope } from '../proxy/fetch'
import {
  BOOK_CONFIG_SUMMARY_COLUMNS,
  allowedHostsForSource,
  bookConfigSummary,
  isHostAllowed,
  parseConfigUpdate,
  invalidateSourceConfig,
  type ConfigField,
  type SourceSecretColumns,
} from '../../lib/sourceConfig'
import { LOGIN_PREVIEW_MAX_BYTES, summarizeReaderLoginPreview } from '../../lib/readerLoginPreview'
import { aliceLogin, bookCredentialAuthBase, fetchAliceCaptcha, hasBookAccountLogin, inspectBookLogin } from '../../lib/bookAuth'

const read = new Hono<{ Bindings: Bindings }>()

/** 启用的书源：规则 JSON 一起给前端，前端负责解析 */
read.get('/sources', async (c) => {
  // 整份规则集进 KV，后台写操作会清键；避免每次进小说页都重读 D1 并序列化
  const sources = await cached(c.env, 'read-sources-v2', 3600, async () => {
    const { results } = await c.env.DB.prepare(
      'SELECT id, name, source_url, rule_json, is_special FROM book_sources WHERE enabled = 1 ORDER BY COALESCE(sort_order, id), id',
    ).all()
    return results ?? []
  })
  /** 同漫画源：给浏览器 5 分钟缓存，再进小说页不必重跑一趟跨洋请求 */
  c.header('Cache-Control', 'public, max-age=300, stale-while-revalidate=3600')
  return c.json({ sources })
})

/** 搜索前读取轻量分类，避免浏览器/脚本长缓存影响最新管理员分级。 */
read.get('/source-levels', async c => {
  c.header('Cache-Control', 'private, no-store')
  return c.json({ sources: await publicSourceLevels(c.env.DB, 'book_sources') })
})

read.post('/sign', async (c) => {
  let body: { base?: unknown; referer?: unknown; sourceId?: unknown; sourceKey?: unknown }
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: '请求格式错误' }, 400)
  }

  const base = String(body.base ?? '').trim()
  let referer = String(body.referer ?? '').trim()
  const sourceId = Number(body.sourceId)
  const sourceKey = String(body.sourceKey ?? '').trim()

  const parsedBase = parsePublicHttpUrl(base)
  if (!parsedBase) return c.json({ error: '主地址不合法' }, 400)
  if (referer) {
    const parsedReferer = parseHttpReferer(referer)
    if (!parsedReferer) return c.json({ error: 'Referer 不合法' }, 400)
    referer = parsedReferer.toString()
  }

  let scope: FetchScope | undefined
  let ttl = 600
  if (Number.isInteger(sourceId) || sourceKey) {
    const row = Number.isInteger(sourceId)
      ? await c.env.DB.prepare('SELECT id, source_url, rule_json FROM book_sources WHERE id = ? AND enabled = 1')
          .bind(sourceId)
          .first<{ id: number; source_url: string; rule_json: string }>()
      : await c.env.DB.prepare('SELECT id, source_url, rule_json FROM book_sources WHERE source_url = ? AND enabled = 1')
          .bind(sourceKey)
          .first<{ id: number; source_url: string; rule_json: string }>()
    if (!row) return c.json({ error: '书源不可用' }, 403)
    if (isHostAllowed(base, allowedHostsForSource('book', { source_url: row.source_url, rule_json: row.rule_json }))) {
      scope = { kind: 'book', id: row.id }
      ttl = 3600
    }
  }

  const key = await makeFetchKey(c.env, c.env.DB, parsedBase.toString(), referer, ttl, scope)
  return c.json({ key, ttl })
})

const admin = new Hono<{ Bindings: Bindings }>()
admin.use('*', requireAdmin())
admin.use('*', async(c,next)=>{ await next(); c.header('Cache-Control','private, no-store') })
/** 写操作后统一清源缓存，挂中间件是为了让以后新增的写接口自动生效 */
admin.use('*', async (c, next) => {
  await next()
  if (c.req.method !== 'GET' && c.res.status < 400) await invalidate(c.env, 'read-sources-v2')
})

const BOOK_LOGIN_COLUMNS = `
  CASE WHEN json_valid(rule_json) THEN json_extract(rule_json, '$.loginUrl') ELSE NULL END AS _login_url,
  CASE WHEN json_valid(rule_json) THEN
    CASE WHEN COALESCE(TRIM(json_extract(rule_json, '$.loginUi')), '') NOT IN ('', '[]', '{}') THEN 1 ELSE 0 END
    ELSE 0 END AS _login_ui`

// Admin list needs only a capability summary, not the actual source login code.
function summarizeLogin<T extends Record<string,unknown>>(row: T) {
  const {_login_url,_login_ui,...rest}=row
  const login=inspectBookLogin(_login_url,Boolean(_login_ui),String(rest.source_url??''))
  return {...rest,has_account_login:login.mode==='captcha'?1:0,login_mode:login.mode,login_page:login.page??null}
}
const BOOK_CONFIG_SELECT_COLUMNS = 'headers, cookie, token, account, password, refresh_token, token_expires_at, auth_error'

const LOGIN_CONTROL_RE = /[\u0000-\u001f\u007f]/

function parseBookLoginInput(body: Record<string, unknown>):
  | { ok: true; value: { account: string; password: string; captchaId: string; captchaAnswer: string } }
  | { ok: false; error: string } {
  const account = typeof body.account === 'string' ? body.account.trim() : ''
  const password = typeof body.password === 'string' ? body.password : ''
  const captchaId = typeof body.captcha_id === 'string' ? body.captcha_id.trim() : ''
  const captchaAnswer = typeof body.captcha_answer === 'string' ? body.captcha_answer.trim() : ''
  if (!account) return { ok: false, error: '请输入邮箱' }
  if (account.length > 256 || LOGIN_CONTROL_RE.test(account)) return { ok: false, error: '邮箱格式不合法' }
  if (!password.trim()) return { ok: false, error: '请输入密码' }
  if (password.length > 512 || LOGIN_CONTROL_RE.test(password)) return { ok: false, error: '密码格式不合法' }
  if (!captchaId) return { ok: false, error: '缺少验证码标识，请重新获取验证码' }
  if (captchaId.length > 256 || LOGIN_CONTROL_RE.test(captchaId)) return { ok: false, error: '验证码标识不合法' }
  if (!captchaAnswer) return { ok: false, error: '请输入图片验证码' }
  if (captchaAnswer.length > 64 || LOGIN_CONTROL_RE.test(captchaAnswer)) return { ok: false, error: '验证码格式不合法' }
  return { ok: true, value: { account, password, captchaId, captchaAnswer } }
}

admin.get('/sources', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT id, name, source_url, enabled, is_special, length(rule_json) AS rule_size,
      ${BOOK_CONFIG_SUMMARY_COLUMNS}, ${BOOK_LOGIN_COLUMNS}, last_checked_at, last_latency_ms
     FROM book_sources ORDER BY COALESCE(sort_order, id), id`,
  ).all()
  return c.json({ sources: (results ?? []).map(summarizeLogin) })
})

/** 更新源配置：缺省或空字符串保持原值，null 清除；响应只返回是否已配置 */
admin.put('/sources/:id/config', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ error: 'ID 无效' }, 400)

  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: '请求格式错误' }, 400)
  }

  const parsed = parseConfigUpdate(body)
  if (!parsed.ok) return c.json({ error: parsed.error }, 400)

  const cur = await c.env.DB.prepare(`SELECT ${BOOK_CONFIG_SELECT_COLUMNS} FROM book_sources WHERE id = ?`)
    .bind(id)
    .first<Record<string, string | number | null>>()
  if (!cur) return c.json({ error: '书源不存在' }, 404)

  const entries = Object.entries(parsed.update) as [ConfigField, string | null][]
  const updates: [string, string | number | null][] = entries.map(([field, value]) => [field, value])
  if ('token' in parsed.update) {
    // 手动填写/清除 Token 时重置账号登录态，避免旧 refresh_token 再续期覆盖手动 Token
    updates.push(['refresh_token', null], ['token_expires_at', null], ['auth_error', null])
  }
  if (updates.length) {
    const sets = updates.map(([field]) => `${field} = ?`).join(', ')
    await c.env.DB.prepare(`UPDATE book_sources SET ${sets} WHERE id = ?`)
      .bind(...updates.map(([, value]) => value), id)
      .run()
    await invalidateSourceConfig(c.env, 'book', id)
  }

  const next: Record<string, string | number | null> = { ...cur }
  for (const [field, value] of updates) next[field] = value
  return c.json({ ok: true, config: bookConfigSummary(next as Partial<SourceSecretColumns>) })
})

/** 账号密码登录：先取图片验证码，返回给管理员识别 */
admin.post('/sources/:id/login/captcha', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ error: 'ID 无效' }, 400)
  const row = await c.env.DB.prepare('SELECT source_url, rule_json FROM book_sources WHERE id = ?')
    .bind(id)
    .first<{ source_url: string; rule_json: string }>()
  if (!row) return c.json({ error: '书源不存在' }, 404)
  if (!hasBookAccountLogin(row.rule_json)) return c.json({ error: '该书源不支持账号密码登录' }, 400)
  const base = bookCredentialAuthBase(row.source_url)
  if (!base) return c.json({ error: '书源登录需要合法的 HTTPS 服务地址' }, 400)

  const res = await fetchAliceCaptcha(base)
  if (!res.ok) return c.json({ error: res.error }, res.kind === 'transient' ? 502 : 400)
  c.header('Cache-Control', 'no-store')
  return c.json({ captcha_id: res.captchaId, image: res.image })
})

/** 提交邮箱、密码、验证码登录；成功后仅保存 Token/refresh_token，响应只返回配置状态 */
admin.post('/sources/:id/login', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ error: 'ID 无效' }, 400)

  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: '请求格式错误' }, 400)
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: '请求格式错误' }, 400)
  const input = parseBookLoginInput(body)
  if (!input.ok) return c.json({ error: input.error }, 400)

  const row = await c.env.DB.prepare('SELECT source_url, rule_json FROM book_sources WHERE id = ?')
    .bind(id)
    .first<{ source_url: string; rule_json: string }>()
  if (!row) return c.json({ error: '书源不存在' }, 404)
  if (!hasBookAccountLogin(row.rule_json)) return c.json({ error: '该书源不支持账号密码登录' }, 400)
  const base = bookCredentialAuthBase(row.source_url)
  if (!base) return c.json({ error: '书源登录需要合法的 HTTPS 服务地址' }, 400)

  const res = await aliceLogin(base, input.value)
  if (!res.ok) return c.json({ error: res.error }, res.kind === 'transient' ? 502 : 400)

  const expiresAt = Math.floor(Date.now() / 1000) + res.expiresIn
  const refreshToken = res.refreshToken || null
  await c.env.DB.prepare(
    `UPDATE book_sources SET token = ?, refresh_token = ?, token_expires_at = ?, auth_error = NULL WHERE id = ?`,
  )
    .bind(res.token, refreshToken, expiresAt, id)
    .run()
  await invalidateSourceConfig(c.env, 'book', id)

  const updated = await c.env.DB.prepare(`SELECT ${BOOK_CONFIG_SELECT_COLUMNS} FROM book_sources WHERE id = ?`)
    .bind(id)
    .first<Record<string, string | number | null>>()
  c.header('Cache-Control', 'no-store')
  return c.json({ ok: true, config: bookConfigSummary((updated ?? {}) as Partial<SourceSecretColumns>) })
})

/** 手动调顺序：按传进来的 id 数组顺序重写 sort_order */
admin.put('/sources/order', async (c) => {
  let body: { ids?: unknown }
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: '请求格式错误' }, 400)
  }
  const ids = Array.isArray(body.ids) ? body.ids.map(Number).filter((n) => Number.isInteger(n)) : []
  if (!ids.length) return c.json({ error: '没有可排序的书源' }, 400)
  if (ids.length > 100) return c.json({ error: '一次最多排 100 个' }, 400)

  await c.env.DB.batch(
    ids.map((id, i) => c.env.DB.prepare('UPDATE book_sources SET sort_order = ? WHERE id = ?').bind(i, id)),
  )
  return c.json({ ok: true })
})

/** 批量启用 / 停用 / 删除 */
admin.post('/sources/batch', async (c) => {
  let body: { ids?: unknown; action?: unknown }
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: '请求格式错误' }, 400)
  }
  const ids = Array.isArray(body.ids) ? body.ids.map(Number).filter((n) => Number.isInteger(n)) : []
  const action = String(body.action ?? '')
  if (!ids.length) return c.json({ error: '没有选中任何书源' }, 400)
  if (ids.length > 100) return c.json({ error: '一次最多操作 100 个' }, 400)
  if (!['enable', 'disable', 'delete'].includes(action)) return c.json({ error: '操作不支持' }, 400)

  const stmts = ids.map((id) =>
    action === 'delete'
      ? c.env.DB.prepare('DELETE FROM book_sources WHERE id = ?').bind(id)
      : c.env.DB.prepare('UPDATE book_sources SET enabled = ? WHERE id = ?').bind(action === 'enable' ? 1 : 0, id),
  )
  await c.env.DB.batch(stmts)
  if (action === 'delete') {
    await Promise.all(ids.map((id) => invalidateSourceConfig(c.env, 'book', id)))
  }
  return c.json({ ok: true, count: ids.length })
})

// Compact modal DTO: never send the raw login UI, action source or rule JSON.
// Keep the existing detail API available for compatibility; the UI uses this
// one indexed lookup instead, and does not require a new database or cache.
admin.get('/sources/:id/config-summary', async(c)=>{
  const id=Number(c.req.param('id'))
  if(!Number.isSafeInteger(id)||id<=0)return c.json({error:'ID 无效'},400)
  const row=await c.env.DB.prepare(
    `SELECT id,name,source_url,enabled,is_special,length(rule_json) AS rule_size,
      ${BOOK_CONFIG_SUMMARY_COLUMNS}, ${BOOK_LOGIN_COLUMNS},
      CASE WHEN json_valid(rule_json) THEN CASE
        WHEN length(CAST(json_extract(rule_json,'$.loginUi') AS BLOB))<=?
        THEN json_extract(rule_json,'$.loginUi') ELSE NULL END ELSE NULL END AS _preview
      FROM book_sources WHERE id=?`
  ).bind(LOGIN_PREVIEW_MAX_BYTES,id).first()
  if(!row)return c.json({error:'书源不存在'},404)
  const {_preview,...summary}=row
  const login_preview=summarizeReaderLoginPreview(_preview,Boolean(summary._login_ui))
  return c.json({source:{...summarizeLogin(summary),login_preview}})
})

admin.get('/sources/:id', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ error: 'ID 无效' }, 400)
  const row = await c.env.DB.prepare(
    `SELECT id, name, source_url, rule_json, enabled, is_special, ${BOOK_CONFIG_SUMMARY_COLUMNS}, ${BOOK_LOGIN_COLUMNS}
     FROM book_sources WHERE id = ?`,
  )
    .bind(id)
    .first()
  if (!row) return c.json({ error: '书源不存在' }, 404)
  return c.json({ source: summarizeLogin(row) })
})

/** 导入「阅读」App 格式的书源 JSON，可以一次传一个或一组 */
admin.post('/sources', async (c) => {
  let body: { sources?: unknown }
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: '请求格式错误' }, 400)
  }

  const list = Array.isArray(body.sources) ? body.sources : [body.sources ?? body]
  const now = Math.floor(Date.now() / 1000)
  let added = 0
  let skipped = 0

  for (const raw of list) {
    if (!raw || typeof raw !== 'object') {
      skipped++
      continue
    }
    const r = raw as Record<string, unknown>
    const name = String(r.bookSourceName ?? r.name ?? '').trim().slice(0, 40)
    const url = String(r.bookSourceUrl ?? r.sourceUrl ?? '').trim()
    if (!name || !url) {
      skipped++
      continue
    }

    try {
      await c.env.DB.prepare(
        'INSERT INTO book_sources (name, source_url, rule_json, enabled, created_at) VALUES (?, ?, ?, 1, ?)',
      )
        .bind(name, url, JSON.stringify(r), now)
        .run()
      added++
    } catch (e) {
      const msg = e instanceof Error ? e.message : ''
      if (msg.includes('UNIQUE')) skipped++
      else throw e
    }
  }

  return c.json({ ok: true, added, skipped }, 201)
})

admin.put('/sources/:id/special', async c => {
  const body = await c.req.json<{ special?: unknown }>().catch(() => null)
  const result = await setSourceSpecial(c.env.DB, 'book_sources', Number(c.req.param('id')), body?.special)
  if (result === 'invalid') return c.json({ error: '源 ID 或特殊标识无效' }, 400)
  if (result === 'missing') return c.json({ error: '书源不存在' }, 404)
  return c.json({ ok: true })
})

admin.put('/sources/:id', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ error: 'ID 无效' }, 400)

  let body: { name?: unknown; enabled?: unknown; rule?: unknown }
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: '请求格式错误' }, 400)
  }

  const cur = await c.env.DB.prepare('SELECT name, enabled, rule_json FROM book_sources WHERE id = ?')
    .bind(id)
    .first<{ name: string; enabled: number; rule_json: string }>()
  if (!cur) return c.json({ error: '书源不存在' }, 404)

  const name = body.name != null ? String(body.name).trim().slice(0, 40) : cur.name
  const enabled = body.enabled != null ? (body.enabled ? 1 : 0) : cur.enabled
  const rule = body.rule != null ? JSON.stringify(body.rule) : cur.rule_json
  if (!name) return c.json({ error: '名称不能为空' }, 400)

  await c.env.DB.prepare('UPDATE book_sources SET name = ?, enabled = ?, rule_json = ? WHERE id = ?')
    .bind(name, enabled, rule, id)
    .run()

  return c.json({ ok: true })
})

admin.delete('/sources/:id', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ error: 'ID 无效' }, 400)
  const res = await c.env.DB.prepare('DELETE FROM book_sources WHERE id = ?').bind(id).run()
  if (!res.meta.changes) return c.json({ error: '书源不存在' }, 404)
  await invalidateSourceConfig(c.env, 'book', id)
  return c.json({ ok: true })
})

read.route('/admin', admin)

export default read
