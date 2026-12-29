import { bytesToB64url, fetchWithTimeout, parsePublicHttpUrl, readBoundedBody } from '../../lib/net'

export class SubscriptionError extends Error {}
export function message(error: unknown) {
  return error instanceof SubscriptionError ? error.message : '读取或保存失败，请稍后重试'
}

const encoder = new TextEncoder()
export async function digest(text: string) {
  return bytesToB64url(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text))))
}

export function subscriptionUrl(raw: unknown) {
  if (typeof raw !== 'string' || raw.length > 2048 || /[\x00-\x1f\x7f]/.test(raw)) return null
  const url = parsePublicHttpUrl(raw.trim())
  if (!url) return null
  url.hash = ''
  return url.href.length <= 2048 ? url.href : null
}

export function scriptUrl(file: string, base: string) {
  if (!file || file.length > 512 || /^(?:[a-z][\w+.-]*:|\/\/)|[\\#\x00-\x1f]/i.test(file)) return null
  try {
    const target = new URL(file, base)
    if (target.origin !== new URL(base).origin || !/\.js$/i.test(target.pathname)) return null
    return subscriptionUrl(target.href)
  } catch { return null }
}

// Only the index is cached. Revalidate on every manual check. A 304 can only
// reuse bytes from the same final URL, never a validator from another hop.
async function download(start: string, maxBytes: number, index: boolean) {
  if (!subscriptionUrl(start)) throw new SubscriptionError('地址须为公网 HTTP(S) 地址')
  const key = index ? new Request('https://moehub-cache.internal/subscription/' + await digest(start)) : null
  let cached: Response | undefined
  if (key) {
    try { cached = await caches.default.match(key) } catch { /* cache is optional */ }
  }
  const deadline = Date.now() + 12_000
  let url = start
  for (let hop = 0; hop <= (index ? 3 : 1); hop++) {
    const headers = new Headers({ Accept: index ? 'application/json, text/plain' : 'application/javascript, text/plain' })
    const matches = cached?.headers.get('X-Target') === url
    if (matches && cached) {
      const tag = cached.headers.get('ETag')
      const date = cached.headers.get('Last-Modified')
      if (tag) headers.set('If-None-Match', tag)
      else if (date) headers.set('If-Modified-Since', date)
    }
    const res = await fetchWithTimeout(url, { headers, redirect: 'manual' }, Math.max(1, deadline - Date.now()))
    if (res.status === 304 && matches && cached) return { url, text: await cached.text() }
    if (res.status !== 200) {
      void res.body?.cancel().catch(() => undefined)
      const location = res.headers.get('Location')
      if (!location || ![301, 302, 303, 307, 308].includes(res.status))
        throw new SubscriptionError('上游返回 HTTP ' + res.status)
      const next = subscriptionUrl(new URL(location, url).href)
      if (!next || (url.startsWith('https:') && !next.startsWith('https:')))
        throw new SubscriptionError('跳转地址不受支持')
      url = next
      continue
    }
    let body: ArrayBuffer
    try {
      body = await readBoundedBody(res, maxBytes, Math.max(1, deadline - Date.now()))
    } catch { throw new SubscriptionError('响应超时或超过大小限制') }
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(body)
    if (key && (res.headers.has('ETag') || res.headers.has('Last-Modified')) &&
        !/no-store|private/i.test(res.headers.get('Cache-Control') ?? '')) {
      try {
        const copy = new Headers({ 'Cache-Control': 'max-age=600', 'X-Target': url })
        for (const name of ['ETag', 'Last-Modified']) {
          const value = res.headers.get(name)
          if (value) copy.set(name, value)
        }
        await caches.default.put(key, new Response(body, { headers: copy }))
      } catch { /* the checked bytes remain usable without the cache */ }
    }
    return { url, text }
  }
  throw new SubscriptionError('上游跳转过多')
}

export async function downloadIndex(url: string) {
  const result = await download(url, 5 * 1024 * 1024, true)
  try {
    return { url: result.url, data: JSON.parse(result.text) as unknown }
  } catch { throw new SubscriptionError('订阅不是有效的 JSON') }
}

export async function downloadScript(url: string, expectedVersion: string) {
  const { text } = await download(url, 1_500_000, false)
  const sourceClass = text.match(/class\s+([A-Za-z_$][\w$]*)\s+extends\s+ComicSource\b/)
  if (!sourceClass) throw new SubscriptionError('未找到 Venera 漫画源类')

  // Parse as data only. Do not execute an upstream script in the Worker.
  const { parser } = await import('@lezer/javascript')
  let root
  try {
    root = parser.configure({ strict: true }).parse(text).topNode
  } catch { throw new SubscriptionError('脚本语法错误或格式不受支持') }
  if (root.getChild('ImportDeclaration') || root.getChild('ExportDeclaration'))
    throw new SubscriptionError('脚本不能使用模块导入或导出')
  const found = root.getChildren('ClassDeclaration').some(node => {
    const base = node.getChild('VariableName')
    const name = node.getChild('VariableDefinition')
    return base && name && text.slice(base.from, base.to) === 'ComicSource' && text.slice(name.from, name.to) === sourceClass[1]
  })
  if (!found) throw new SubscriptionError('未找到顶层 Venera 漫画源类')
  const version = scriptVersion(text)
  if (expectedVersion && version && expectedVersion !== version)
    throw new SubscriptionError('脚本和订阅标注的版本不一致，请稍后再检查')
  return text
}

export function scriptVersion(text: string) {
  return /(?:^|[;{\n])\s*(?:this\.)?version\s*=\s*['"`]([^'"`\r\n]{1,64})['"`]/m.exec(text)?.[1]?.trim() ?? ''
}
