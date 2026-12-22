import { Hono } from 'hono'
import type { Bindings } from '../../lib/types'
import { requireAdmin } from '../../lib/auth'
import { cached, invalidate } from '../../lib/cache'
import { publicSourceLevels, setSourceSpecial } from '../../lib/sourceLevel'
import { parseHttpReferer, parsePublicHttpUrl } from '../../lib/net'
import { makeFetchKey, type FetchScope } from '../proxy/fetch'
import { patchComicSourceScript } from './sourcePatch'
import {
  CONFIG_SUMMARY_COLUMNS,
  sourceProxyOrigins,
  configSummary,
  hasAccountLoginMethod,
  isHostAllowed,
  parseConfigUpdate,
  invalidateSourceConfig,
  type ConfigField,
} from '../../lib/sourceConfig'

const comic = new Hono<{ Bindings: Bindings }>()

/**
 * 启用的书源：连脚本一起给前端，前端在 Web Worker 里执行。
 * 这里只下发非敏感信息；Cookie/Token/账号密码保存在服务端，由代理层注入。
 * has_token 只告诉 Worker 用占位符填充书源运行时的 token 状态，不会返回真实凭据。
 */
function parseOptions(raw:unknown) {
  if(typeof raw!=='string') return {}
  try { return JSON.parse(raw) } catch { return {} }
}

comic.get('/sources', async (c) => {
  // 脚本正文很大（整批上百 KB），每进一次漫画页就重读 D1 并重新序列化不划算，
  // 所以整份结果进 KV；后台任何写操作都会清掉这个键，不会读到旧源。
  // 键名带版本，避免升级后读到旧缓存里曾经含有的账号密码。
  const sources = await cached(c.env, 'comic-sources-v4', 3600, async () => {
    const { results } = await c.env.DB.prepare(
      `SELECT id, name, source_key, script, image_mode, is_special,
        (SELECT value FROM site_config WHERE key = 'comic_options:' || comic_sources.id) AS options_json,
        CASE WHEN token IS NOT NULL AND TRIM(token) <> '' THEN 1 ELSE 0 END AS has_token,
        CASE WHEN cookie IS NOT NULL AND TRIM(cookie) <> '' THEN 1 ELSE 0 END AS has_cookie
       FROM comic_sources WHERE enabled = 1 ORDER BY COALESCE(sort_order, id), id`,
    ).all()
    return results ?? []
  })
  /**
   * 这份响应带着全部书源脚本，实测 170KB，是全站最重的单个请求。
   * 服务端已有 KV 缓存，但没给浏览器任何缓存头，等于每次进漫画页都重下一遍。
   * stale-while-revalidate 让 5 分钟内再进来直接吃本地缓存，后台静默更新。
   */
  c.header('Cache-Control', 'public, max-age=300, stale-while-revalidate=3600')
  const patched = (sources as { script?: unknown; options_json?: string }[]).map(({options_json,...s}) => ({
    preferences: parseOptions(options_json),
    ...s,
    script: patchComicSourceScript(String(s.script ?? '')),
  }))
  return c.json({ sources: patched })
})

/**
 * 申请转发密钥。书源要抓的地址可能几百个，
 * 所以一次签名覆盖「主地址 + Referer」，具体地址在转发时带查询参数。
 */
/** 搜索前读取轻量分类，避免浏览器/脚本长缓存影响最新管理员分级。 */
comic.get('/source-levels', async c => {
  c.header('Cache-Control', 'private, no-store')
  return c.json({ sources: await publicSourceLevels(c.env.DB, 'comic_sources') })
})

comic.post('/sign', async (c) => {
  let body: { base?: unknown; referer?: unknown; sourceKey?: unknown; sourceId?: unknown }
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: '请求格式错误' }, 400)
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: '请求格式错误' }, 400)
  const base = String(body.base ?? '').trim()
  let referer = String(body.referer ?? '').trim()
  const sourceKey = String(body.sourceKey ?? '').trim()
  const sourceId = typeof body.sourceId === 'number' && Number.isSafeInteger(body.sourceId) && body.sourceId > 0 ? body.sourceId : null

  const parsedBase = parsePublicHttpUrl(base)
  if (!parsedBase) return c.json({ error: '主地址不合法' }, 400)
  if (referer) {
    const parsedReferer = parseHttpReferer(referer)
    if (!parsedReferer) return c.json({ error: 'Referer 不合法' }, 400)
    referer = parsedReferer.toString()
  }

  let scope: FetchScope | undefined
  const ttl = 600
  if (sourceId !== null || sourceKey) {
    const row = sourceId !== null
      ? await c.env.DB.prepare('SELECT id, script FROM comic_sources WHERE id = ? AND enabled = 1').bind(sourceId).first<{ id: number; script: string }>()
      : await c.env.DB.prepare('SELECT id, script FROM comic_sources WHERE source_key = ? AND enabled = 1').bind(sourceKey).first<{ id: number; script: string }>()
    if (!row) return c.json({ error: '书源不可用' }, 403)
    if (!isHostAllowed(base, sourceProxyOrigins(c.env, 'comic', row.id, { script: patchComicSourceScript(row.script) }))) return c.json({ error: '地址不属于已启用漫画源' }, 403)
    scope = { kind: 'comic', id: row.id }
  } else {
    return c.json({ error: '需要已启用漫画源' }, 403)
  }

  const key = await makeFetchKey(c.env, c.env.DB, parsedBase.toString(), referer, ttl, scope)
  return c.json({ key, ttl })
})

const admin = new Hono<{ Bindings: Bindings }>()
admin.use('*', requireAdmin())
/**
 * 写操作后统一清源缓存。挂在这里而不是逐个路由里加，
 * 是为了让以后新增的写接口自动也生效，不会漏。
 */
admin.use('*', async (c, next) => {
  await next()
  if (c.req.method !== 'GET' && c.res.status < 400) await invalidate(c.env, 'comic-sources-v4')
})

admin.get('/sources', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT id, name, source_key, enabled, image_mode, is_special, length(script) AS script_size,
      ${CONFIG_SUMMARY_COLUMNS}, last_checked_at, last_latency_ms
     FROM comic_sources ORDER BY COALESCE(sort_order, id), id`,
  ).all()
  return c.json({ sources: results ?? [] })
})

/** 公开的书源选项与私密凭据分开保存，仅管理员可修改。 */
admin.put('/sources/:id/options', async c=>{
  const id=Number(c.req.param('id'))
  const payload=await c.req.json().catch(()=>null)
  const settings=payload?.settings, search=payload?.search
  const scalar=(v:unknown)=>typeof v==='boolean'||(typeof v==='number'&&Number.isFinite(v))||
    (typeof v==='string'&&v.length<=512)
  if(!Number.isSafeInteger(id)||id<1||!settings||typeof settings!=='object'||Array.isArray(settings)||
    Object.keys(settings).length>64||Object.entries(settings).some(([key,v])=>key.length>100||!scalar(v))||
    !Array.isArray(search)||search.length>48||!search.every((v:unknown)=>v===null||typeof v==='string'&&v.length<=1024))
    return c.json({error:'选项格式无效'},400)
  const json=JSON.stringify({settings,search})
  if(json.length>16384)return c.json({error:'选项内容过长'},400)
  const res=await c.env.DB.prepare(
    `INSERT INTO site_config (key,value,updated_at)
     SELECT 'comic_options:' || id, ?, ? FROM comic_sources WHERE id = ?
     ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at`
  ).bind(json,Math.floor(Date.now()/1000),id).run()
  if(!res.meta.changes)return c.json({error:'书源不存在'},404)
  return c.json({ok:true})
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

  const cur = await c.env.DB.prepare('SELECT headers, cookie, token, account, password FROM comic_sources WHERE id = ?')
    .bind(id)
    .first<Record<ConfigField, string | null>>()
  if (!cur) return c.json({ error: '书源不存在' }, 404)

  const entries = Object.entries(parsed.update) as [ConfigField, string | null][]
  if (entries.length) {
    const sets = entries.map(([field]) => `${field} = ?`).join(', ')
    const binds = entries.map(([, value]) => value)
    await c.env.DB.prepare(`UPDATE comic_sources SET ${sets} WHERE id = ?`)
      .bind(...binds, id)
      .run()
    await invalidateSourceConfig(c.env, 'comic', id)
  }

  const next = { ...cur }
  for (const [field, value] of entries) next[field] = value
  return c.json({ ok: true, config: configSummary(next) })
})

/** 书源 account.login 登录成功后，Worker 把换到的 Token/Cookie 存回服务端 */
admin.post('/sources/:id/login-result', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ error: 'ID 无效' }, 400)

  let body: { token?: unknown; cookie?: unknown }
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: '请求格式错误' }, 400)
  }

  const parsed = parseConfigUpdate({ token: body.token, cookie: body.cookie })
  if (!parsed.ok) return c.json({ error: parsed.error }, 400)

  const cur = await c.env.DB.prepare('SELECT id FROM comic_sources WHERE id = ?').bind(id).first()
  if (!cur) return c.json({ error: '书源不存在' }, 404)

  const entries = (Object.entries(parsed.update) as [ConfigField, string | null][]).filter(
    ([field, value]) => field === 'token' || field === 'cookie',
  )
  if (entries.length) {
    const sets = entries.map(([field]) => `${field} = ?`).join(', ')
    await c.env.DB.prepare(`UPDATE comic_sources SET ${sets} WHERE id = ?`)
      .bind(...entries.map(([, value]) => value), id)
      .run()
    await invalidateSourceConfig(c.env, 'comic', id)
  }
  return c.json({
    ok: true,
    savedToken: entries.some(([field, value]) => field === 'token' && !!value),
    savedCookie: entries.some(([field, value]) => field === 'cookie' && !!value),
  })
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
    ids.map((id, i) => c.env.DB.prepare('UPDATE comic_sources SET sort_order = ? WHERE id = ?').bind(i, id)),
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
      ? c.env.DB.prepare('DELETE FROM comic_sources WHERE id = ?').bind(id)
      : c.env.DB.prepare('UPDATE comic_sources SET enabled = ? WHERE id = ?').bind(action === 'enable' ? 1 : 0, id),
  )
  await c.env.DB.batch(stmts)
  if (action === 'delete') {
    await Promise.all(ids.map((id) => invalidateSourceConfig(c.env, 'comic', id)))
  }
  return c.json({ ok: true, count: ids.length })
})

/** 设置书源登录账号。两个都传空就是退出登录 */
admin.put('/sources/:id/credentials', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ error: 'ID 无效' }, 400)

  let body: { account?: unknown; password?: unknown }
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: '请求格式错误' }, 400)
  }

  const account = String(body.account ?? '').trim().slice(0, 120)
  const password = String(body.password ?? '').slice(0, 200)

  const res = await c.env.DB.prepare('UPDATE comic_sources SET account = ?, password = ? WHERE id = ?')
    .bind(account || null, password || null, id)
    .run()
  if (!res.meta.changes) return c.json({ error: '书源不存在' }, 404)
  await invalidateSourceConfig(c.env, 'comic', id)
  return c.json({ ok: true })
})

admin.get('/sources/:id', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ error: 'ID 无效' }, 400)
  const row = await c.env.DB.prepare(
    `SELECT id, name, source_key, script, enabled, image_mode, is_special,
     (SELECT value FROM site_config WHERE key = 'comic_options:' || comic_sources.id) AS options_json, ${CONFIG_SUMMARY_COLUMNS}
     FROM comic_sources WHERE id = ?`,
  )
    .bind(id)
    .first<{ script: string; [key: string]: unknown }>()
  if (!row) return c.json({ error: '书源不存在' }, 404)
  return c.json({
    source: {
      ...row,
      preferences:parseOptions(row.options_json),
      has_account_login: hasAccountLoginMethod(String(row.script ?? '')) ? 1 : 0,
    },
  })
})

/** 导入 Venera 书源脚本 */
admin.post('/sources', async (c) => {
  let body: { name?: unknown; sourceKey?: unknown; script?: unknown; imageMode?: unknown }
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: '请求格式错误' }, 400)
  }

  const script = String(body.script ?? '')
  if (script.length < 20) return c.json({ error: '脚本内容不对' }, 400)
  if (script.length > 1_500_000) return c.json({ error: '脚本超过 1.5 MB' }, 413)

  const name = String(body.name ?? '').trim().slice(0, 40)
  const sourceKey = String(body.sourceKey ?? '').trim().slice(0, 40) || `src_${Date.now().toString(36)}`
  const imageMode = body.imageMode === 'proxy' ? 'proxy' : 'direct'
  if (!name) return c.json({ error: '名称不能为空' }, 400)

  try {
    const res = await c.env.DB.prepare(
      'INSERT INTO comic_sources (name, source_key, script, enabled, image_mode, created_at) VALUES (?, ?, ?, 1, ?, ?)',
    )
      .bind(name, sourceKey, script, imageMode, Math.floor(Date.now() / 1000))
      .run()
    return c.json({ ok: true, id: res.meta.last_row_id }, 201)
  } catch (e) {
    const msg = e instanceof Error ? e.message : ''
    if (msg.includes('UNIQUE')) return c.json({ error: '这个标识已经被占用' }, 409)
    throw e
  }
})

/**
 * 从 Venera 的配置订阅批量导入书源。
 * 订阅是一个数组，每项的 fileName 是脚本在仓库里的相对路径，脚本地址按订阅地址所在目录拼。
 * 免费档每次请求的子请求上限是 50，所以一次最多拉 20 个脚本，剩下的再点一次导入。
 */
admin.post('/sources/import', async (c) => {
  let body: { url?: unknown }
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: '请求格式错误' }, 400)
  }

  const url = String(body.url ?? '').trim()
  if (!/^https?:\/\//i.test(url)) return c.json({ error: '订阅地址必须是 http/https 完整地址' }, 400)

  let list: Array<{ name?: unknown; fileName?: unknown; key?: unknown }>
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    })
    if (!res.ok) return c.json({ error: `订阅返回 ${res.status}` }, 502)
    const data: unknown = await res.json()
    if (!Array.isArray(data)) return c.json({ error: '订阅格式不对，应该是一个数组' }, 400)
    list = data as typeof list
  } catch (e) {
    const msg = e instanceof Error ? e.message : '未知错误'
    return c.json({ error: '拉不到订阅：' + msg.slice(0, 80) }, 502)
  }

  const base = url.slice(0, url.lastIndexOf('/') + 1)
  // 订阅里混着公告之类的条目，只取 .js 脚本
  const targets = list
    .map((x) => ({
      name: String(x?.name ?? '').trim().slice(0, 40),
      key: String(x?.key ?? '').trim().slice(0, 40),
      file: String(x?.fileName ?? '').trim(),
    }))
    .filter((x) => x.name && /\.js$/i.test(x.file))
    .slice(0, 20)

  if (!targets.length) return c.json({ error: '订阅里没有可导入的脚本' }, 400)

  const existing = new Set(
    ((await c.env.DB.prepare('SELECT source_key FROM comic_sources').all<{ source_key: string }>()).results ?? []).map(
      (r) => r.source_key,
    ),
  )

  const now = Math.floor(Date.now() / 1000)
  let added = 0
  let skipped = 0

  for (const t of targets) {
    const key = t.key || `src_${now.toString(36)}_${added}`
    if (existing.has(key)) {
      skipped++
      continue
    }

    try {
      const res = await fetch(base + t.file, { signal: AbortSignal.timeout(15_000) })
      if (!res.ok) {
        skipped++
        continue
      }
      const script = await res.text()
      if (script.length < 20 || script.length > 1_500_000) {
        skipped++
        continue
      }

      await c.env.DB.prepare(
        'INSERT INTO comic_sources (name, source_key, script, enabled, image_mode, created_at) VALUES (?, ?, ?, 1, ?, ?)',
      )
        .bind(t.name, key, script, 'direct', now)
        .run()

      existing.add(key)
      added++
    } catch {
      skipped++
    }
  }

  return c.json({ ok: true, added, skipped, total: list.length })
})

admin.put('/sources/:id/special', async c => {
  const body = await c.req.json<{ special?: unknown }>().catch(() => null)
  const result = await setSourceSpecial(c.env.DB, 'comic_sources', Number(c.req.param('id')), body?.special)
  if (result === 'invalid') return c.json({ error: '源 ID 或特殊标识无效' }, 400)
  if (result === 'missing') return c.json({ error: '书源不存在' }, 404)
  return c.json({ ok: true })
})

admin.put('/sources/:id', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ error: 'ID 无效' }, 400)

  let body: { name?: unknown; enabled?: unknown; imageMode?: unknown; script?: unknown }
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: '请求格式错误' }, 400)
  }

  const cur = await c.env.DB.prepare('SELECT name, script, enabled, image_mode FROM comic_sources WHERE id = ?')
    .bind(id)
    .first<{ name: string; script: string; enabled: number; image_mode: string }>()
  if (!cur) return c.json({ error: '书源不存在' }, 404)

  const name = body.name != null ? String(body.name).trim().slice(0, 40) : cur.name
  const enabled = body.enabled != null ? (body.enabled ? 1 : 0) : cur.enabled
  const imageMode = body.imageMode === 'proxy' || body.imageMode === 'direct' ? body.imageMode : cur.image_mode
  const script = body.script != null ? String(body.script) : cur.script
  if (!name) return c.json({ error: '名称不能为空' }, 400)

  await c.env.DB.prepare('UPDATE comic_sources SET name = ?, enabled = ?, image_mode = ?, script = ? WHERE id = ?')
    .bind(name, enabled, imageMode, script, id)
    .run()

  return c.json({ ok: true })
})

admin.delete('/sources/:id', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ error: 'ID 无效' }, 400)
  const [res] = await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM comic_sources WHERE id = ?').bind(id),
    c.env.DB.prepare("DELETE FROM site_config WHERE key = ?").bind('comic_options:'+id),
  ])
  if (!res.meta.changes) return c.json({ error: '书源不存在' }, 404)
  await invalidateSourceConfig(c.env, 'comic', id)
  return c.json({ ok: true })
})

comic.route('/admin', admin)

export default comic
