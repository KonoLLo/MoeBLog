const enc = new TextEncoder()

export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

function isPublicIPv4(host: string): boolean {
  const raw = host.split('.')
  if (raw.length !== 4) return false
  const parts: number[] = []
  for (const p of raw) {
    if (!/^\d{1,3}$/.test(p)) return false
    const n = Number(p)
    if (n > 255) return false
    parts.push(n)
  }
  const [a, b, c] = parts
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false
  if (a === 100 && b >= 64 && b <= 127) return false
  if (a === 169 && b === 254) return false
  if (a === 172 && b >= 16 && b <= 31) return false
  if (a === 192 && b === 168) return false
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false
  if (a === 192 && b === 88 && c === 99) return false
  if (a === 198 && (b === 18 || b === 19)) return false
  if (a === 198 && b === 51 && c === 100) return false
  if (a === 203 && b === 0 && c === 113) return false
  return true
}

function parseIPv6(host: string): number[] | null {
  const text = host.toLowerCase()
  if (!text.includes(':')) return null
  const halves = text.split('::')
  if (halves.length > 2) return null
  const parseSide = (side: string): number[] | null => {
    if (!side) return []
    const out: number[] = []
    for (const part of side.split(':')) {
      if (!part) return null
      if (part.includes('.')) {
        if (!isPublicIPv4OrAny(part)) return null
        const v = part.split('.').map(Number)
        out.push((v[0] << 8) | v[1], (v[2] << 8) | v[3])
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(part)) return null
        out.push(parseInt(part, 16))
      }
    }
    return out
  }
  const left = parseSide(halves[0])
  const right = halves.length === 2 ? parseSide(halves[1]) : []
  if (!left || !right) return null
  if (halves.length === 2) {
    const missing = 8 - left.length - right.length
    if (missing < 1) return null
    return [...left, ...new Array<number>(missing).fill(0), ...right]
  }
  return left.length === 8 ? left : null
}

function isPublicIPv4OrAny(host: string): boolean {
  const raw = host.split('.')
  if (raw.length !== 4) return false
  for (const p of raw) {
    if (!/^\d{1,3}$/.test(p) || Number(p) > 255) return false
  }
  return true
}

function embeddedIPv4(words: number[], hi: number, lo: number): string {
  const a = words[hi] >> 8
  const b = words[hi] & 0xff
  const c = words[lo] >> 8
  const d = words[lo] & 0xff
  return `${a}.${b}.${c}.${d}`
}

function isPublicIPv6(host: string): boolean {
  const clean = host.split('%')[0]
  const w = parseIPv6(clean)
  if (!w) return false
  const allZeroPrefix = w[0] === 0 && w[1] === 0 && w[2] === 0 && w[3] === 0 && w[4] === 0
  if (allZeroPrefix && w[5] === 0 && w[6] === 0 && (w[7] === 0 || w[7] === 1)) return false
  if (allZeroPrefix && w[5] === 0xffff) return isPublicIPv4(embeddedIPv4(w, 6, 7))
  if (allZeroPrefix && w[5] === 0) return false
  if ((w[0] & 0xfe00) === 0xfc00) return false
  if ((w[0] & 0xffc0) === 0xfe80 || (w[0] & 0xffc0) === 0xfec0) return false
  if ((w[0] & 0xff00) === 0xff00) return false
  if (w[0] === 0x2001 && w[1] === 0x0db8) return false
  if (w[0] === 0x2001 && (w[1] & 0xfff0) === 0x0010) return false
  if (w[0] === 0x0100 && w[1] === 0 && w[2] === 0 && w[3] === 0) return false
  if (w[0] === 0x2002) return isPublicIPv4(embeddedIPv4(w, 1, 2))
  if (w[0] === 0x0064 && w[1] === 0xff9b) return isPublicIPv4(embeddedIPv4(w, 6, 7))
  return true
}

export function isPublicHost(hostname: string): boolean {
  let h = (hostname || '').trim().toLowerCase()
  if (!h) return false
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1)
  h = h.replace(/\.+$/, '')
  if (!h) return false
  if (h.includes(':')) return isPublicIPv6(h)
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.home.arpa')) {
    return false
  }
  if (/^[0-9.]+$/.test(h) || /^0x[0-9a-f]+$/i.test(h)) return isPublicIPv4(h)
  if (!h.includes('.')) return false
  return !/[\s/@]/.test(h)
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

export function b64urlEncode(str: string): string {
  return bytesToB64url(enc.encode(str))
}

export function b64urlDecode(s: string): string {
  const b = s.replace(/-/g, '+').replace(/_/g, '/')
  const pad = b + '='.repeat((4 - (b.length % 4)) % 4)
  const bin = atob(pad)
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)))
}
