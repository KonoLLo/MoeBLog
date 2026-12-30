import { cached } from '../../lib/cache'
import { isBackupPath } from '../../lib/backupPath'
import type { Bindings } from '../../lib/types'

/**
 * 图床后端驱动。
 * R2 仅使用已有绑定，注意免费额度。
 * 要加新后端就在这里加一个实现，并在 BACKENDS 里登记。
 */
export interface ImageBackend {
  name: string
  upload(key: string, body: ArrayBuffer, mime: string): Promise<{ url: string }>
  remove(key: string): Promise<void>
}

const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'])
export const MAX_UPLOAD = 10 * 1024 * 1024

export function isAllowedMime(mime: string): boolean {
  return ALLOWED_MIME.has(mime)
}

function extOf(mime: string): string {
  return { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif' }[mime] ?? 'bin'
}

/** 文件名由服务端生成，不信任上传方给的原始文件名 */
export function makeKey(mime: string): string {
  const now = new Date()
  const ym = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`
  const bytes = crypto.getRandomValues(new Uint8Array(6))
  const rand = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `${ym}/${rand}.${extOf(mime)}`
}

function basicAuth(user: string, pass: string): string {
  const raw = `${user}:${pass}`
  const bytes = new TextEncoder().encode(raw)
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return 'Basic ' + btoa(bin)
}

/** 图床后端的配置。数据库里配的优先，没配过就用环境变量 */
export interface ImgConfig {
  backend: string
  webdavUrl: string
  webdavUser: string
  webdavPass: string
  publicBase: string
  tgToken: string
  tgChat: string
}

const CONFIG_KEYS = [
  'img_backend',
  'img_webdav_url',
  'img_webdav_user',
  'img_webdav_pass',
  'img_public_base',
  'img_tg_token',
  'img_tg_chat',
]

export async function loadImgConfig(env: Bindings, db: D1Database): Promise<ImgConfig> {
  return cached<ImgConfig>(env, 'img-config', 3600, async () => {
    const { results } = await db
      .prepare(`SELECT key, value FROM site_config WHERE key IN (${CONFIG_KEYS.map(() => '?').join(',')})`)
      .bind(...CONFIG_KEYS)
      .all<{ key: string; value: string }>()

    const m = new Map((results ?? []).map((r) => [r.key, r.value]))
    const pick = (k: string, envVal?: string) => (m.get(k) ?? '').trim() || (envVal ?? '').trim()

    return {
      backend: pick('img_backend', env.IMG_BACKEND).toLowerCase(),
      webdavUrl: pick('img_webdav_url', env.IMG_WEBDAV_URL).replace(/\/+$/, ''),
      webdavUser: pick('img_webdav_user', env.IMG_WEBDAV_USER),
      webdavPass: (m.get('img_webdav_pass') ?? '').trim() || (env.IMG_WEBDAV_PASS ?? '').trim(),
      publicBase: pick('img_public_base', env.IMG_PUBLIC_BASE).replace(/\/+$/, ''),
      tgToken: pick('img_tg_token', env.IMG_TG_TOKEN),
      tgChat: pick('img_tg_chat', env.IMG_TG_CHAT),
    }
  })
}

/** WebDAV：标准协议，自建服务器最可控 */
function webdav(cfg: ImgConfig): ImageBackend | null {
  const base = cfg.webdavUrl
  if (!base) return null
  const publicBase = cfg.publicBase || base

  const headers = (extra: Record<string, string> = {}) => ({
    Authorization: basicAuth(cfg.webdavUser, cfg.webdavPass),
    ...extra,
  })

  return {
    name: 'webdav',
    async upload(key, body, mime) {
      const res = await fetch(`${base}/${key}`, {
        method: 'PUT',
        headers: headers({ 'Content-Type': mime }),
        body,
        signal: AbortSignal.timeout(45_000),
        redirect: 'manual',
      })
      if (!res.ok && res.status !== 201 && res.status !== 204) {
        void res.body?.cancel().catch(() => undefined)
        throw new Error(`WebDAV 上传失败：${res.status}`)
      }
      return { url: `${publicBase}/${key}` }
    },
    async remove(key) {
      const res = await fetch(`${base}/${key}`, {
        method: 'DELETE',
        headers: headers(),
        signal: AbortSignal.timeout(20_000),
        redirect: 'manual',
      })
      void res.body?.cancel().catch(() => undefined)
      if (!res.ok && res.status !== 404) throw new Error(`WebDAV 删除失败：${res.status}`)
    },
  }
}

/** Telegram：用 Bot 把图片发到频道，拿 file_id。零流量费，稳定性好。 */
function telegram(cfg: ImgConfig): ImageBackend | null {
  const token = cfg.tgToken
  const chatId = cfg.tgChat
  if (!token || !chatId) return null

  return {
    name: 'telegram',
    async upload(key, body, mime) {
      const form = new FormData()
      form.append('chat_id', chatId)
      form.append('document', new Blob([body], { type: mime }), key.split('/').pop() ?? 'image')

      const res = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(45_000),
        redirect: 'manual',
      })
      if (!res.ok) {
        void res.body?.cancel().catch(() => undefined)
        throw new Error(`Telegram 上传失败：${res.status}`)
      }

      const data = (await res.json()) as { ok?: boolean; result?: { document?: { file_id?: string } } }
      const fileId = data.result?.document?.file_id
      if (!data.ok || !fileId) throw new Error('Telegram 没有返回文件标识')

      return { url: `/api/img/tg/${fileId}` }
    },
    async remove() {
      // Telegram 不支持删除已发送文件，只删本站索引
    },
  }
}

/** R2：Cloudflare 自带对象存储，零出口流量费。注意它在大陆访问同样慢。 */
function r2(env: Bindings): ImageBackend | null {
  const bucket = env.IMG_BUCKET
  if (!bucket) return null

  return {
    name: 'r2',
    async upload(key, body, mime) {
      if (isBackupPath(key)) throw new Error('图片路径无效')
      await bucket.put(key, body, { httpMetadata: { contentType: mime } })
      return { url: `/api/img/r2/${key}` }
    },
    async remove(key) {
      if (isBackupPath(key)) throw new Error('图片路径无效')
      await bucket.delete(key)
    },
  }
}

const BACKENDS: Record<string, (env: Bindings, cfg: ImgConfig) => ImageBackend | null> = {
  webdav: (_env, cfg) => webdav(cfg),
  telegram: (_env, cfg) => telegram(cfg),
  r2: (env) => r2(env),
}

export function backendFor(env: Bindings, cfg: ImgConfig, name: string): ImageBackend | null {
  if (!Object.hasOwn(BACKENDS, name)) return null
  return BACKENDS[name](env, cfg)
}

export function activeBackend(env: Bindings, cfg: ImgConfig): ImageBackend | null {
  return backendFor(env, cfg, cfg.backend)
}

/** 驱动清单给后台展示用 */
export const BACKEND_NAMES = Object.keys(BACKENDS)
