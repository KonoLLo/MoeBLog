import { isPublicHost } from '../../shared/validation/publicHost'

const enc = new TextEncoder()

export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

export function parsePublicHttpUrl(raw: string): URL | null {
  try {
    const u = new URL(raw)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    if (u.username || u.password) return null
    if (!isPublicHost(u.hostname)) return null
    return u
  } catch {
    return null
  }
}

/**
 * Referer 只作为请求头转发，不是被抓取的目标地址。
 * 部分书源会写死 https://localhost/ 之类的来源，不能套用公网地址校验；
 * 但必须是合法的 http(s) 地址且不含换行/控制字符，避免头注入。
 */
export function parseHttpReferer(raw: string): URL | null {
  if (!raw || raw.length > 4096) return null
  if (/[\u0000-\u001f\u007f]/.test(raw)) return null
  try {
    const u = new URL(raw)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    if (u.username || u.password) return null
    return u
  } catch {
    return null
  }
}

export async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = 15_000,
): Promise<Response> {
  const controller = new AbortController()
  const external = init.signal
  const onAbort = () => controller.abort()
  if (external) {
    if (external.aborted) controller.abort()
    else external.addEventListener('abort', onAbort, { once: true })
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(input, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
    external?.removeEventListener('abort', onAbort)
  }
}

/** 按实际字节数和剩余时间读取有限响应体，不能信任 Content-Length。 */
export async function readBoundedBody(res: Response, maxBytes: number, timeoutMs = 15_000): Promise<ArrayBuffer> {
  const rawLen = res.headers.get('content-length')
  if (rawLen !== null && Number(rawLen) > maxBytes) {
    void res.body?.cancel().catch(() => undefined)
    throw new Error('响应过大')
  }
  if (!res.body) return new ArrayBuffer(0)
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('响应超时')), timeoutMs)
    })
    while (true) {
      const { done, value } = await Promise.race([reader.read(), deadline])
      if (done) break
      total += value.byteLength
      if (total > maxBytes || chunks.length >= 8192) throw new Error('响应过大')
      chunks.push(value)
    }
    const out = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.byteLength }
    return out.buffer
  } catch (err) {
    void reader.cancel().catch(() => undefined)
    throw err
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    reader.releaseLock()
  }
}

/** 不限制合法长视频的总时长；仅在等待上游下一块数据时计时。 */
export function withIdleStreamTimeout(body: ReadableStream<Uint8Array>, timeoutMs = 30_000): ReadableStream<Uint8Array> {
  const reader = body.getReader()
  let cancelled = false
  const release = () => { try { reader.releaseLock() } catch {} }
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('视频源响应超时')), timeoutMs) })
        const next = await Promise.race([reader.read(), timeout])
        if (cancelled) return
        if (next.done) { controller.close(); release() }
        else controller.enqueue(next.value)
      } catch (error) {
        if (!cancelled) {
          void reader.cancel().catch(() => undefined)
          controller.error(error)
          release()
        }
      } finally { if (timer !== undefined) clearTimeout(timer) }
    },
    cancel(reason) {
      cancelled = true
      const done = reader.cancel(reason)
      release()
      return done
    },
  }, { highWaterMark: 0 })
}

export function bytesToB64url(bytes: Uint8Array): string {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export async function hmacBase64url(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payload))
  return bytesToB64url(new Uint8Array(sig))
}

export function b64urlEncode(str: string): string {
  return bytesToB64url(enc.encode(str))
}

export function b64urlToBytes(s: string): Uint8Array {
  const b = s.replace(/-/g, '+').replace(/_/g, '/')
  const pad = b + '='.repeat((4 - (b.length % 4)) % 4)
  const bin = atob(pad)
  return Uint8Array.from(bin, (c) => c.charCodeAt(0))
}

export function b64urlDecode(s: string): string {
  return new TextDecoder().decode(b64urlToBytes(s))
}
