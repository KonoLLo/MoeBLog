import { Hono } from 'hono'
import type { Bindings } from '../../lib/types'
import { requireAdmin } from '../../lib/auth'
import { activeBackend, backendFor, BACKEND_NAMES, isAllowedMime, loadImgConfig, makeKey, MAX_UPLOAD } from './backends'
import { isBackupPath } from '../../lib/backupPath'
import { validThumbnail, MAX_THUMB_BYTES } from '../../../shared/image/imageThumbnail'
import { cacheJson, invalidate, invalidatePrefix } from '../../lib/cache'

const img = new Hono<{ Bindings: Bindings }>()

// Keep historical public files and MIME/streaming behavior, but never give
// their contents the blog's document privileges when opened as a page.
const IMAGE_RESPONSE_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "sandbox; default-src 'none'",
  'Referrer-Policy': 'no-referrer',
} as const

function safeCachedImage(hit: Response): Response {
  const headers = new Headers(hit.headers)
  for (const [key, value] of Object.entries(IMAGE_RESPONSE_HEADERS)) headers.set(key, value)
  return new Response(hit.body, { status: hit.status, statusText: hit.statusText, headers })
}

/** 按文件头判断真实类型，不信任上传方给的 Content-Type */
function sniffMime(buf: ArrayBuffer): string | null {
  const b = new Uint8Array(buf.slice(0, 12))
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg'
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png'
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif'
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) {
    return 'image/webp'
  }
  return null
}

img.get('/config', requireAdmin(), async (c) => {
  const cfg = await loadImgConfig(c.env, c.env.DB)
  const b = activeBackend(c.env, cfg)
  return c.json({
    configured: !!b,
    backend: b?.name ?? null,
    available: BACKEND_NAMES,
    configuredBackends: BACKEND_NAMES.filter(name => !!backendFor(c.env,cfg,name)),
    config: {
      backend: cfg.backend,
      webdavUrl: cfg.webdavUrl,
      webdavUser: cfg.webdavUser,
      publicBase: cfg.publicBase,
      tgChat: cfg.tgChat,
      // 密码和 token 不回给前端，只说有没有配过
      webdavPass: !!cfg.webdavPass,
      tgToken: !!cfg.tgToken,
    },
  })
})

/** 保存图床后端配置。密码和 token 留空就保持原值 */
img.put('/config', requireAdmin(), async (c) => {
  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: '请求格式错误' }, 400)
  }

  const cfg = await loadImgConfig(c.env, c.env.DB)
  const now = Math.floor(Date.now() / 1000)
  const selected=String(body.backend ?? cfg.backend).trim().toLowerCase()
  if(body.backend!==undefined&&!BACKEND_NAMES.includes(selected))return c.json({error:'图床后端无效'},400)

  const items: [string, string][] = [
    ['img_backend', selected],
    ['img_webdav_url', String(body.webdavUrl ?? cfg.webdavUrl).trim()],
    ['img_webdav_user', String(body.webdavUser ?? cfg.webdavUser).trim()],
    ['img_public_base', String(body.publicBase ?? cfg.publicBase).trim()],
    ['img_tg_chat', String(body.tgChat ?? cfg.tgChat).trim()],
  ]
  if (body.webdavPass) items.push(['img_webdav_pass', String(body.webdavPass)])
  if (body.tgToken) items.push(['img_tg_token', String(body.tgToken)])

  await c.env.DB.batch(items.map(([k, v]) =>
    c.env.DB.prepare('INSERT OR REPLACE INTO site_config (key, value, updated_at) VALUES (?, ?, ?)').bind(k, v, now),
  ))
  await invalidate(c.env, 'img-config')

  return c.json({ ok: true })
})

img.post('/upload', requireAdmin(), async (c) => {
  const cfg = await loadImgConfig(c.env, c.env.DB)
  let form: FormData
  try {
    form = await c.req.formData()
  } catch {
    return c.json({ error: '请求格式错误' }, 400)
  }

  const override=form.get('backend')
  if(override!==null&&(typeof override!=='string'||!BACKEND_NAMES.includes(override)))return c.json({error:'图床后端无效'},400)
  const backend=override===null?activeBackend(c.env,cfg):backendFor(c.env,cfg,override)
  if(!backend)return c.json({error:'所选图床后端尚未配置'},503)

  const file = form.get('file') as File | null
  if (!file || typeof file === 'string') return c.json({ error: '没有收到文件' }, 400)
  if (file.size === 0) return c.json({ error: '文件是空的' }, 400)
  if (file.size > MAX_UPLOAD) return c.json({ error: `文件超过 ${MAX_UPLOAD / 1024 / 1024} MB 上限` }, 413)

  const body = await file.arrayBuffer()
  const mime = sniffMime(body)
  if (!mime || !isAllowedMime(mime)) {
    return c.json({ error: '只支持 JPG / PNG / WebP / GIF 图片' }, 400)
  }

  const key = makeKey(mime)

  let url:string
  try { url=(await backend.upload(key,body,mime)).url }
  catch { return c.json({error:'原图上传失败'},502) }
  let id:number
  try {
    const res=await c.env.DB.prepare(
      'INSERT INTO images (name, backend, remote_key, url, size, mime, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).bind(file.name.slice(0,120),backend.name,key,url,file.size,mime,Math.floor(Date.now()/1000)).run()
    id=Number(res.meta.last_row_id)
  }catch{
    let cleaned=false
    if(backend.name!=='telegram')try{
      const indexed=await c.env.DB.prepare('SELECT id FROM images WHERE backend=? AND remote_key=?').bind(backend.name,key).first()
      if(!indexed){await backend.remove(key);cleaned=true}
    }catch{/* if commit status is unknown preserve remote object */}
    return c.json({error:cleaned?'图片索引保存失败，已尝试清理原图':'图片索引保存失败，图床可能仍保留原文件，请勿重复上传'},502)
  }
  const thumb=form.get('thumbnail') as File|string|null
  let thumbUrl:string|null=null
  let thumbnailWarning:string|undefined
  try{if(thumb&&typeof thumb!=='string'&&(backend.name!=='telegram'||form.get('telegramThumbnail')==='1')){
    if(thumb.size>0&&thumb.size<=MAX_THUMB_BYTES&&thumb.size<file.size){
      const data=await thumb.arrayBuffer()
      const dims=validThumbnail(new Uint8Array(data))
      if(dims){
        const thumbKey=makeKey(dims.mime)
        try{
          const uploaded=await backend.upload(thumbKey,data,dims.mime)
          try{
            const saved=await c.env.DB.prepare('UPDATE images SET thumb_url=?,thumb_remote_key=? WHERE id=?').bind(uploaded.url,thumbKey,id).run()
            if(saved.meta.changes!==1)throw new Error('image row changed')
            thumbUrl=uploaded.url
          }catch{
            if(backend.name!=='telegram')try{
              const indexed=await c.env.DB.prepare('SELECT thumb_remote_key FROM images WHERE id=?').bind(id).first<{thumb_remote_key:string|null}>()
              if(!indexed||indexed.thumb_remote_key!==thumbKey)await backend.remove(thumbKey)
            }catch{/* unknown commit status: retain remote object */}
            thumbnailWarning='缩略图索引保存失败，原图已保留；图床可能仍有缩略图文件'
          }
        }catch{thumbnailWarning='缩略图上传失败，原图已保留；图床可能仍有缩略图文件'}
      }else thumbnailWarning='缩略图格式或尺寸不符合要求，原图已保留'
    }else thumbnailWarning='缩略图大小不符合要求，原图已保留'
  }
  }catch{thumbnailWarning='缩略图读取失败，原图已保留'}
  return c.json({ok:true,id,backend:backend.name,url,name:file.name,size:file.size,mime,thumb_url:thumbUrl,...(thumbnailWarning?{thumbnailWarning}:{})},201)
})

img.get('/list', requireAdmin(), async (c) => {
  const before=Number(c.req.query('before')??0)
  if(!Number.isSafeInteger(before)||before<0)return c.json({error:'分页游标无效'},400)
  const limit=Number(c.req.query('limit')??24)
  if(![4,6,8,24].includes(limit))return c.json({error:'每页数量无效'},400)
  const page=c.env.DB.prepare(
    `SELECT id, name, backend, url, thumb_url, size, mime, created_at FROM images
     ${before?'WHERE id < ?':''} ORDER BY id DESC LIMIT ?`)
  const {results}=await (before?page.bind(before,limit+1):page.bind(limit+1)).all<{id:number,name:string,backend:string,url:string,thumb_url:string|null,size:number,mime:string,created_at:number}>()
  const images=results.slice(0,limit)
  const total=c.req.query('count')==='1'?Number((await c.env.DB.prepare('SELECT COUNT(*) AS n FROM images').first<{n:number}>())?.n??0):undefined
  return c.json({images,next:results.length>limit?images.at(-1)!.id:null,...(total===undefined?{}:{total})})
})

img.delete('/:id', requireAdmin(), async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ error: 'ID 无效' }, 400)

  const row = await c.env.DB.prepare('SELECT backend, remote_key, url, thumb_url, thumb_remote_key FROM images WHERE id = ?')
    .bind(id)
    .first<{ backend: string; remote_key: string; url:string; thumb_url:string|null; thumb_remote_key:string|null }>()
  if (!row) return c.json({ error: '图片不存在' }, 404)

  // Telegram supports index deletion only. For object storage, use the
  // image's original backend, never the current upload default.
  if(row.backend!=='telegram'){
    const cfg=await loadImgConfig(c.env,c.env.DB)
    const backend=backendFor(c.env,cfg,row.backend)
    if(row.backend==='webdav' && row.url!==`${cfg.publicBase||cfg.webdavUrl}/${row.remote_key}`)
      return c.json({error:'图片原 WebDAV 地址与现配置不一致，未删除'},409)
    if(row.backend==='r2' && row.url!==`/api/img/r2/${row.remote_key}`)
      return c.json({error:'图片原 R2 地址与记录不一致，未删除'},409)
    if(!backend)return c.json({error:'图片原存储后端未配置，未删除'},503)
    if(row.thumb_url||row.thumb_remote_key){
      const expected=row.backend==='r2'?`/api/img/r2/${row.thumb_remote_key}`:`${cfg.publicBase||cfg.webdavUrl}/${row.thumb_remote_key}`
      if(!row.thumb_remote_key||row.thumb_remote_key===row.remote_key||row.thumb_url!==expected)return c.json({error:'缩略图原存储记录不一致，未删除'},409)
    }
    try {
      if(row.thumb_remote_key)await backend.remove(row.thumb_remote_key)
      await backend.remove(row.remote_key)
    }
    catch { return c.json({error:'原图床文件删除失败，已保留本站记录'},502) }
  }

  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM albums WHERE image_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM images WHERE id = ?').bind(id),
  ])
  await Promise.all([invalidatePrefix(c.env, 'albums:'),invalidate(c.env,'cover-urls')])
  return c.json({ ok: true, indexOnly: row.backend==='telegram' })
})

/** R2 后端的图片读取。公开访问，带长期缓存头。 */
img.get('/r2/*', async (c) => {
  const bucket = c.env.IMG_BUCKET
  if (!bucket) return c.json({ error: '没有配置 R2' }, 503)

  const key = c.req.path.replace(/^\/api\/img\/r2\//, '')
  if (isBackupPath(key)) return c.json({ error: '图片不存在' }, 404)
  if (!key || key.includes('..')) return c.json({ error: '路径不合法' }, 400)

  const obj = await bucket.get(key)
  if (!obj) return c.json({ error: '图片不存在' }, 404)

  return new Response(obj.body, {
    headers: {
      ...IMAGE_RESPONSE_HEADERS,
      'Content-Type': obj.httpMetadata?.contentType ?? 'application/octet-stream',
      'Cache-Control': 'public, max-age=31536000, immutable',
      ETag: obj.httpEtag,
    },
  })
})

/** Telegram 后端的图片读取：按 fileId 缓存转发结果，每个文件一小时只回源一次 */
img.get('/tg/:fileId', async (c) => {
  const fileId = c.req.param('fileId')
  const cache = caches.default
  // Do not reuse entries cached before the document-isolation headers.
  const cacheKey = new Request(`https://moehub-cache.internal/img-tg-v2/${encodeURIComponent(fileId)}`)
  try {
    const hit = await cache.match(cacheKey)
    if (hit) return safeCachedImage(hit)
  } catch {
    // 缓存不可用就回源
  }

  // token 必须和上传时同源：后台表单把它写进 site_config，只读环境变量会拿不到
  const token = (await loadImgConfig(c.env, c.env.DB)).tgToken
  if (!token) return c.json({ error: '没有配置 Telegram' }, 503)

  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(fileId)}`, {
      signal: AbortSignal.timeout(10_000),
      redirect: 'manual',
    })
    if (!r.ok) {
      void r.body?.cancel().catch(() => undefined)
      return c.json({ error: `Telegram 返回 ${r.status}` }, 502)
    }
    const d = (await r.json()) as { ok?: boolean; description?: string; result?: { file_path?: string } }
    const path = d.result?.file_path
    // Telegram 把原因写在 description 里，吞掉就没法判断是 file_id 不对还是权限不对
    if (!d.ok || !path) return c.json({ error: 'Telegram：' + String(d.description || '文件不存在').slice(0, 90) }, 404)

    // 不能 302 到 api.telegram.org/file/bot<token>/... ：那等于把 Bot Token 发给每个看图的人
    const file = await fetch(`https://api.telegram.org/file/bot${token}/${path}`, {
      signal: AbortSignal.timeout(20_000),
      redirect: 'manual',
    })
    if (!file.ok) {
      void file.body?.cancel().catch(() => undefined)
      return c.json({ error: `Telegram 返回 ${file.status}` }, 502)
    }

    // Telegram 的下载地址恒给 application/octet-stream，照抄过去，站外引用和
    // 直接打开链接会被当成文件下载而不是显示图片
    const upstream = file.headers.get('Content-Type') || ''
    // 上传时按文件头嗅探过真实类型，存在库里；file_path 不一定带扩展名，别只靠它
    const mimeInfo = await cacheJson<{ mime: string | null }>(c.executionCtx, `img-mime:tg:${fileId}`, 86400, async () => {
      const row = await c.env.DB.prepare('SELECT mime FROM images WHERE url = ?')
        .bind('/api/img/tg/' + fileId)
        .first<{ mime: string }>()
      return { mime: row?.mime ?? null }
    })
    const stored = mimeInfo.mime

    const response = new Response(file.body, {
      headers: {
        ...IMAGE_RESPONSE_HEADERS,
        'Content-Type': stored || (upstream.startsWith('image/') ? upstream : mimeOf(path)),
        // getFile 给的地址一小时就换，缓存只开一小时，别拿过期地址喂用户
        'Cache-Control': 'public, max-age=3600',
      },
    })
    try {
      const put = cache.put(cacheKey, response.clone()).catch(() => undefined)
      c.executionCtx.waitUntil(put)
    } catch {
      // waitUntil/缓存写失败不影响当前响应
    }
    return response
  } catch {
    return c.json({ error: 'Telegram 连不上' }, 502)
  }
})

function mimeOf(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase()
  return { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' }[ext ?? ''] ?? 'application/octet-stream'
}

/** 从 GitHub 仓库拉随机图清单，存进 site_config。比在后台手写 URL 数组好维护。 */
img.post('/cover-sync', requireAdmin(), async (c) => {
  let body: { url?: unknown }
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: '请求格式错误' }, 400)
  }

  const url = String(body.url ?? '').trim()
  let target: URL
  try {
    target = new URL(url)
    if (target.protocol !== 'https:' && target.protocol !== 'http:') throw new Error('协议不对')
  } catch {
    return c.json({ error: '地址不合法' }, 400)
  }

  let data: unknown
  try {
    const res = await fetch(target.toString(), {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    })
    if (!res.ok) return c.json({ error: `清单地址返回 ${res.status}` }, 502)
    data = await res.json()
  } catch {
    return c.json({ error: '清单拉不下来' }, 502)
  }

  // 兼容三种常见清单格式：纯数组、{images:[...]}、{分类名:[...]}
  const urls: string[] = []
  const push = (v: unknown) => {
    if (typeof v === 'string' && /^https?:\/\//.test(v)) urls.push(v)
  }
  const walk = (v: unknown, depth: number) => {
    if (depth > 3) return
    if (Array.isArray(v)) v.forEach((x) => walk(x, depth + 1))
    else if (v && typeof v === 'object') Object.values(v).forEach((x) => walk(x, depth + 1))
    else push(v)
  }
  walk(data, 0)

  const unique = [...new Set(urls)].slice(0, 2000)
  if (!unique.length) return c.json({ error: '清单里没有找到图片地址' }, 400)

  await c.env.DB.prepare(
    `INSERT INTO site_config (key, value, updated_at) VALUES ('cover_urls', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  )
    .bind(JSON.stringify(unique), Math.floor(Date.now() / 1000))
    .run()
  await Promise.all([invalidate(c.env, 'site-config'), invalidate(c.env, 'cover-urls')])

  return c.json({ ok: true, count: unique.length, urls: unique.slice(0,24) })
})

export default img
