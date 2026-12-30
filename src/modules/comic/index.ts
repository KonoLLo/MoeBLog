import { Hono } from 'hono'
import type { Bindings } from '../../lib/types'
import { requireAdmin } from '../../lib/auth'
import { installSourceAdminRoutes } from '../../lib/sourceAdmin'
import { subscriptionRoutes } from '../subscriptions'
import { cached, invalidate } from '../../lib/cache'
import { publicSourceLevels } from '../../lib/sourceLevel'
import { parseHttpReferer, parsePublicHttpUrl } from '../../lib/net'
import { makeFetchKey, type FetchScope } from '../proxy/fetch'
import { patchComicSourceScript } from '../../../shared/media/sourcePatch'
import {
  BOOK_PUBLIC_CONFIG_SUMMARY_COLUMNS,
  allowedHostsForSource,
  isHostAllowed,
  invalidateSourceConfig,
} from '../../lib/sourceConfig'

const comic = new Hono<{ Bindings: Bindings }>()

function parseOptions(raw:unknown) {
  if(typeof raw!=='string') return {}
  try { return JSON.parse(raw) } catch { return {} }
}

/** 仅向前端提供已启用的公开漫画源脚本和选项。 */
comic.get('/sources', async (c) => {
  // 版本化的 KV 键隔离曾包含登录信息的旧缓存。
  const sources = await cached(c.env, 'comic-sources-public-v5', 3600, async () => {
    const { results } = await c.env.DB.prepare(
      `SELECT id, name, source_key, script, image_mode, is_special,
        (SELECT value FROM site_config WHERE key = 'comic_options:' || comic_sources.id) AS options_json,
        0 AS has_token, 0 AS has_cookie
       FROM comic_sources WHERE enabled = 1 ORDER BY COALESCE(sort_order, id), id`,
    ).all()
    return results ?? []
  })
  c.header('Cache-Control', 'public, max-age=300, stale-while-revalidate=3600')
  const patched = (sources as { script?: unknown; options_json?: string }[]).map(({options_json,...s}) => ({
    preferences: parseOptions(options_json),
    ...s,
    script: patchComicSourceScript(String(s.script ?? '')),
  }))
  return c.json({ sources: patched })
})

/** 搜索前读取轻量分类，避免浏览器/脚本长缓存影响最新管理员分级。 */
comic.get('/source-levels', async c => {
  c.header('Cache-Control', 'private, no-store')
  return c.json({ sources: await publicSourceLevels(c.env.DB, 'comic_sources') })
})

/** 签名供同域的多个页面和图片请求复用，具体地址由转发接口逐个校验。 */
comic.post('/sign', async (c) => {
  let body: { base?: unknown; referer?: unknown; sourceKey?: unknown }
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: '请求格式错误' }, 400)
  }

  const base = String(body.base ?? '').trim()
  let referer = String(body.referer ?? '').trim()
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
  if (sourceKey) {
    const row = await c.env.DB.prepare('SELECT id, script FROM comic_sources WHERE source_key = ? AND enabled = 1')
      .bind(sourceKey)
      .first<{ id: number; script: string }>()
    if (!row) return c.json({ error: '书源不可用' }, 403)
    if (isHostAllowed(base, allowedHostsForSource('comic', { script: patchComicSourceScript(row.script) }))) {
      scope = { kind: 'comic', id: row.id }
      ttl = 3600
    }
  }

  const key = await makeFetchKey(c.env, c.env.DB, parsedBase.toString(), referer, ttl, scope, 'comic-public')
  return c.json({ key, ttl })
})

const admin = new Hono<{ Bindings: Bindings }>()
admin.use('*', requireAdmin())
admin.route('/subscriptions', subscriptionRoutes('comic'))
/**
 * 写操作后统一清源缓存。挂在这里而不是逐个路由里加，
 * 是为了让以后新增的写接口自动也生效，不会漏。
 */
admin.use('*', async (c, next) => {
  await next()
  if (c.req.method !== 'GET' && c.res.status < 400) await invalidate(c.env, 'comic-sources-public-v5')
})

admin.get('/sources', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT id, name, source_key, enabled, image_mode, is_special, length(script) AS script_size,
      ${BOOK_PUBLIC_CONFIG_SUMMARY_COLUMNS}, last_checked_at, last_latency_ms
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

installSourceAdminRoutes(admin, 'comic')

admin.get('/sources/:id', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ error: 'ID 无效' }, 400)
  const row = await c.env.DB.prepare(
    `SELECT id, name, source_key, script, enabled, image_mode, is_special,
     (SELECT value FROM site_config WHERE key = 'comic_options:' || comic_sources.id) AS options_json, ${BOOK_PUBLIC_CONFIG_SUMMARY_COLUMNS}
     FROM comic_sources WHERE id = ?`,
  )
    .bind(id)
    .first<{ script: string; [key: string]: unknown }>()
  if (!row) return c.json({ error: '书源不存在' }, 404)
  return c.json({
    source: {
      ...row,
      preferences:parseOptions(row.options_json),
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
  if (script !== cur.script || enabled !== cur.enabled) await invalidateSourceConfig(c.env, 'comic', id)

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
