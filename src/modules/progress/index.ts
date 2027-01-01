import { listenProgress } from '../../../shared/media/listen'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { requireAdmin } from '../../lib/auth'
import { bookSegments } from '../../../shared/book/bookSegments'
import { mediaBookmark } from '../../../shared/media/mediaShelf'
import { savedVideoEdition } from '../../../shared/media/videoEdition'
import { videoBookmark, videoShelfKey, type VideoShelfItem } from '../../../shared/media/videoShelf'
import { parsePublicHttpUrl } from '../../lib/net'
import type { Bindings } from '../../lib/types'

type Kind = 'book' | 'comic' | 'listen' | 'video'
type Row = { slot: 'recent' | 'position' | 'shelf'; key: string; value: unknown }
const kinds = new Set(['book', 'comic', 'listen', 'video'])
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const text = (v: unknown, max: number, empty = false): v is string =>
  typeof v === 'string' && (empty || v.length > 0) && v.length <= max
const number = (v: unknown, max: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max

// Allow only the structured metadata needed for resume. Never store chapters,
// source scripts, credentials, arbitrary request metadata, or browser identifiers.
function validRow(kind: Kind, row: unknown): Row | null {
  if (!object(row) || !text(row.key, 4096)) return null
  const { slot, key, value } = row
  let parts: unknown
  try { parts = JSON.parse(key) } catch { return null }
  if (!Array.isArray(parts) || !parts.every((v,i) => text(v, 2048, kind==='video' && i===2) || (kind==='comic' && slot==='position' && i===2 && number(v,Number.MAX_SAFE_INTEGER)))) return null
  if (slot === 'shelf' && parts.length === 2 && key === JSON.stringify(parts)) {
    if (value === null) return { slot, key, value }
    if (kind === 'video') {
      const item = videoBookmark(value)
      return item && key === videoShelfKey(item) ? { slot, key, value: item } : null
    }
    const item = mediaBookmark(kind, value)
    if (!item || key !== JSON.stringify([item.source,item.id])) return null
    return { slot, key, value: item }
  }
  if (slot === 'position' && (kind === 'book' || kind === 'comic')) {
    if (kind === 'book') {
      const paragraph = parts.length === 3 && parts[2] === 'paragraph'
      if ((!paragraph && parts.length !== 2) || !number(value, paragraph ? 1_000_000 : 1)) return null
    } else if ((parts.length !== 3 && parts.length !== 4) || !number(value, 1_000_000)) return null
    return { slot, key, value }
  }
  if (slot !== 'recent' || !object(value)) return null
  if (kind === 'book') {
    const { sourceId, srcIndex, bookUrl, title, chapter, chapterUrl } = value
    if (!number(sourceId, Number.MAX_SAFE_INTEGER) || !number(srcIndex, 100000) ||
        !text(bookUrl, 2048) || !text(title, 500) || !text(chapter, 500, true) || !text(chapterUrl, 2048) ||
        key !== JSON.stringify([String(sourceId), bookUrl])) return null
    const segments = bookSegments(value.segments,sourceId,bookUrl)
    return { slot, key, value: { sourceId, srcIndex, bookUrl, title, chapter, chapterUrl, ...(segments ? {segments} : {}) } }
  }
  if (kind === 'comic') {
    const { sourceKey, comicId, title, ep, epKey } = value
    if (!text(sourceKey, 200) || !text(comicId, 2048) || !text(title, 500) ||
        !text(ep, 500, true) || !text(epKey, 4096) || key !== JSON.stringify([sourceKey, comicId])) return null
    return { slot, key, value: { sourceKey, comicId, title, ep, epKey } }
  }
  if (kind === 'listen') {
    const progress = listenProgress(key, value)
    return progress ? { slot, key, value: progress } : null
  }
  const { site_name, video_id, title, episode, position_sec, duration_sec } = value
  if (!text(site_name, 200) || !text(video_id, 2048) || !text(title, 500, true) ||
      !text(episode, 500, true) || !number(position_sec, 10_000_000) || !number(duration_sec, 10_000_000) ||
      key !== JSON.stringify([site_name, video_id, episode])) return null
  const cover = text(value.cover, 4096) ? parsePublicHttpUrl(value.cover)?.href : undefined
  const edition = savedVideoEdition(value.edition)
  return { slot, key, value: { site_name, video_id, title, episode, position_sec, duration_sec, cover, edition } }
}

const progress = new Hono<{ Bindings: Bindings }>()
progress.use('*', async (c, next) => {
  c.header('Cache-Control', 'private, no-store')
  c.header('Vary', 'Cookie')
  await next()
})
progress.use('*', requireAdmin())
const generation = async (db: D1Database, kind: string) =>
  (await db.prepare('SELECT generation FROM owner_media_progress_epoch WHERE kind=?').bind(kind).first<{generation:number}>())?.generation ?? 0

progress.get('/:kind', async c => {
  const kind = c.req.param('kind')
  if (!kinds.has(kind)) return c.json({ error: '无效类型' }, 400)
  // A single read snapshot for epoch and rows. An intervening clear causes
  // subsequent writes with the old generation to be rejected, not resurrected.
  const [epochResult, rowsResult] = await c.env.DB.batch([
    c.env.DB.prepare('SELECT generation FROM owner_media_progress_epoch WHERE kind=?').bind(kind),
    c.env.DB.prepare('SELECT slot,item_key,payload,updated_at FROM owner_media_progress WHERE kind=? ORDER BY updated_at DESC,item_key').bind(kind),
  ])
  const epoch = Number((epochResult.results[0] as {generation?:number}|undefined)?.generation ?? 0)
  const rows = (rowsResult.results as {slot:Row['slot'];item_key:string;payload:string;updated_at:number}[]).map(r => ({
    slot:r.slot, key:r.item_key, value:JSON.parse(r.payload), at:r.updated_at,
  }))
  return c.json({ generation:epoch, rows })
})

progress.post('/:kind', bodyLimit({maxSize: 48_000, onError:c=>c.json({error:'请求体太大'},413)}), async c => {
  const kind = c.req.param('kind') as Kind
  if (!kinds.has(kind)) return c.json({ error: '无效类型' }, 400)
  const origin = c.req.header('Origin')
  if ((origin && origin !== new URL(c.req.url).origin) || c.req.header('Sec-Fetch-Site') === 'cross-site' ||
      !/^application\/json(?:;|$)/i.test(c.req.header('Content-Type') || '')) return c.json({error:'请求来源无效'},403)
  let body: unknown
  try { body=await c.req.json() } catch { return c.json({error:'请求格式错误'},400) }
  if (!object(body) || !number(body.generation, Number.MAX_SAFE_INTEGER) || !Number.isInteger(body.generation))
    return c.json({error:'请求格式错误'},400)
  const epoch = body.generation
  if (epoch !== await generation(c.env.DB, kind)) return c.json({error:'进度已变更'},409)
  const db=c.env.DB
  if (body.op === 'relinkVideo' && kind === 'video') {
    const item = videoBookmark(body.item)
    const siteId = body.siteId
    if (!item || typeof siteId !== 'number' || !Number.isSafeInteger(siteId) || siteId <= 0)
      return c.json({ error: '追剧关联参数无效' }, 400)
    // 同一条语句复核站点与收藏快照。按字段类型和值比较，兼容不同的 JSON 字段顺序。
    // 目标主键被占用时 OR IGNORE 保留原行，历史和收藏时间都不变。
    const result = await db.prepare(
      `UPDATE OR IGNORE owner_media_progress
       SET item_key = ?, payload = json_set(payload, '$.siteId', CAST(? AS INTEGER))
       WHERE kind = 'video' AND slot = 'shelf' AND item_key = ?
         AND COALESCE((SELECT generation FROM owner_media_progress_epoch WHERE kind = 'video'), 0) = ?
         AND NOT EXISTS (SELECT 1 FROM video_sites WHERE id = ?)
         AND (SELECT MIN(id) FROM video_sites WHERE name = ? AND enabled = 1 AND is_special = 0 HAVING COUNT(*) = 1) = ?
         AND CASE WHEN json_valid(payload) THEN
           (SELECT COUNT(*) FROM json_each(payload)) = ?
           AND NOT EXISTS (
             SELECT key, type, atom FROM json_each(?)
             EXCEPT SELECT key, type, atom FROM json_each(payload)
           )
         END`,
    ).bind(videoShelfKey({ siteId, vodId: item.vodId }), siteId, videoShelfKey(item), epoch,
      item.siteId, item.siteName, siteId, Object.keys(item).length, JSON.stringify(item)).run()
    if (!result.meta.changes) return c.json({ error: '原收藏或视频源已变更，请刷新后重试' }, 409)
    return c.json({ ok: true })
  }
  if (body.op === 'removeVideo' && kind === 'video') {
    if (!text(body.site_name, 200) || !text(body.video_id, 2048)) return c.json({error:'缺少影片标识'},400)
    // validRow 强制逐集键为 JSON.stringify([站名, 影片 ID, 集数])。完整前两项加逗号精确匹配该剧。
    const prefix = JSON.stringify([body.site_name, body.video_id]).slice(0, -1) + ','
    const result = await db.prepare(
      `DELETE FROM owner_media_progress WHERE kind='video' AND slot='recent' AND instr(item_key,?)=1
       AND COALESCE((SELECT generation FROM owner_media_progress_epoch WHERE kind='video'),0)=?`
    ).bind(prefix,epoch).run()
    if (!result.meta.changes && epoch !== await generation(db, kind)) return c.json({error:'进度已变更'},409)
    return c.json({ok:true,generation:epoch})
  }
  if (body.op === 'remove' && kind === 'video') {
    if (!text(body.key, 4096)) return c.json({error:'缺少播放记录标识'},400)
    // The key identifies one episode. Keep the epoch and other episodes intact.
    const result = await db.prepare(
      `DELETE FROM owner_media_progress WHERE kind='video' AND slot='recent' AND item_key=?
       AND COALESCE((SELECT generation FROM owner_media_progress_epoch WHERE kind='video'),0)=?`
    ).bind(body.key,epoch).run()
    if (!result.meta.changes && epoch !== await generation(db, kind)) return c.json({error:'进度已变更'},409)
    return c.json({ok:true,generation:epoch})
  }
  if (body.op === 'clear') {
    // Initialize the epoch row if necessary; deletion and epoch bump are atomic.
    const result=await db.batch([
      db.prepare('INSERT OR IGNORE INTO owner_media_progress_epoch(kind,generation) VALUES (?,0)').bind(kind),
      db.prepare('UPDATE owner_media_progress_epoch SET generation=generation+1 WHERE kind=? AND generation=?').bind(kind,epoch),
      db.prepare("DELETE FROM owner_media_progress WHERE kind=? AND slot!='shelf' AND generation<? AND (SELECT generation FROM owner_media_progress_epoch WHERE kind=?)=?").bind(kind,epoch+1,kind,epoch+1),
    ])
    if (!result[1].meta.changes) return c.json({error:'进度已变更'},409)
    return c.json({ok:true,generation:epoch+1})
  }
  if (body.op !== 'write' || !Array.isArray(body.rows) || !body.rows.length || body.rows.length>8)
    return c.json({error:'请求格式错误'},400)
  const rows=body.rows.map(row=>validRow(kind,row))
  if (rows.some(row=>!row)) return c.json({error:'无效进度'},400)
  if (kind === 'video') {
    // 只在追剧写入时复核站点，普通进度上报不增加查询。已停用的旧收藏仍可移除。
    const ids = new Set(rows.filter(row => row?.slot === 'shelf' && row.value)
      .map(row => (row!.value as VideoShelfItem).siteId))
    if (ids.size) {
      const sites = await db.prepare(
        'SELECT id FROM video_sites WHERE enabled=1 AND is_special=0 AND id IN (SELECT value FROM json_each(?))',
      ).bind(JSON.stringify([...ids])).all()
      if (sites.results.length !== ids.size) return c.json({error:'仅支持已启用的普通视频源'},400)
    }
  }
  const now=Date.now()
  // 一批最多八条，保留同批观看顺序，避免刷新后按集名排序选错最新一集。
  const statements=rows.map((row,index)=>row!.slot==='shelf' && row!.value===null ? db.prepare(
    `DELETE FROM owner_media_progress WHERE kind=? AND slot='shelf' AND item_key=?
      AND COALESCE((SELECT generation FROM owner_media_progress_epoch WHERE kind=?),0)=?`
  ).bind(kind,row!.key,kind,epoch) : db.prepare(
    `INSERT INTO owner_media_progress(kind,slot,item_key,payload,updated_at,generation)
      SELECT ?,?,?,?,?,? WHERE COALESCE((SELECT generation FROM owner_media_progress_epoch WHERE kind=?),0)=?
      ON CONFLICT(kind,slot,item_key) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at,generation=excluded.generation`
  ).bind(kind,row!.slot,row!.key,JSON.stringify(row!.value),kind==='video' && row!.slot==='recent' ? now+index : now,epoch,kind,epoch))
  for (const slot of ['recent','position']) if (rows.some(r=>r?.slot===slot)) statements.push(db.prepare(
    `DELETE FROM owner_media_progress WHERE kind=? AND slot=? AND item_key IN
      (SELECT item_key FROM owner_media_progress WHERE kind=? AND slot=? ORDER BY updated_at DESC,item_key LIMIT -1 OFFSET ?)
      AND COALESCE((SELECT generation FROM owner_media_progress_epoch WHERE kind=?),0)=?`
  ).bind(kind,slot,kind,slot,slot==='position'?500:kind==='video'?20:100,kind,epoch))
  const ack=await db.batch(statements)
  // A repeated deletion succeeds if the item was already absent.
  if (ack.slice(0,rows.length).some(r=>!r.meta.changes) && epoch!==await generation(db,kind))
    return c.json({error:'进度已变更'},409)
  return c.json({ok:true,generation:epoch})
})
export default progress
