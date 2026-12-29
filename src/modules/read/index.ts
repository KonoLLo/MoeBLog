import { Hono } from 'hono'
import type { Bindings } from '../../lib/types'
import { requireAdmin } from '../../lib/auth'
import { subscriptionRoutes } from '../subscriptions'
import { editBookRule } from '../../../shared/book/bookRuleFields'
import { cached, invalidate } from '../../lib/cache'
import { setSourceSpecial } from '../../lib/sourceLevel'
import { BOOK_NON_AUDIO_SQL, isDedicatedAudioBookRule } from '../../lib/bookSourceKind'
import { bookImportRows, validateBookImport, type BookImportIssue, type BookImportMapping } from '../../lib/bookImport'
import { parseHttpReferer, parsePublicHttpUrl } from '../../lib/net'
import { makeFetchKey, type FetchScope } from '../proxy/fetch'
import {
  BOOK_PUBLIC_CONFIG_SUMMARY_COLUMNS,
  allowedHostsForSource,
  bookPublicConfigSummary,
  isHostAllowed,
  parseBookPublicConfigUpdate,
  invalidateSourceConfig,
  type ConfigField,
  type SourceSecretColumns,
} from '../../lib/sourceConfig'

const read = new Hono<{ Bindings: Bindings }>()

/** 启用的书源：规则 JSON 一起给前端，前端负责解析 */
read.get('/sources', async (c) => {
  // 整份规则集进 KV，后台写操作会清键；避免每次进小说页都重读 D1 并序列化
  const sources = await cached(c.env, 'read-sources-public-v4', 3600, async () => {
    const { results } = await c.env.DB.prepare(
      `SELECT id, name, source_url,
        CASE WHEN json_valid(rule_json) THEN json_remove(rule_json,'$.loginUi','$.loginUrl','$.loginCheckJs') ELSE rule_json END AS rule_json,
        is_special FROM book_sources WHERE enabled = 1 AND ${BOOK_NON_AUDIO_SQL} ORDER BY COALESCE(sort_order, id), id`,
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
  const { results } = await c.env.DB.prepare(
    `SELECT id, is_special FROM book_sources WHERE enabled = 1 AND ${BOOK_NON_AUDIO_SQL} ORDER BY id`,
  ).all<{ id: number; is_special: number }>()
  return c.json({ sources: results ?? [] })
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
      ? await c.env.DB.prepare(`SELECT id, source_url, rule_json FROM book_sources WHERE id = ? AND enabled = 1 AND ${BOOK_NON_AUDIO_SQL}`)
          .bind(sourceId)
          .first<{ id: number; source_url: string; rule_json: string }>()
      : await c.env.DB.prepare(`SELECT id, source_url, rule_json FROM book_sources WHERE source_url = ? AND enabled = 1 AND ${BOOK_NON_AUDIO_SQL}`)
          .bind(sourceKey)
          .first<{ id: number; source_url: string; rule_json: string }>()
    if (!row) return c.json({ error: '书源不可用' }, 403)
    if (isHostAllowed(base, allowedHostsForSource('book', { source_url: row.source_url, rule_json: row.rule_json }))) {
      scope = { kind: 'book', id: row.id }
      ttl = 3600
    }
  }

  const key = await makeFetchKey(c.env, c.env.DB, parsedBase.toString(), referer, ttl, scope, 'book-public')
  return c.json({ key, ttl })
})

const admin = new Hono<{ Bindings: Bindings }>()
admin.use('*', requireAdmin())
admin.route('/subscriptions', subscriptionRoutes('book'))
admin.use('*', async(c,next)=>{ await next(); c.header('Cache-Control','private, no-store') })
/** 写操作后统一清源缓存，挂中间件是为了让以后新增的写接口自动生效 */
admin.use('*', async (c, next) => {
  await next()
  if (c.req.method !== 'GET' && c.res.status < 400) await invalidate(c.env, 'read-sources-public-v4')
})

admin.get('/sources', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT id, name, source_url, enabled, is_special, length(rule_json) AS rule_size,
      ${BOOK_PUBLIC_CONFIG_SUMMARY_COLUMNS}, last_checked_at, last_latency_ms
     FROM book_sources WHERE ${BOOK_NON_AUDIO_SQL} ORDER BY COALESCE(sort_order, id), id`,
  ).all()
  return c.json({ sources: results ?? [] })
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

  const parsed = parseBookPublicConfigUpdate(body)
  if (!parsed.ok) return c.json({ error: parsed.error }, 400)

  const cur = await c.env.DB.prepare(`SELECT headers FROM book_sources WHERE id = ?`)
    .bind(id)
    .first<Record<string, string | number | null>>()
  if (!cur) return c.json({ error: '书源不存在' }, 404)

  const entries = Object.entries(parsed.update) as [ConfigField, string | null][]
  const updates: [string, string | number | null][] = entries.map(([field, value]) => [field, value])
  if (updates.length) {
    const sets = updates.map(([field]) => `${field} = ?`).join(', ')
    await c.env.DB.prepare(`UPDATE book_sources SET ${sets} WHERE id = ?`)
      .bind(...updates.map(([, value]) => value), id)
      .run()
    await invalidateSourceConfig(c.env, 'book', id)
  }

  const next: Record<string, string | number | null> = { ...cur }
  for (const [field, value] of updates) next[field] = value
  return c.json({ ok: true, config: bookPublicConfigSummary(next as Partial<SourceSecretColumns>) })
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
    ids.map((id, i) => c.env.DB.prepare('UPDATE book_sources SET sort_order = ? WHERE id = ? AND sort_order IS NOT ?').bind(i, id, i)),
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
      : c.env.DB.prepare(`UPDATE book_sources SET enabled = ? WHERE id = ?${action === 'enable' ? ' AND ' + BOOK_NON_AUDIO_SQL : ''}`).bind(action === 'enable' ? 1 : 0, id),
  )
  await c.env.DB.batch(stmts)
  await Promise.all(ids.map((id) => invalidateSourceConfig(c.env, 'book', id)))
  return c.json({ ok: true, count: ids.length })
})

admin.get('/sources/:id/config-summary', async(c)=>{
  const id=Number(c.req.param('id'))
  if(!Number.isSafeInteger(id)||id<=0)return c.json({error:'ID 无效'},400)
  const row=await c.env.DB.prepare(
    `SELECT id,name,source_url,enabled,is_special,length(rule_json) AS rule_size,
      ${BOOK_PUBLIC_CONFIG_SUMMARY_COLUMNS}
      FROM book_sources WHERE id=?`
  ).bind(id).first()
  if(!row)return c.json({error:'书源不存在'},404)
  return c.json({source:row})
})

admin.get('/sources/:id', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ error: 'ID 无效' }, 400)
  const row = await c.env.DB.prepare(
    `SELECT id, name, source_url, rule_json, enabled, is_special, ${BOOK_PUBLIC_CONFIG_SUMMARY_COLUMNS}
     FROM book_sources WHERE id = ?`,
  )
    .bind(id)
    .first()
  if (!row) return c.json({ error: '书源不存在' }, 404)
  return c.json({ source: row })
})

/** 导入「阅读」App 格式的书源 JSON，可以一次传一个或一组 */
admin.post('/sources', async (c) => {
  let body: unknown
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: '请求格式错误' }, 400)
  }

  const list = bookImportRows(body)
  const now = Math.floor(Date.now() / 1000)
  let added = 0
  let skipped = 0
  const issues: BookImportIssue[] = []
  const warnings: BookImportIssue[] = []
  const mapping:BookImportMapping[]=[]
  const mappingLimit=1000
  const recordMapping=(row:number,sourceId:number|null,status:BookImportMapping['status'])=>{
    if(mapping.length<mappingLimit)mapping.push({row,sourceId,status,at:Date.now()})
  }
  // Only return row numbers and fixed reason labels, never source URLs or raw rules.
  const record = (target: BookImportIssue[], row: number, reason: string) => {
    if (target.length < 100) target.push({row,reason})
  }

  for (const [index, raw] of list.entries()) {
    const row=index+1
    const checked=validateBookImport(raw)
    if (!checked.value) {
      skipped++
      record(issues,row,checked.reason || '书源格式错误')
      recordMapping(row,null,'skipped')
      continue
    }
    const {name,url,rule,enabled,warnings: notes}=checked.value
    try {
      const result=await c.env.DB.prepare(
        'INSERT INTO book_sources (name, source_url, rule_json, enabled, created_at) VALUES (?, ?, ?, ?, ?)',
      )
        .bind(name, url, JSON.stringify(rule), enabled?1:0, now)
        .run()
      added++
      const id=result.meta.last_row_id
      recordMapping(row,Number.isSafeInteger(id)&&id>0?id:null,'added')
      for(const note of notes) record(warnings,row,note)
    } catch (e) {
      const msg = e instanceof Error ? e.message : ''
      if (msg.includes('UNIQUE')) {
        skipped++
        record(issues,row,'书源地址重复，已保留原配置')
        const existing=await c.env.DB.prepare('SELECT id FROM book_sources WHERE source_url = ?').bind(url).first<{id:number}>()
        recordMapping(row,existing&&Number.isSafeInteger(existing.id)&&existing.id>0?existing.id:null,'existing')
      } else throw e
    }
  }

  return c.json({ ok: true, added, skipped, issues, warnings, mapping, mappingTruncated:list.length>mappingLimit }, 201)
})

// Only change the selected field. Check both the editor snapshot and a race
// between SELECT and UPDATE, without overwriting enablement or source settings.
admin.put('/sources/:id/rule-field', async c => {
  const id=Number(c.req.param('id'))
  if(!Number.isSafeInteger(id)||id<=0)return c.json({error:'ID 无效'},400)
  const body=await c.req.json<unknown>().catch(()=>null)
  const current=await c.env.DB.prepare('SELECT rule_json FROM book_sources WHERE id = ?')
    .bind(id).first<{rule_json:string}>()
  if(!current)return c.json({error:'书源不存在'},404)
  const patch=editBookRule(current.rule_json,body)
  if(!patch)return c.json({error:'规则字段或格式无效'},400)
  const conflict=()=>c.json({error:'书源已更新，请重新打开后再编辑'},409)
  if(patch.conflict)return conflict()
  if(isDedicatedAudioBookRule(patch.json))return c.json({error:'不支持听书源'},400)
  const result=await c.env.DB.prepare('UPDATE book_sources SET rule_json = ? WHERE id = ? AND rule_json = ?')
    .bind(patch.json,id,current.rule_json).run()
  if(!result.meta.changes)return conflict()
  await invalidateSourceConfig(c.env,'book',id)
  return c.json({ok:true})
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
  if (isDedicatedAudioBookRule(rule)) return c.json({ error: '本站不再支持有声书源' }, 400)

  await c.env.DB.prepare('UPDATE book_sources SET name = ?, enabled = ?, rule_json = ? WHERE id = ?')
    .bind(name, enabled, rule, id)
    .run()
  await invalidateSourceConfig(c.env, 'book', id)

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
