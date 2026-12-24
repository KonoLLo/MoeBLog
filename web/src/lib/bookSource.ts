import { bookQueryAll } from './bookCssText'
import { shencouCover } from './shencouCover'
// 小说书源规则解析。规则支持 CSS 选择器（含 @css: 前缀）、「阅读」简写、JSON 路径、正则和整条 <js>，
import { pairChapters, loadChapter, readable, isReadableChapter, reverseChapterGroups, plainChapterBoundary, chapterBoundaryUrls, chapterUrls, type Chapter } from './chapterChoice'
import { jsonPath, xpath, combine, isXPathRule, readIndexes } from './legadoRules'
import { textSupplement, mainTextInterleave, mainTextAll, textOnlyLayout } from './legadoSelection'
import { decodeLegadoDataAddress, isLegadoDataAddress, isBookAddress, sourceMediaKind, runtimeType, runtimeMediaKind, publicImagePages, type BookMediaKind } from './legadoAddress'
export { isLegadoDataAddress, sourceMediaKind, type BookMediaKind } from './legadoAddress'
// 规则里的 JS 片段交给独立沙箱执行，主线程不直接运行书源代码。

import {
  evalBookSourceJs,
  type SandboxNetRequest,
  type SandboxNetResponse,
  type SandboxState,
  type SandboxBookState,
  type SandboxChapterState,
} from './bookSourceSandbox'
import { abortError, isAbortError, raceAbort, runShared, throwIfAborted, type SharedEntry } from './abort'
import { cached, cacheDelete, cacheGet, hashText, TTL } from './sessionCache'

export interface BookFetchOptions {
  signal?: AbortSignal
  /** 绕过会话缓存与代理边缘缓存重新向源站取一次 */
  fresh?: boolean
  /** Internal reader context; not a network destination. */
  bookUrl?: string
  chapter?: Pick<Chapter, 'name' | 'index'>
  /** Existing directory URLs only: stop before fetching the next chapter. */
  nextChapterUrls?: readonly string[]
}

export interface BookSource {
  /** 服务端书源 ID，用于申请带源身份的转发密钥（代理据此注入配置） */
  sourceId?: number
  isSpecial?: boolean
  bookSourceType?: number
  bookSourceUrl: string
  bookSourceName?: string
  name?: string
  /** 旧版书源把搜索地址放在顶层，不在 ruleSearch 里 */
  searchUrl?: string
  /** 分类列表：「分类名::地址」一行一个，或 JSON 数组，或 @js: 脚本 */
  exploreUrl?: string
  enabledExplore?: boolean
  /** 书源自带的请求头（JSON 字符串或 @js: 脚本）。我们没有 cookie 罐，只透传、不保存 */
  header?: string
  /** 规则公共函数，执行规则 JS 前注入同一作用域 */
  jsLib?: string
  ruleSearch?: {
    url?: string
    bookList?: string
    name?: string
    author?: string
    bookUrl?: string
    coverUrl?: string
    intro?: string
    kind?: string
    lastChapter?: string
    wordCount?: string
    checkKeyWord?: string
  }
  /** 不少书源没单独配搜索，直接复用发现页的地址和规则 */
  ruleExplore?: {
    url?: string
    bookList?: string
    name?: string
    author?: string
    bookUrl?: string
    coverUrl?: string
    nextPageUrl?: string
    intro?: string
    kind?: string
    lastChapter?: string
    wordCount?: string
  }
  ruleBookInfo?: {
    init?: string
    name?: string
    author?: string
    kind?: string
    intro?: string
    coverUrl?: string
    lastChapter?: string
    updateTime?: string
    wordCount?: string
    tocUrl?: string
  }
  ruleToc?: { catalogUrl?:string; catalogPost?:string; chapterList?: string; chapterName?: string; chapterUrl?: string; reverse?: boolean; nextTocUrl?: string; isVip?: string; isPay?: string; isVolume?: string }
  ruleContent?: { content?: string; subContent?: string; replaceRegex?: string; nextContentUrl?: string; title?: string }
}

export interface BookItem {
  name: string
  author: string
  url: string
  cover: string
  mediaKind?: BookMediaKind
  /** Newly supported static signed lists must not trigger automatic detail fetches. */
  staticListOnly?: true
}

export interface BookInfo {
  name: string
  author: string
  kind: string
  intro: string
  cover: string
  lastChapter: string
  updateTime: string
  wordCount: string
  tocUrl: string
  mediaKind?: BookMediaKind
}

export type { Chapter } from './chapterChoice'

/* ---------- 网络：走本站转发 ---------- */

const keyCache = new Map<string, { key: string; exp: number }>()
const keyPending = new Map<string, SharedEntry>()

async function fetchKey(
  url: string,
  referer: string,
  sourceId?: number,
  sourceKey?: string,
  signal?: AbortSignal,
): Promise<string> {
  const target = new URL(url)
  let validReferer = target.origin + '/'
  try { const r = new URL(referer); if (/^https?:$/.test(r.protocol) && !r.username && !r.password) validReferer = r.href } catch {}
  const cacheKey = JSON.stringify([sourceId ?? '',sourceKey ?? '',target.origin,validReferer])
  const cachedKey = keyCache.get(cacheKey)
  if (cachedKey && cachedKey.exp > Date.now()) return cachedKey.key

  return runShared(
    keyPending,
    cacheKey,
    async (sharedSignal) => {
      const body: Record<string, unknown> = { base: url, referer: validReferer }
      if (sourceId != null) body.sourceId = sourceId
      if (sourceKey) body.sourceKey = sourceKey
      const r = await fetch('/api/read/sign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: sharedSignal,
      })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || '申请转发密钥失败')
      if(keyCache.size>=128){const first=keyCache.keys().next().value;if(first!==undefined)keyCache.delete(first)}
      keyCache.set(cacheKey, { key: d.key, exp: Date.now() + (d.ttl - 60) * 1000 })
      return String(d.key)
    },
    signal,
  )
}

/** fetch 的 text() 永远按 UTF-8 解，不看响应头的 charset，源站是 GBK 就整页乱码 */
async function decodeBody(r: Response): Promise<string> {
  const buf = await r.arrayBuffer()
  const m = (r.headers.get('Content-Type') || '').match(/charset\s*=\s*["']?\s*([\w-]+)/i)
  try {
    return new TextDecoder(m ? m[1].toLowerCase() : 'utf-8').decode(buf)
  } catch {
    return new TextDecoder('utf-8').decode(buf)
  }
}

async function getText(
  url: string,
  referer: string,
  headers: Record<string, string> = {},
  sourceId?: number,
  sourceKey?: string,
  signal?: AbortSignal,
  fresh = false,
): Promise<string> {
  return request(url, referer, { method: 'GET', headers }, sourceId, sourceKey, signal, fresh)
}

interface ReqOptions {
  method: 'GET' | 'POST'
  body?: string
  headers: Record<string, string>
}

function parseHeaderJson(raw: string): Record<string, string> {
  let o: any
  try {
    o = JSON.parse(raw)
  } catch {
    try {
      o = JSON.parse(raw.replace(/'/g, '"'))
    } catch {
      return {}
    }
  }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return {}
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(o)) out[k.toLowerCase()] = String(v)
  return out
}

const headerCache = new WeakMap<BookSource, { raw: string; at: number; promise: Promise<Record<string, string>> }>()

/** 书源的 header 字段是 JSON 字符串，也可能是 @js: / <js> 脚本；按源缓存一小段时间 */
async function resolveHeaders(src: BookSource, signal?: AbortSignal): Promise<Record<string, string>> {
  throwIfAborted(signal)
  const raw = String(src.header ?? '').trim()
  if (!raw) return {}
  const hit = headerCache.get(src)
  if (hit && hit.raw === raw && Date.now() - hit.at < 15_000) {
    return raceAbort(hit.promise, signal)
  }
  let promise: Promise<Record<string, string>>
  if (raw.startsWith('@js:') || raw.startsWith('<js>')) {
    const code =
      raw.startsWith('@js:')
        ? raw.slice(4).trim()
        : raw.replace(/^<js>/, '').replace(/<\/js>$/, '').trim()
    promise = evalBookSourceJs(code, '', src.bookSourceUrl, {
      lib: src.jsLib || '',
      state: runtimeOf(src).state,
      signal,
    })
      .then((text) => parseHeaderJson(text))
      .catch((e) => {
        if (isAbortError(e)) {
          if (headerCache.get(src)?.promise === promise) headerCache.delete(src)
          throw e
        }
        return {}
      })
  } else {
    promise = Promise.resolve(parseHeaderJson(raw))
  }
  headerCache.set(src, { raw, at: Date.now(), promise })
  return raceAbort(promise, signal)
}

/**
 * 书源地址后面挂的请求选项：`地址,{"method":"POST","body":"…","headers":{…}}`。
 * 社区里不少源用单引号写，严格 JSON 解析失败时把单引号换成双引号再试一次。
 */
function splitUrlOptions(tpl: string): { url: string; opts: ReqOptions } {
  const blank: ReqOptions = { method: 'GET', headers: {} }
  if(tpl.startsWith('data:'))return {url:tpl,opts:blank}
  // URL query values and paths may contain commas. Only a trailing,
  // parseable object is an option suffix; typed data carriers stay intact.
  let i=-1,o:any=null,attempts=0
  for(const match of tpl.matchAll(/,\s*\{/g)){
    if(++attempts>16)break
    const candidate=match.index!
    const rest=tpl.slice(candidate+1).trim()
    if(rest.length>16384)continue
    try{o=JSON.parse(rest)}catch{
      try{o=JSON.parse(rest.replace(/'/g,'"'))}catch{continue}
    }
    if(o&&typeof o==='object'&&!Array.isArray(o)){i=candidate;break}
  }
  if(i<0)return {url:tpl,opts:blank}
  const method=String(o.method??'GET').toUpperCase()
  if(method!=='GET'&&method!=='POST')throw Error('书源请求方法暂不支持，仅允许 GET 和 POST')

  const headerSource = typeof o?.headers === 'string' ? parseHeaderJson(o.headers) : o?.headers ?? {}
  const headers: Record<string, string> = {}
  for (const [k, v] of Object.entries(headerSource)) headers[k.toLowerCase()] = String(v)
  return {
    url: tpl.slice(0, i),
    opts: {
      method,
      body: o?.body != null ? String(o.body) : undefined,
      headers,
    },
  }
}

const getPending = new Map<string, SharedEntry>()

async function requestRaw(
  rawUrl: string,
  referer: string,
  opts: ReqOptions,
  sourceId?: number,
  sourceKey?: string,
  signal?: AbortSignal,
  fresh = false,
): Promise<{ status: number; text: string; polluted: boolean; failureOrigin?: string; responseHeaders?: Record<string,string> }> {
  throwIfAborted(signal)
  if(rawUrl.startsWith('data:')){
    const text=decodeLegadoDataAddress(rawUrl)
    if(text===null||opts.method!=='GET'||opts.body!==undefined)throw Error('不支持或超限的书源内部数据地址')
    return {status:200,text,polluted:false}
  }
  /** JS 规则拼出来的地址经常是相对的（阅友小说的书本地址就是 /b/xxx），在这里统一补齐，省得每个调用点各补一遍 */
  const url = abs(rawUrl, referer || '')
  if (!/^https?:\/\//i.test(url)) throw new Error('书源没解析出可用地址，这条规则暂不支持')

  const headers: Record<string, string> = {}
  for (const [k, v] of Object.entries(opts.headers)) headers['x-proxy-' + k.toLowerCase()] = v
  if (opts.body != null && !headers['x-proxy-content-type']) {
    headers['x-proxy-content-type'] = 'application/x-www-form-urlencoded'
  }
  if (fresh) headers['x-moe-nocache'] = '1'

  const dedupeKey =
    opts.method === 'GET' && opts.body == null
      ? `${sourceId ?? ''}|${sourceKey ?? ''}|${url}|${JSON.stringify(Object.keys(headers).sort().map((k) => [k, headers[k]]))}`
      : ''

  const run = async (runSignal?: AbortSignal) => {
    const key = await fetchKey(url, referer, sourceId, sourceKey, runSignal)
    const init: RequestInit = { method: opts.method }
    if (runSignal) init.signal = runSignal
    if (opts.body != null) init.body = opts.body
    if (Object.keys(headers).length) init.headers = headers
    const r = await fetch(`/proxy/fetch?k=${encodeURIComponent(key)}&u=${encodeURIComponent(url)}`, init)
    const text = await decodeBody(r)
    return { status: r.status, text, polluted: r.headers.get('x-moe-polluted') === '1',failureOrigin:r.headers.get('x-moe-response-origin')??undefined,responseHeaders:{'content-type':r.headers.get('content-type')??'','retry-after':r.headers.get('retry-after')??''} }
  }

  if (dedupeKey) {
    return runShared(getPending, dedupeKey, (sharedSignal) => run(sharedSignal), signal)
  }
  return run(signal)
}

/** 源站请求一律走本站转发；书源自己的头用 x-proxy-* 前缀带过去，由代理白名单校验 */
async function request(
  rawUrl: string,
  referer: string,
  opts: ReqOptions,
  sourceId?: number,
  sourceKey?: string,
  signal?: AbortSignal,
  fresh = false,
): Promise<string> {
  const res = await requestRaw(rawUrl, referer, opts, sourceId, sourceKey, signal, fresh)
  if (res.status === 403 && /^https:\/\/ixdzs8\.com\//i.test(rawUrl))
    throw Error('爱下电子书返回 403，暂时无法从本站加载。可前往原站或切换书源。')
  if (res.status < 200 || res.status >= 300) throw errorFromBody(res.status, res.text, res.failureOrigin)
  return res.text
}

function errorFromBody(status: number, text: string, origin?: string): Error {
  if(status>=500&&status<600){
    const reason=origin==='upstream'?'源站服务异常':origin==='gateway'?'本站转发异常':'服务异常（来源未确认）'
    return new Error(reason+' · HTTP '+status)
  }
  if(status===401)return new Error('该书源需要登录；本站仅支持无需登录的书源')
  if(status===403&&/just a moment|cf-chl-|challenge-platform/i.test(text))return new Error('源站要求浏览器验证，请换源或前往原站')
  const trimmed = text.trim()
  if (trimmed.startsWith('{')) {
    try {
      const j = JSON.parse(trimmed) as { code?: unknown; message?: unknown; error?: unknown }
      const code = typeof j?.code === 'string' ? j.code : ''
      const msg =
        typeof j?.message === 'string' ? j.message : typeof j?.error === 'string' ? j.error : ''
      if (code.startsWith('MOE_SOURCE_') && msg.trim()) return new Error(msg.trim())
    } catch {
      // 非 JSON 错误响应按原状态码处理
    }
  }
  return new Error('源站返回 ' + status)
}

/* ---------- 沙箱上下文与网络桥 ---------- */

interface SourceRuntime {
  state: SandboxState
  books: Map<string,SandboxBookState>
}

const runtimes = new WeakMap<BookSource, SourceRuntime>()

function runtimeOf(src: BookSource): SourceRuntime {
  let rt = runtimes.get(src)
  if (!rt) {
    rt = { state: { variable: '' }, books:new Map() }
    runtimes.set(src, rt)
  }
  return rt
}

interface RuleCtx {
  vars?: Map<string,string>
  src: BookSource
  rt: SourceRuntime
  signal?: AbortSignal
  fresh?: boolean
  book: SandboxBookState
  chapter?: SandboxChapterState
  typedRow?: boolean
}

function ctxOf(src: BookSource, opts?: BookFetchOptions): RuleCtx {
  const rt=runtimeOf(src)
  const key=opts?.bookUrl
  let book=key?rt.books.get(key):undefined
  if(!book){
    book={type:runtimeType(sourceMediaKind(src)),values:{}}
    if(key){
      if(rt.books.size>=32){const first=rt.books.keys().next().value;if(first!==undefined)rt.books.delete(first)}
      rt.books.set(key,book)
    }
  }
  return {src,rt,book,signal:opts?.signal,fresh:opts?.fresh}
}

async function bridgeNet(
  ctx: RuleCtx,
  req: SandboxNetRequest,
  signal?: AbortSignal,
): Promise<SandboxNetResponse> {
  const runSignal = signal ?? ctx.signal
  throwIfAborted(runSignal)
  const url = abs(req.url, req.url && /^https?:\/\//i.test(req.url) ? '' : ctx.src.bookSourceUrl)
  if(url.startsWith('data:')){
    const body=decodeLegadoDataAddress(url)
    if(body===null||req.method!=='GET')throw Error('不支持的内部数据请求')
    return {status:200,body}
  }
  if (!/^https?:\/\//i.test(url)) throw Error('书源请求地址不受支持')
  try {
    const baseHeaders = await resolveHeaders(ctx.src, runSignal)
    const headers: Record<string, string> = { ...baseHeaders }
    for (const [k, v] of Object.entries(req.headers || {})) headers[k.toLowerCase()] = String(v)
    const res = await requestRaw(
      url,
      ctx.src.bookSourceUrl,
      {
        method: req.method,
        body: req.method === 'POST' ? req.body : undefined,
        headers,
      },
      ctx.src.sourceId,
      ctx.src.bookSourceUrl,
      runSignal,
      !!ctx.fresh,
    )
    return { status: res.status, body: res.text, headers:res.responseHeaders }
  } catch (e) {
    if (isAbortError(e) || runSignal?.aborted) throw abortError()
    return { status: 0, body: '' }
  }
}

/* ---------- 阅读器票据（第三方站点新版反爬/加密接口） ---------- */

const READER_CLIENT = 'web-reader-1'
const readerTickets = new Map<string, { token: string; exp: number }>()
const readerTicketPending = new Map<string, Promise<string>>()

function fnv1a(text: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i) & 0xff
    hash = Math.imul(hash, 0x1000193) >>> 0
  }
  return hash >>> 0
}

function readerProof(client: string, ts: number, nonce: string): string {
  const r = fnv1a(`nb-rtk-v1:${client}:${ts}:${nonce}`)
  const l = fnv1a(`nb-rtk-v1#:${nonce}:${ts}:${client}:${r.toString(16)}`)
  return r.toString(16).padStart(8, '0') + l.toString(16).padStart(8, '0')
}

function randomNonceHex(): string {
  const bytes = new Uint8Array(8)
  try {
    crypto.getRandomValues(bytes)
  } catch {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256)
  }
  let out = ''
  for (const b of bytes) out += b.toString(16).padStart(2, '0')
  return out
}

function decodeReaderContent(encoded: string, nonce: string, token: string): string {
  const key = new TextEncoder().encode(`nb-rs-v1:${nonce}:${token}`)
  const bin = atob(String(encoded || '').replace(/\s+/g, ''))
  const data = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i += 1) data[i] = bin.charCodeAt(i)
  const s = new Uint8Array(256)
  for (let i = 0; i < 256; i += 1) s[i] = i
  let j = 0
  for (let i = 0; i < 256; i += 1) {
    j = (j + s[i] + (key.length ? key[i % key.length] : 0)) & 255
    const t = s[i]
    s[i] = s[j]
    s[j] = t
  }
  let a = 0
  j = 0
  // 前端解密在 KSA 后先丢掉 256 字节密钥流再开始异或，这里保持同一算法
  for (let i = 0; i < 256; i += 1) {
    a = (a + 1) & 255
    j = (j + s[a]) & 255
    const t = s[a]
    s[a] = s[j]
    s[j] = t
  }
  const out = new Uint8Array(data.length)
  for (let i = 0; i < data.length; i += 1) {
    a = (a + 1) & 255
    j = (j + s[a]) & 255
    const t = s[a]
    s[a] = s[j]
    s[j] = t
    out[i] = data[i] ^ s[(s[a] + s[j]) & 255]
  }
  return new TextDecoder('utf-8').decode(out)
}

function readerApiPrefix(chapterUrl: string): string {
  const m = chapterUrl.match(/^(https?:\/\/[^/]+\/api\/v\d+)\//)
  if (m) return m[1]
  return new URL(chapterUrl).origin + '/api/v1'
}

function cachedReaderTicket(chapterUrl: string): string {
  try {
    const hit = readerTickets.get(readerApiPrefix(chapterUrl))
    if (hit && hit.exp - 60_000 > Date.now()) return hit.token
  } catch {
    // 地址异常时按无票据处理
  }
  return ''
}

async function ensureReaderTicket(
  chapterUrl: string,
  src: BookSource,
  headers: Record<string, string>,
  signal?: AbortSignal,
): Promise<string> {
  const prefix = readerApiPrefix(chapterUrl)
  const hit = readerTickets.get(prefix)
  if (hit && hit.exp - 60_000 > Date.now()) return hit.token
  let pending = readerTicketPending.get(prefix)
  if (pending) return raceAbort(pending, signal)
  const task = (async () => {
    throwIfAborted(signal)
    const ts = Math.floor(Date.now() / 1000)
    const nonce = randomNonceHex()
    const sig = readerProof(READER_CLIENT, ts, nonce)
    const ticketHeaders: Record<string, string> = {
      ...headers,
      'content-type': 'application/json; charset=utf-8',
      'x-reader-client': READER_CLIENT,
      accept: 'application/json',
    }
    const res = await requestRaw(
      prefix + '/reader/ticket',
      src.bookSourceUrl,
      { method: 'POST', body: JSON.stringify({ ts, nonce, sig }), headers: ticketHeaders },
      src.sourceId,
      src.bookSourceUrl,
      signal,
    )
    if (res.status < 200 || res.status >= 300) return ''
    let data: any
    try {
      data = JSON.parse(res.text)
    } catch {
      return ''
    }
    const token = String(data?.data?.token ?? data?.token ?? '')
    if (!token) return ''
    const expiresIn = Number(data?.data?.expires_in ?? data?.expires_in ?? 1200)
    const ttl = Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 1200
    readerTickets.set(prefix, { token, exp: Date.now() + ttl * 1000 })
    return token
  })().finally(() => {
    if (readerTicketPending.get(prefix) === task) readerTicketPending.delete(prefix)
  })
  readerTicketPending.set(prefix, task)
  return raceAbort(task, signal)
}

const looksLikeJson = (t: string) => /^[\s]*[[{]/.test(t)

/** 拉章节正文：遇到新版 reader ticket 校验时按公开网页端同样的流程取票据并解密返回内容 */
async function fetchChapterText(
  url: string,
  src: BookSource,
  headers: Record<string, string>,
  signal?: AbortSignal,
  fresh = false,
): Promise<{ text: string; polluted: boolean }> {
  throwIfAborted(signal)
  let readerToken = cachedReaderTicket(url)
  const withReader = (token: string): Record<string, string> => ({
    ...headers,
    'x-reader-token': token,
    'x-reader-shield': '1',
  })
  let res = await requestRaw(
    url,
    src.bookSourceUrl,
    { method: 'GET', headers: readerToken ? withReader(readerToken) : headers },
    src.sourceId,
    src.bookSourceUrl,
    signal,
    fresh,
  )
  if (/^https:\/\/ixdzs8\.com\/read\//i.test(url) &&
      (res.status === 403 || /<title[^>]*>\s*Loading\.\.\./i.test(res.text))) {
    throw Error('爱下电子书限制了本章的站外阅读。请打开原站阅读，或查找其他书源。')
  }
  if (res.status === 403 && looksLikeJson(res.text)) {
    let ticketRequired = false
    try {
      const j = JSON.parse(res.text)
      ticketRequired = j?.code === 'READER_TICKET_REQUIRED'
    } catch {
      ticketRequired = false
    }
    if (ticketRequired) {
      try {
        // 缓存的票据可能刚失效；先清掉再取一张新的
        readerTickets.delete(readerApiPrefix(url))
        const token = await ensureReaderTicket(url, src, headers, signal)
        if (token) {
          readerToken = token
          res = await requestRaw(
            url,
            src.bookSourceUrl,
            { method: 'GET', headers: withReader(token) },
            src.sourceId,
            src.bookSourceUrl,
            signal,
            fresh,
          )
        }
      } catch (e) {
        if (isAbortError(e) || signal?.aborted) throw abortError()
        // 取票失败时继续按原始响应处理
      }
    }
  }
  if (
    !readerToken &&
    res.status >= 200 &&
    res.status < 300 &&
    looksLikeJson(res.text) &&
    /"content_encoded"\s*:/.test(res.text) &&
    /"can_read"\s*:\s*true/.test(res.text)
  ) {
    try {
      const token = await ensureReaderTicket(url, src, headers, signal)
      if (token) {
        readerToken = token
        res = await requestRaw(
          url,
          src.bookSourceUrl,
          { method: 'GET', headers: withReader(token) },
          src.sourceId,
          src.bookSourceUrl,
          signal,
          fresh,
        )
      }
    } catch (e) {
      if (isAbortError(e) || signal?.aborted) throw abortError()
      // 取票失败时保留原始响应
    }
  }
  if (res.status >= 200 && res.status < 300 && looksLikeJson(res.text)) {
    try {
      const j = JSON.parse(res.text)
      const d = j?.data
      if (
        d &&
        typeof d === 'object' &&
        !d.content &&
        d.content_encoded &&
        d.content_nonce &&
        d.can_read !== false &&
        readerToken
      ) {
        try {
          const decoded = decodeReaderContent(
            String(d.content_encoded),
            String(d.content_nonce),
            readerToken,
          )
          if (decoded) {
            d.content = decoded
            const polluted = res.polluted || pollutedBookRaw(res.text) || pollutedBookText(decoded)
            return { text: JSON.stringify(j), polluted }
          }
        } catch {
          // 解密失败时保留原始响应
        }
      }
    } catch {
      // 非 JSON 或结构变化
    }
  }
  if (res.status < 200 || res.status >= 300) throw errorFromBody(res.status, res.text, res.failureOrigin)
  let polluted = res.polluted || pollutedBookRaw(res.text)
  if (polluted && !fresh) {
    for (let attempt = 0; attempt < 2 && polluted; attempt++) {
      try {
        await new Promise((resolve) => setTimeout(resolve, 900))
        throwIfAborted(signal)
        const retry = await requestRaw(
          url,
          src.bookSourceUrl,
          { method: 'GET', headers: readerToken ? withReader(readerToken) : headers },
          src.sourceId,
          src.bookSourceUrl,
          signal,
          true,
        )
        if (
          retry.status >= 200 &&
          retry.status < 300 &&
          !retry.polluted &&
          !pollutedBookRaw(retry.text)
        ) {
          res = retry
          polluted = false
        }
      } catch (e) {
        if (isAbortError(e) || signal?.aborted) throw abortError()
        // 重试失败时保留上一次响应
      }
    }
  }
  return { text: res.text, polluted }
}

/* ---------- 规则解析 ---------- */

function safeCover(raw: string): string {
  try { const u=new URL(raw); return /^https?:$/.test(u.protocol)&&!u.username&&!u.password?u.href:'' } catch { return '' }
}
function abs(u: string, base: string): string {
  if (!u) return ''
  if(u.startsWith('data:'))return isLegadoDataAddress(u)?u:''
  try {
    return new URL(u, base).toString()
  } catch {
    return u
  }
}

/** JSON 路径：$.data.list[0].name */
/* ---------- 「阅读」的简写选择器 ----------
   形如 class.名.序号@tag.名.序号@属性，路径用 @ 串起来，最后一段是属性。
   例：class.newbox.0@tag.ul.0@tag.li   tag.a.0@href
   && 表示依次尝试，取第一个有值的。 */

const READ_ATTRS = new Set(['text', 'html', 'ownText', 'textNodes', 'href', 'src', 'title', 'alt', 'id', 'class', 'value'])

const isReadRule = (r: string) => /^(?:(?:class|tag|id|text)\.|children(?:[.@!\[]|$))/.test(r)

/** 整条 <js> 规则走 runJsRule；这里只认 @js:（拼地址用的，语义不同）和没闭合的 <js> */
const isJsRule = (r: string) => r.startsWith('<js>') || r.startsWith('@js:')

/**
 * 规则尾部常挂一段 <js>…</js>（繁简转换、去广告之类）。
 * 整条规则都是 <js> 的情况由 runJsRule 处理；这里剥掉的是尾巴上的，
 * 剩下的选择器通常还能用，顶多拿到原始文本——比整条规则作废强。
 */
function stripJs(rule: string): string {
  return rule.replace(/<js>[\s\S]*?<\/js>/g, '').trim()
}

// 仅在选择器顶层按 @ 分层，保留属性值、伪类参数和转义字符。
function cssSteps(rule: string) {
  const parts: string[] = []
  let depth = 0, start = 0, quote = ''
  for (let i = 0; i < rule.length; i++) {
    const c = rule[i]
    if (c === '\\') { i++; continue }
    if (quote) {
      if (c === quote) quote = ''
    } else if (c === '"' || c === "'") quote = c
    else if (c === '[' || c === '(') depth++
    else if (c === ']' || c === ')') depth--
    else if (!depth && c === '@') {
      parts.push(rule.slice(start, i).trim())
      start = i + 1
    }
  }
  parts.push(rule.slice(start).trim())
  return parts
}

function cssNodes(root: any, steps: string[]) {
  let nodes = [root]
  for (const step of steps) {
    if (!step) continue
    nodes = nodes.flatMap(node => {
      if (isReadRule(step)) return selectAll(node, step)
      if (/:eq\(|\.-?\d+$/.test(step)) {
        const one = queryAt(node, step)
        return one ? [one] : []
      }
      return bookQueryAll(node,step)
    })
    if (!nodes.length) break
  }
  return nodes
}

/** 「阅读」的 CSS 简写会在选择器末尾带序号：div.author.0 是第 0 个匹配 */
function queryAt(root: any, sel: string): any {
  const eq = sel.match(/^(.*?):eq\(\s*(-?\d+)\s*\)\s*$/)
  if (eq && eq[1]) {
    try {
      const list = bookQueryAll(root,eq[1])
      const n = Number(eq[2])
      return list[n < 0 ? list.length + n : n] ?? null
    } catch {
      return null
    }
  }
  if (sel.includes(':eq(')) {
    const replaced = sel.replace(/:eq\(\s*(\d+)\s*\)/g, (_m, n) => `:nth-child(${Number(n) + 1})`)
    try {
      return /:contains\(/i.test(replaced)?bookQueryAll(root,replaced)[0]??null:root.querySelector(replaced)
    } catch {
      return null
    }
  }
  const m = sel.match(/^(.*)\.(-?\d+)$/)
  if (!m || !m[1]) {
    try {
      return /:contains\(/i.test(sel)?bookQueryAll(root,sel)[0]??null:root.querySelector(sel)
    } catch {
      return null
    }
  }
  try {
    const list = bookQueryAll(root,m[1])
    const i = Number(m[2])
    return list[i < 0 ? list.length + i : i] ?? null
  } catch {
    return null
  }
}

/** `<js>` 规则里的 result：整页取文档的 HTML，节点取自身 outerHTML，JSON 对象取序列化文本 */
function jsInput(root: any): string {
  if (typeof root === 'string') return root
  if (root?.documentElement) return root.documentElement.outerHTML
  if (root?.outerHTML !== undefined) return root.outerHTML
  if (root?.innerHTML !== undefined) return root.innerHTML
  if (root && typeof root === 'object') {
    try {
      return JSON.stringify(root)
    } catch {
      return ''
    }
  }
  return String(root ?? '')
}

/**
 * 跑书源里的一段 JS，返回它算出的文本。result 是上游取到的值，baseUrl 是当前页面/书源地址。
 * 代码只发往独立的沙箱 Worker，不接触 window、Cookie、DOM 或后台接口；主线程只收字符串结果。
 * 三种写法依次尝试：单个表达式（`return (code)`）、带顶层 return 的语句块、
 * 以及「最后一个表达式的值就是结果」（阅读的规则常常不写 return，用 eval 取完成值）。
 */
function readAttrs(el: any): Record<string, string> {
  const out: Record<string, string> = {}
  const attrs = el?.attributes
  if (!attrs) return out
  for (let i = 0; i < attrs.length; i++) {
    const a = attrs[i]
    if (a?.name) out[a.name] = String(a.value ?? '')
  }
  return out
}

/** 目录 JS 规则拿到的 result 是元素列表，序列化后交给沙箱里的轻量元素包装。 */
function serializeElements(elements: any[]): unknown[] {
  let budget = 6000
  const walk = (node: any): any => {
    if (!node || budget <= 0) return null
    if (typeof node === 'string') {
      budget -= 1
      return node
    }
    if (node.nodeType === 3) {
      budget -= 1
      return String(node.textContent ?? '')
    }
    if (!node.tagName || node.nodeType !== 1) return null
    budget -= 1
    const children: unknown[] = []
    for (const child of node.childNodes || []) {
      const item = walk(child)
      if (item !== null) children.push(item)
    }
    return { tag: String(node.tagName).toLowerCase(), attrs: readAttrs(node), children }
  }
  return elements.map(walk).filter((node) => node !== null)
}

async function runJsExpr(ctx: RuleCtx, code: string, result: string, baseUrl: string, jsonValue?:unknown): Promise<string> {
  if (!code) return ''
  throwIfAborted(ctx.signal)
  return evalBookSourceJs(code, result, baseUrl, {
    lib: ctx.src.jsLib || '',
    state: ctx.rt.state,
    net: (req, signal) => bridgeNet(ctx, req, signal),
    signal: ctx.signal,
    sourceKey: ctx.src.bookSourceUrl,
    sourceName:ctx.src.bookSourceName??ctx.src.name??'',
    sourceHeader: String(ctx.src.header ?? ''),
    book:ctx.book,chapter:ctx.chapter,
    ...(jsonValue!==undefined?{jsonValue}:{}),
  })
}

async function runJsElements(ctx: RuleCtx, code: string, elements: any[], baseUrl: string): Promise<string> {
  if (!code) return ''
  throwIfAborted(ctx.signal)
  return evalBookSourceJs(code, '', baseUrl, {
    lib: ctx.src.jsLib || '',
    state: ctx.rt.state,
    net: (req, signal) => bridgeNet(ctx, req, signal),
    signal: ctx.signal,
    sourceKey: ctx.src.bookSourceUrl,
    sourceName:ctx.src.bookSourceName??ctx.src.name??'',
    sourceHeader: String(ctx.src.header ?? ''),
    elements: serializeElements(elements),
    book:ctx.book,chapter:ctx.chapter,
  })
}

async function runJsRule(ctx: RuleCtx, root: any, code: string, baseUrl = ''): Promise<string> {
  const input=jsInput(root)
  const value=ctx.typedRow&&isPlainObjectRoot(root)&&input.length<=65536?JSON.parse(input):undefined
  return runJsExpr(ctx, code, input, baseUrl,value)
}

// 脚本只在沙箱运行。后续规则来自书源定义，绝不把返回的页面当作规则执行。
function scriptRoot(value: string): any {
  const text = value.trim()
  if (!text) return null
  if (looksLikeJson(text)) {
    try { return JSON.parse(text) } catch { return null }
  }
  if (text.startsWith('<')) return new DOMParser().parseFromString(text, 'text/html')
  return text
}

function leadingScript(rule: string) {
  if (!rule.startsWith('<js>')) return
  const end = rule.indexOf('</js>', 4)
  if (end < 0) return
  return { code: rule.slice(4, end).trim(), tail: rule.slice(end + 5).trim() }
}

function applyRegex(text: string, re: string, rep: string): string {
  if (!text || !re) return text
  try {
    return text.replace(new RegExp(re, 'g'), rep)
  } catch {
    return text
  }
}


function selectAll(el: any, seg: string): any[] {
  const match = /^(children|(?:class|tag|id|text)\.[^.![]+)(?:([.!])(-?\d+(?::-?\d+)*)|\[\s*(!?)([^\]]*)\])?$/.exec(seg)
  if (!match) return []
  const [kind, name] = match[1].split('.')
  let list: any[]
  if (kind === 'class') list = [...el.getElementsByClassName(name)]
  else if (kind === 'tag') list = [...el.getElementsByTagName(name)]
  else if (kind === 'id') list = [...el.querySelectorAll(`[id="${name}"]`)]
  else if (kind === 'children') list = [...el.children]
  else if (kind === 'text') {
    // 阅读的 text.关键词 只匹配元素自身的文字，避免误选包裹链接的整块目录。
    const keyword = name.replace(/\s+/g, ' ').toLowerCase()
    list = []
    const matches = (node: any) => {
      if (/^(SCRIPT|STYLE)$/.test(node.tagName)) return
      const own = nodeValue(node, 'ownText', '')
      if (own && own.replace(/\s+/g, ' ').toLowerCase().includes(keyword)) list.push(node)
    }
    if (el.nodeType === 1) matches(el)
    for (const node of el.querySelectorAll('*')) matches(node)
  }
  else return []
  if (match[3]) return readIndexes(list, match[3].replace(/:/g, ','), match[2] === '!')
  return match[5] == null ? list : readIndexes(list, match[5], match[4] === '!')
}

function splitRead(rule: string): { path: string[]; attr: string } {
  const segs = rule.split('@').map((s) => s.trim()).filter(Boolean)
  const last = segs[segs.length - 1] ?? ''
  const isAttr = READ_ATTRS.has(last) || last.startsWith('data-')
  return isAttr ? { path: segs.slice(0, -1), attr: last } : { path: segs, attr: 'text' }
}

function plainValue(el: any, attr: string, baseUrl: string) {
  let value: unknown = ''
  if (attr === 'text') value = el.text ?? el.textContent ?? el.title ?? el.name ?? ''
  else if (attr === 'html') value = el.html ?? el.innerHTML ?? ''
  else if (attr === 'ownText' || attr === 'textNodes') value = el.ownText ?? el.text ?? ''
  else if (Object.prototype.hasOwnProperty.call(el, attr)) value = el[attr]
  const text = String(value ?? '').trim()
  return attr === 'href' || attr === 'src' ? abs(text, baseUrl) : text
}

function nodeValue(el: any, attr: string, baseUrl: string) {
  if (!el) return ''
  if (typeof el !== 'object' && typeof el !== 'function') {
    return attr === 'text' ? String(el).trim() : ''
  }
  const isDom = typeof el.getAttribute === 'function' || typeof el.querySelectorAll === 'function' || el.nodeType != null
  if (!isDom) return plainValue(el, attr, baseUrl)
  if (attr === 'text') return (el.textContent || '').trim()
  if (attr === 'html') return (el.innerHTML || '').trim()
  if (attr === 'ownText' || attr === 'textNodes') {
    const direct=[...(el.childNodes || [])].filter((n:any)=>n.nodeType===3).map((n:any)=>String(n.textContent??''))
    return attr==='textNodes'
      ? direct.map(s=>s.trim()).filter(Boolean).join('\n')
      : direct.join('').replace(/\s+/g,' ').trim()
  }
  const value = (typeof el.getAttribute === 'function' ? el.getAttribute(attr) || '' : '').trim()
  return attr === 'href' || attr === 'src' ? abs(value, baseUrl) : value
}

function pickRead(root: any, rule: string, baseUrl: string, multiple: boolean): string {
  const { path, attr } = splitRead(rule)
  let nodes = [root]
  for (const seg of path) {
    nodes = nodes.flatMap(node => selectAll(node, seg))
    if (!nodes.length) return ''
  }
  if (!multiple) nodes.length = Math.min(1, nodes.length)
  return nodes.map(node => nodeValue(node, attr, baseUrl)).filter(Boolean).join('\n')
}

/** 列表规则：逐级收集所有匹配，最后一段在每个父节点下都取全 */
function pickListRead(root: any, rule: string): any[] {
  for (const one of rule.split('&&')) {
    const { path } = splitRead(one.trim())
    if (!path.length) continue

    let parents: any[] = [root]
    for (const seg of path.slice(0, -1)) {
      const next: any[] = []
      for (const p of parents) next.push(...selectAll(p, seg))
      parents = next
      if (!parents.length) break
    }
    if (!parents.length) continue

    const last = path[path.length - 1]
    const list: any[] = []
    for (const p of parents) list.push(...selectAll(p, last))

    if (list.length) return list
  }
  return []
}

async function interpolate(ctx: RuleCtx, root: any, text: string, baseUrl: string): Promise<string> {
  const re = /\{\{([^}]+)\}\}/g
  let out = ''
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    out += text.slice(last, m.index)
    out += String((await pick(ctx, root, m[1].trim(), baseUrl)) ?? '')
    last = m.index + m[0].length
  }
  return out + text.slice(last)
}

/** 按顶层的 ## 拆正则净化，{{}} 占位符里的 ## 属于内部规则 */
function splitRuleRegex(rule: string): string[] {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < rule.length; i++) {
    const c = rule[i]
    if (c === '{' && rule[i + 1] === '{') { depth++; i++; continue }
    if (c === '}' && rule[i + 1] === '}' && depth > 0) { depth--; i++; continue }
    if (!depth && c === '#' && rule[i + 1] === '#') {
      parts.push(rule.slice(start, i))
      start = i + 2
      i++
    }
  }
  parts.push(rule.slice(start))
  return parts
}

function isPlainObjectRoot(root: any): boolean {
  return !!root && typeof root === 'object' && !Array.isArray(root)
    && root.nodeType == null && typeof root.querySelectorAll !== 'function' && typeof root.getAttribute !== 'function'
}

/** 规则形如「选择器@属性」，属性可以是 text / html / href / src 等；末尾可以挂 ##正则##替换 或 <js> */
async function pick(ctx: RuleCtx, root: any, rule: string | undefined, baseUrl: string, multiple = false): Promise<string> {
  if (!rule) return ''
  let raw = String(rule).trim()
  if (raw.startsWith('@@')) raw = raw.slice(2).trim()

  if (raw.startsWith('@put:')) {
    const m=raw.match(/^@put:(\{[^{}]*\})(.*)$/s)
    if(m) {
      const values=JSON.parse(m[1])
      ctx.vars ??= new Map()
      for (const [key,val] of Object.entries(values)) {
        if(typeof val==='string' && !val.startsWith('@put:')) ctx.vars.set(key,await pick(ctx,root,val,baseUrl))
      }
      return pick(ctx,root,m[2],baseUrl, multiple)
    }
  }
  if (/^@get:\{[^{}]+\}$/.test(raw)) return ctx.vars?.get(raw.slice(6,-1)) ?? ''
  if (!/##|@js:|<js>/.test(raw)) {
    const pair=combine(raw)
    if (pair) {
      const first=await pick(ctx,root,pair.left,baseUrl, multiple)
      if(first && pair.op==='||') return first
      const second=await pick(ctx,root,pair.right,baseUrl, multiple)
      return [first,second].filter(Boolean).join('\n')
    }
  }

  // 脚本后的 ## 只清理脚本输出，不把脚本内的正则当作选择器。
  const cleanup = raw.match(/^(.*<\/js>)\s*##([\s\S]*)$/s)
  if (cleanup) {
    const [pattern, ...replacement] = cleanup[2].split('##')
    return applyRegex(await pick(ctx, root, cleanup[1], baseUrl, multiple), pattern, replacement.join('##'))
  }

  const script = leadingScript(raw)
  if (script) {
    const value = await runJsRule(ctx, root, script.code, baseUrl)
    if (!script.tail) return value
    const data = scriptRoot(value)
    return data == null ? '' : pick(ctx, data, script.tail, baseUrl, multiple)
  }

  /**
   * 「选择器@属性@js:表达式」是「阅读」的两段式：先按前半截取值，再交给 JS 改写。
   * 书本地址常藏在这一步——阅友小说埋在 onclick 里，爱丽丝书屋用 id 拼出来。
   */
  const jsAt = raw.indexOf('@js:')
  if (jsAt >= 0) {
    const head = raw.slice(0, jsAt).trim()
    const expr = raw.slice(jsAt + 4).trim()
    // Reuse the existing bounded typed-row path for a standalone expression.
    // The script receives the same JSON data, not new host capabilities.
    if(!head)return runJsRule(ctx,root,expr,baseUrl)
    const got = await pick(ctx, root, head, baseUrl, multiple)
    // An explicit empty script result is meaningful (e.g. a filtered row).
    // Do not silently restore the raw selector value.
    return runJsExpr(ctx, expr, got, baseUrl)
  }

  // 选择器后挂 <js>…</js>：先取选择器的值，再作为 result 交给 JS 改写（得奇封面地址就是这样算的）
  const tailJs = raw.match(/^([\s\S]*?)<js>([\s\S]*?)<\/js>\s*$/)
  if (tailJs) {
    const head = tailJs[1].trim()
    const code = tailJs[2].trim()
    const got = head ? await pick(ctx, root, head, baseUrl, multiple) : jsInput(root)
    return runJsExpr(ctx, code, got, baseUrl)
  }

  const r = stripJs(raw)
  if (!r) return ''

  if (isJsRule(r)) return ''

  const [head, re = '', ...rest] = splitRuleRegex(r)
  const rep = rest.join('##')
  // 新版书源的规则带 @css: 前缀（`@css:#hotcontent .item`），剥掉就是普通选择器
  const clean = head.trim().replace(/^@json:/i,'').replace(/^@css:\s*/i, '')

  // 带 {{}} 的规则不是选择器，是拼字符串：每个占位符换成它自己那条规则算出来的值
  // （酷我小说的书籍/章节地址就是这么拼的：/novels/api/book/{{$.book_id}}/chapters/{{$.chapter_id}}）
  if (clean.includes('{{')) {
    const joined = await interpolate(ctx, root, clean, baseUrl)
    return applyRegex(joined, re, rep)
  }

  if (isXPathRule(clean)) {
    const values=xpath(root,clean).map(x=>{
      if(typeof x==='string') return x
      const value=x.textContent?.trim() ?? ''
      return value && /^(?:href|src)$/i.test(x.nodeName) ? abs(value,baseUrl) : value
    })
    return applyRegex(values.join('\n'),re,rep)
  }
  if (isReadRule(clean)) {
    if (!root?.querySelectorAll) return ''
    return applyRegex(pickRead(root, clean, baseUrl, multiple), re, rep)
  }

  if (clean.startsWith('$.') || clean.startsWith('$[')) {
    const v = jsonPath(root, clean)
    const s = multiple && Array.isArray(v) ? v.join('\n') : String(v ?? '')
    return applyRegex(s, re, rep)
  }

  // 目录 JS 规则返回的对象列表：bookName/text/href 这类字段直接按属性取
  if (isPlainObjectRoot(root) && /^[A-Za-z_$][\w$-]*$/.test(clean) && Object.prototype.hasOwnProperty.call(root, clean)) {
    return applyRegex(nodeValue(root, clean, baseUrl), re, rep)
  }

  // 「@text」表示取当前元素自身，没有选择器；直接写 href/src/text 时也按当前节点的属性取
  const steps = cssSteps(clean)
  const attr = steps.length > 1 || READ_ATTRS.has(clean) || clean.startsWith('data-') ? steps.pop() || 'text' : 'text'

  try {
    // 只有正文需要收集多段。书名、作者、下一页链接仍保留单值语义。
    const nodes = multiple || steps.length > 1
      ? cssNodes(root, steps)
      : [steps[0] ? queryAt(root, steps[0]) : root]
    if (!multiple) nodes.length = Math.min(1, nodes.length)
    return applyRegex(nodes.map(el => nodeValue(el, attr, baseUrl)).filter(Boolean).join('\n'), re, rep)
  } catch {
    return ''
  }
}

/** Sigma's ordinary text getString joins matches with newlines, whereas
 * getString0 is used for a URL. Only change already-supported static textual
 * metadata; keep URL, script and variable rules on their existing path. */
function legacyMetadataIndexes(rule:string):string{
  // The original legacy notation permits a bare bracket index as shorthand
  // for selecting children. Restrict this translation to text extraction,
  // not explicit CSS, arbitrary attribute/address or script rules.
  if(/^@css:/i.test(rule)||/&&|\|\|/.test(rule))return rule
  const steps=cssSteps(rule)
  const attr=steps.at(-1)
  const index=(s:string)=>/^\[\s*!?[\d:,\s-]+\]$/.test(s)&&/[\d:]/.test(s)
  if(!attr||!['text','ownText','textNodes'].includes(attr))return rule
  if(!steps.slice(0,-1).every(s=>index(s)||isReadRule(s)))return rule
  return steps.map(s=>index(s)?'children'+s:s).join('@')
}
function pickMetadata(ctx:RuleCtx,root:any,rule:string|undefined,baseUrl:string) {
  const raw=rule?.trim().replace(/^@json:\s*/i,'')||''
  const staticRule=!!raw&&!/@(?:js|webjs|put|get):|<js>|\{\{|##|%%/i.test(raw)
  const staticJson=isPlainObjectRoot(root)&&/^(?:\$\.|\$\[)/.test(raw)&&! /&&|\|\|/.test(raw)
  const staticDom=typeof root?.querySelectorAll==='function'&&!isXPathRule(raw)
  const selection=staticRule&&staticDom?legacyMetadataIndexes(raw):rule
  return pick(ctx,root,selection,baseUrl,staticRule&&(staticJson||staticDom))
}

function normalizeListItem(item: any): any {
  if (typeof item === 'string') {
    const s = item.trim()
    if (looksLikeJson(s)) {
      try {
        const parsed = JSON.parse(s)
        if (parsed && typeof parsed === 'object') return parsed
      } catch {
        // 保持原字符串
      }
    }
    return s
  }
  return item
}

function parseListText(text: string): any[] {
  const t = String(text || '').trim()
  if (!t) return []
  if (looksLikeJson(t)) {
    try {
      const v = JSON.parse(t)
      if (Array.isArray(v)) return v.map(normalizeListItem)
      if (v && typeof v === 'object') return [v]
    } catch {
      return []
    }
  }
  return []
}

async function pickList(ctx: RuleCtx, root: any, rule: string | undefined, baseUrl: string): Promise<any[]> {
  if (!rule) return []
  const raw = String(rule).trim()
  const script = leadingScript(raw)
  if (script) {
    const value = await runJsRule(ctx, root, script.code, baseUrl)
    if (!script.tail) return parseListText(value)
    const data = scriptRoot(value)
    return data == null ? [] : pickList(ctx, data, script.tail, baseUrl)
  }
  const jsAt = raw.indexOf('@js:')
  if (jsAt >= 0) {
    const head = raw.slice(0, jsAt).trim()
    const expr = raw.slice(jsAt + 4).trim()
    if (head) {
      const elements = await pickList(ctx, root, head, baseUrl)
      return parseListText(await runJsElements(ctx, expr, elements, baseUrl))
    }
    return parseListText(await runJsRule(ctx, root, expr, baseUrl))
  }
  const pair=combine(raw, true)
  if (pair?.op === '%%') {
    // 阅读按第一列行数交错取各列。三列以上也必须一次合并。
    const columns: any[][] = []
    let part: ReturnType<typeof combine> = pair
    while (part?.op === '%%') {
      columns.push(await pickList(ctx, root, part.left, baseUrl))
      const rest = part.right
      part = combine(rest, true)
      if (part?.op !== '%%') columns.push(await pickList(ctx, root, rest, baseUrl))
    }
    const rows: any[] = []
    for (let i = 0; i < columns[0].length; i++) {
      for (const col of columns) if (i < col.length) rows.push(col[i])
    }
    return rows
  }
  if(pair){
    const first=await pickList(ctx,root,pair.left,baseUrl)
    if(first.length && pair.op==='||')return first
    return first.concat(await pickList(ctx,root,pair.right,baseUrl))
  }
  if (isXPathRule(raw)) return xpath(root,raw)
  const r = stripJs(raw).replace(/^@json:/i,'').replace(/^@css:\s*/i, '')
  if (!r) return []

  if (isReadRule(r)) return pickListRead(root, r)

  if (r.startsWith('$.') || r.startsWith('$[') || r === '$') {
    const v = r === '$' ? root : jsonPath(root, r)
    if (Array.isArray(v)) return v.map(normalizeListItem)
    return []
  }

  // 有些书源写的不是合法 CSS 选择器，抛错就当没有
  try {
    return cssNodes(root, cssSteps(r))
  } catch {
    return []
  }
}

/** Only translate the common leading Java flags used by ordinary Sigma text
 * replacement. This is not an expression evaluator and does not alter the
 * existing regex path for addresses, rules or source scripts. */
function ordinaryTextRegex(pattern:string,global:boolean):RegExp {
  const flags=new Set<string>(global?['g']:[])
  let rest=pattern
  let m:RegExpMatchArray|null
  while((m=rest.match(/^\(\?([ims]+)\)/))){
    for(const flag of m[1])flags.add(flag)
    rest=rest.slice(m[0].length)
  }
  if(!rest)throw Error('空文本替换表达式')
  return new RegExp(rest,[...flags].join(''))
}
function replaceOrdinaryText(text:string,pattern:string,replacement:string){
  if(!pattern)return text
  try{return text.replace(ordinaryTextRegex(pattern,true),replacement)}catch{return text}
}

/** ##正则##替换 形式的净化规则 */
function purify(text: string, rule: string | undefined): string {
  if (!rule || !text) return text
  if (!rule.startsWith('##')) return text
  const parts=splitRuleRegex(rule)
  if (parts.length===2 || parts.length===3) return replaceOrdinaryText(text,parts[1],parts[2]??'')
  // Documented Sigma first-match suffix: select a single local match,
  // then replace within that fragment. Invalid regex remains unchanged.
  if(parts.length===4&&parts[3]==='#'&&parts[1]){
    try {
      const re=ordinaryTextRegex(parts[1],false)
      const match=re.exec(text)
      return match?match[0].replace(re,parts[2]):''
    }catch{return text}
  }
  // Preserve prior behavior for ambiguous extended formats, rather than
  // treating them as newly supported executable rules.
  const m=String(rule).match(/^##(.+)##(.*)$/)
  return m?applyRegex(text,m[1],m[2]):text
}

const POLLUTED_BOOK_RE =
  /您看到的并非完整原文|准确版本收录于九霄中文网|读到这里如觉混乱|本章内容有缺有错|此转载版本与原文出入较多|阅读完整原文请在|本章下文会出现|您正在阅读的是转载版本|本章字句[、，,\s]*人名和段落顺序|本章为转载版本|本章出现的提示仅针对程序抓取|此处正文与原著出入较大|原文请在[^。！!\n]{0,60}搜索|完整准确的原文请到|正文有缺字[、，,]?错字|字句和人名多有错乱|九霄中文网\s*jiuxiaozw|jiuxiaozw\s*点\s*com/i
const POLLUTED_BOOK_SITE_RE = /九霄中文网|jiuxiaozw/i
const READER_PARAGRAPH_RE =
  /<p\b[^>]*\bclass\s*=\s*["'][^"']*\breader-paragraph\b[^"']*["'][^>]*>([\s\S]*?)<\/p>/gi
const POLLUTED_BOOK_ERROR = '源站返回的正文异常，请稍后重试或切换书源。'

export function pollutedBookText(text: string): boolean {
  const s = String(text || '')
  return POLLUTED_BOOK_RE.test(s) || POLLUTED_BOOK_SITE_RE.test(s)
}

/** 原始响应里正常页头页尾本来就有站名/域名，只检查已知推广句和正文段落 */
export function pollutedBookRaw(text: string): boolean {
  const s = String(text || '')
  if (!s) return false
  if (POLLUTED_BOOK_RE.test(s)) return true
  if (looksLikeJson(s)) return false
  READER_PARAGRAPH_RE.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = READER_PARAGRAPH_RE.exec(s))) {
    if (POLLUTED_BOOK_SITE_RE.test(m[1].replace(/<[^>]*>/g, ''))) return true
  }
  if (/<(?:!doctype\s+html|html|head|body)\b/i.test(s)) return false
  return POLLUTED_BOOK_SITE_RE.test(s)
}

/** 只保留白名单标签和属性，绝不直接渲染源站原始 HTML */
const ALLOWED_TAGS = new Set([
  'P', 'DIV', 'SPAN', 'BR', 'IMG', 'H1', 'H2', 'H3', 'H4',
  'STRONG', 'EM', 'BLOCKQUOTE', 'UL', 'OL', 'LI', 'A',
])
const ALLOWED_ATTRS = new Set(['src', 'alt', 'href', 'class'])

function isSafeContentUrl(raw: string): boolean {
  const s = String(raw ?? '').trim()
  if (!s || /[\u0000-\u001f\u007f\\]/.test(s)) return false
  if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return /^(https?:\/\/|mailto:)/i.test(s)
  return !s.startsWith('//')
}

export function sanitize(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  doc.querySelectorAll('script,style,iframe,object,embed,link,meta,noscript,template,[hidden]').forEach((e) => e.remove())

  // 只处理 body 内部。html / head / body 本身不能被替换掉。
  for (const el of [...doc.body.querySelectorAll('*')]) {
    if (!el.isConnected) continue
    if (!ALLOWED_TAGS.has(el.tagName)) {
      el.replaceWith(...el.childNodes)
      continue
    }
    for (const a of [...el.attributes]) {
      if (!ALLOWED_ATTRS.has(a.name)) el.removeAttribute(a.name)
      else if ((a.name === 'src' || a.name === 'href') && !isSafeContentUrl(a.value))
        el.removeAttribute(a.name)
    }
  }
  for (const p of doc.body.querySelectorAll('p')) {
    if (!p.textContent?.replace(/[\s\u200b\ufeff]/g, '') && !p.querySelector('img')) p.remove()
  }
  return doc.body.innerHTML
}

function fillUrl(tpl: string | undefined, key: string, page: number): string {
  return String(tpl || '')
    .replace(
      /\{\{\s*java\.(?:encodeURIComponent|encodeURI)\(\s*(?:key|keyword|searchKey)\s*\)\s*\}\}/g,
      encodeURIComponent(key),
    )
    .replace(/\{\{\s*(key|keyword|searchKey)\s*\}\}/g, encodeURIComponent(key))
    .replace(/\{\{\s*page\s*\}\}/g, String(page))
    .replace(/([?&=\/])\{key\}(?=[&#/]|$)/g, '$1' + encodeURIComponent(key))
}

const HAS_KEY_SLOT = /\{\{\s*(?:java\.(?:encodeURIComponent|encodeURI)\(\s*)?(?:key|keyword|searchKey)\s*\)?\s*\}\}/

/* ---------- 书源操作 ---------- */

// 同一行的字段可以通过 @put/@get 传值，并行解析的其他行不能覆盖它。
function rowContext(ctx: RuleCtx): RuleCtx {
  return { ...ctx, rt:{...ctx.rt,state:{...ctx.rt.state,sourceValues:{...ctx.rt.state.sourceValues},ruleCache:{...ctx.rt.state.ruleCache}}}, typedRow:true, book:{type:ctx.book?.type??runtimeType(sourceMediaKind(ctx.src)),values:{...ctx.book?.values},metadata:{...ctx.book?.metadata}}, chapter:{values:{}}, vars: ctx.vars && new Map(ctx.vars) }
}

async function pickBooks(
  ctx: RuleCtx,
  list: any[],
  rules: { name?: string; author?: string; bookUrl?: string; coverUrl?: string },
  baseUrl: string,
  staticListOnly = false,
): Promise<BookItem[]> {
  const books = await Promise.all(
    list.map(async (item) => {
      const row = rowContext(ctx)
      const name = await pickMetadata(row, item, rules.name, baseUrl)
      row.book.metadata={name}
      const author = await pickMetadata(row, item, rules.author, baseUrl)
      row.book.metadata.author=author
      const url = abs((await pick(row, item, rules.bookUrl, baseUrl)).trim(), baseUrl)
      const cover = staticListOnly ? undefined : shencouCover(url, item)
      return {
        name,
        author,
        url,
        cover: safeCover(cover ?? abs(await pick(row, item, rules.coverUrl, baseUrl), baseUrl)),
        ...(staticListOnly?{staticListOnly:true as const}:{}),
        ...(runtimeMediaKind(row.book.type)!=='text'||sourceMediaKind(ctx.src)!=='text'?{mediaKind:runtimeMediaKind(row.book.type)}:{}),
      }
    }),
  )
  // 无链接的占位行不可打开，也不能作为有效结果写入会话缓存。
  return books.filter(b => b.name.trim() && isBookAddress(b.url))
}

/** Original Legado JSONPath %% ignores empty lists before choosing its
 * first-column row count. The ordinary reader previously kept an empty first
 * list and silently lost every later result. Only an unambiguous bounded
 * static JSON list with static row fields may recover such newly visible rows. */
function staticInterleavePath(raw:unknown,field=false):string|undefined {
  if(typeof raw!=='string'||raw.length>512)return
  const path=raw.trim().replace(/^@json:\s*/i,'')
  if(!path||field&&path==='$'||path!=='$'&&!path.startsWith('$.')&&!path.startsWith('$[')||
    /@(?:js|put|get)\s*:|<\/?js\b|##|\{\{|\}\}|&&|\|\||%%|[<;{}\x00-\x1f\x7f]/i.test(path))return
  try{jsonPath({},path,{strict:true});return path}catch{return}
}
function recoveredJsonInterleave(root:any,rule:string|undefined,fields:readonly (string|undefined)[],url:string):any[]|undefined {
  if(!plainChapterBoundary(url)||!root||typeof root!=='object'||!Array.isArray(root)&&!isPlainObjectRoot(root)||
    typeof rule!=='string'||rule.length>2048||!rule.includes('%%')||
    fields.some(field=>field!==undefined&&field!==''&&!staticInterleavePath(field,true)))return
  const paths:string[]=[]
  let rest=rule.trim()
  for(;;){
    const pair=combine(rest,true)
    if(pair&&pair.op!=='%%')return
    const path=staticInterleavePath(pair?pair.left:rest)
    if(!path||paths.length>=8)return
    paths.push(path)
    if(!pair)break
    rest=pair.right.trim()
  }
  if(paths.length<2)return
  try{
    const budget={remaining:50000}
    const first=jsonPath(root,paths[0],{strict:true,budget})
    // Nonempty first columns, or a non-list response, follow the old reader.
    if(first!==''&&(!Array.isArray(first)||first.length))return
    const active:any[][]=[]
    let count=0
    for(const path of paths.slice(1)){
      const value=jsonPath(root,path,{strict:true,budget})
      if(value==='')continue
      if(!Array.isArray(value))return
      if(!value.length)continue
      count+=value.length
      if(count>2048||value.some(row=>!isPlainObjectRoot(row)))return
      active.push(value)
    }
    if(!active.length)return
    const rows:any[]=[]
    for(let i=0;i<active[0].length;i++)for(const column of active)if(i<column.length)rows.push(column[i])
    return rows
  }catch{return}
}
/** Newly restored rows only point to existing ordinary same-origin HTTP(S)
 * reading targets. Do not introduce dynamic/data/option/credential URLs. */
function ordinaryInterleaveTarget(target:string,base:string):boolean{
  return !/(?:,|%2c)(?:%20)*(?:\{|%7b)/i.test(target)&&!!plainChapterBoundary(target)&&!!plainChapterBoundary(base)&&new URL(target).origin===new URL(base).origin
}
/** Check raw row metadata before the ordinary address normalizer can escape
 * or remove a source-specified request option (including WebView metadata). */
function ordinaryInterleaveRows(rows:any[],urlRule:string|undefined,base:string,volumeRule?:string):any[]{
  const path=staticInterleavePath(urlRule,true),volume=staticInterleavePath(volumeRule,true)
  const budget={remaining:50000}
  try{
    return rows.filter(row=>{
      if(volume){
        const value=jsonPath(row,volume,{strict:true,budget})
        if((typeof value==='string'||typeof value==='boolean'||typeof value==='number')&&ruleTrue(String(value)))return true
      }
      if(!path)return false
      const value=jsonPath(row,path,{strict:true,budget})
      if(typeof value!=='string'||value.length>4096)return false
      const raw=value.trim()
      if(!raw||/[\x00-\x20\x7f\\]/.test(raw)||/(?:,|%2c)(?:%20)*(?:\{|%7b)/i.test(raw))return false
      try{return ordinaryInterleaveTarget(new URL(raw,base).href,base)}catch{return false}
    })
  }catch{return []}
}

/** Original Legado direction on already fetched ordinary book lists. Signed
 * rules may previously have matched zero rows, so do not enable executable
 * row rules along with a newly recognized static list selector. */
async function pickBookList(ctx:RuleCtx,root:any,rule:string|undefined,fields:{name?:string;author?:string;bookUrl?:string;coverUrl?:string},url:string):Promise<BookItem[]> {
  if(!/^https?:\/\//i.test(url)||!rule?.trim().match(/^[+-]/)){
    const items=await pickList(ctx,root,rule,url)
    if(!items.length&&sourceMediaKind(ctx.src)==='text'){
      const recovered=recoveredJsonInterleave(root,rule,Object.values(fields),url)
      // No automatic detail/cover request or newly rendered remote cover for
      // recovered rows; the existing user-selected ordinary detail path stays.
      if(recovered)return (await pickBooks(ctx,ordinaryInterleaveRows(recovered,fields.bookUrl,url),{...fields,coverUrl:undefined},url,true)).filter(book=>ordinaryInterleaveTarget(book.url,url))
    }
    return pickBooks(ctx,items,fields,url)
  }
  const signed=tocDirection(rule)
  for(const field of Object.values(fields)){
    if(!field?.trim())continue
    const clean=field.trim().replace(/^@(?:css|json):\s*/i,'')
    const invalid=()=>{throw Error('书籍列表方向前缀仅支持静态列表及静态字段规则')}
    if(clean.length>512||/@(?:js|put|get)\s*:|<\/?js\b|##|\{\{|\}\}|&&|\|\||%%|[<;{}\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/i.test(clean)||isXPathRule(clean))invalid()
    if(clean.startsWith('$.')||clean.startsWith('$[')){
      try{jsonPath({},clean,{strict:true})}catch{invalid()}
      continue
    }
    if(/^@json:/i.test(field))invalid()
    const steps=cssSteps(clean),last=steps.at(-1)||''
    const attr=READ_ATTRS.has(last)||/^data-[-\w]+$/.test(last)
    if(attr)steps.pop()
    else if(steps.length>1||clean.startsWith('@'))invalid()
    if(steps.length===1&&!steps[0]&&attr)steps.pop()
    if(steps.length)try{tocDirection('+'+steps.join('@'))}catch{invalid()}
    else if(!attr)invalid()
  }
  const items=await pickBooks(ctx,await pickList(ctx,root,signed.rule,url),fields,url,true)
  const seen=new Set<string>(),unique=items.filter(item=>{
    if(!/^https?:\/\//i.test(item.url)||seen.has(item.url))return false
    seen.add(item.url);return true
  })
  return signed.direction==='reverse'?unique.reverse():unique
}

// 有些站会把精确搜索直接重定向到小说详情。仅识别明确的书籍元数据。
function directBook(doc: Document, base: string, query: string): BookItem | undefined {
  const meta = (key: string) => doc.querySelector(`meta[property="${key}"]`)?.getAttribute('content')?.trim() || ''
  const bookName = meta('og:novel:book_name')
  if (!bookName && !/^(novel|book)$/i.test(meta('og:type'))) return
  const name = bookName || meta('og:title')
  const normalize = (s: string) => s.normalize('NFKC').replace(/\s/g, '').toLowerCase()
  if (!name || normalize(name) !== normalize(query)) return
  const address = meta('og:novel:read_url') || doc.querySelector('link[rel="canonical"]')?.getAttribute('href') || meta('og:url')
  if (!address) return
  try {
    const url = new URL(address, base)
    if (url.origin !== new URL(base).origin || url.username || url.password || url.href === base) return
    const cover = abs(meta('og:image'), url.href)
    return { name, url: url.href, author: meta('og:novel:author'), cover: /^https?:\/\//i.test(cover) ? cover : '' }
  } catch {
    return
  }
}

// 同一书源仅暂存最近的一份直达页，供随后点击的详情和目录共享。
const directPages = new WeakMap<BookSource, { url: string; text: string; expires: number }>()
function bookPage(src: BookSource, url: string, headers: Record<string, string>, signal?: AbortSignal, fresh = false) {
  throwIfAborted(signal)
  const hit = directPages.get(src)
  if (hit && (fresh || hit.expires <= Date.now())) directPages.delete(src)
  else if (hit?.url === url) return Promise.resolve(hit.text)
  return getText(url, src.bookSourceUrl, headers, src.sourceId, src.bookSourceUrl, signal, fresh)
}

async function searchRaw(
  src: BookSource,
  key: string,
  page: number,
  signal?: AbortSignal,
  fresh = false,
): Promise<BookItem[]> {
  const ctx = ctxOf(src, { signal, fresh })
  const rs = src.ruleSearch || {}
  const re = src.ruleExplore || {}

  // 「阅读」的书源有几套写法：搜索地址可能在 ruleSearch.url，也可能是旧版的顶层 searchUrl；
  // 还有些书源没单独配搜索，直接复用发现页的地址和规则
  let urlTpl = rs.url || src.searchUrl || ''
  if (!urlTpl && re.url && HAS_KEY_SLOT.test(re.url)) urlTpl = re.url
  if (!urlTpl) throw new Error('这个书源没有配置搜索地址')

  // 「阅读」的 JS 规则里最常见的一种是拿 baseUrl 拼路径：
  //   @js:url=baseUrl+"/so/{{key}}.html,{'method':'GET',...}
  let { url: tpl, opts } = splitUrlOptions(urlTpl)
  const simple = tpl.match(/^@js:\s*url\s*=\s*baseUrl\s*\+\s*["']([^"']+)["']\s*;?\s*$/i)
  if (isJsRule(tpl) && !simple) {
    const body = fillUrl(tpl, key, page).replace(/^@js:|^<js>|<\/js>$/gi, '')
    const prefix = 'var key=' + JSON.stringify(key) + ', keyword=key, searchKey=key, page=' + JSON.stringify(page) + ', url="";\n'
    const result = await runJsExpr(ctx, prefix + body, key, src.bookSourceUrl)
    if (!result) throw new Error('搜索地址脚本未返回 URL')
    const dynamic = splitUrlOptions(result)
    tpl = dynamic.url
    if (tpl !== result) opts = dynamic.opts
  }
  const url = simple ? src.bookSourceUrl.replace(/\/+$/, '') + fillUrl(simple[1],key,page)
    : abs(fillUrl(tpl,key,page),src.bookSourceUrl)

  // 规则同理：搜索规则优先，缺的字段用发现规则补
  const bookList = rs.bookList || re.bookList
  const nameRule = rs.name || re.name
  const authorRule = rs.author || re.author
  const bookUrlRule = rs.bookUrl || re.bookUrl
  const coverRule = rs.coverUrl || re.coverUrl

  const headers = await resolveHeaders(src, signal)
  const text = await request(
    url,
    src.bookSourceUrl,
    {
      method: opts.method,
      body: opts.body != null ? fillUrl(opts.body, key, page) : undefined,
      headers: { ...headers, ...opts.headers },
    },
    src.sourceId,
    src.bookSourceUrl,
    signal,
    fresh,
  )

  const baseUrl = url
  if (isLegadoDataAddress(url)) return pickBooks(ctx,await pickList(ctx,text,bookList,baseUrl),{name:nameRule,author:authorRule,bookUrl:bookUrlRule,coverUrl:coverRule},baseUrl)
  if (looksLikeJson(text)) {
    let data: any
    try {
      data = JSON.parse(text)
    } catch {
      throw new Error('源站返回的 JSON 解析不了')
    }
    return pickBookList(
      ctx, data, bookList,
      { name: nameRule, author: authorRule, bookUrl: bookUrlRule, coverUrl: coverRule },
      baseUrl,
    )
  }

  const doc = new DOMParser().parseFromString(text, 'text/html')
  const direct = directBook(doc, baseUrl, key)
  if (direct) {
    if (page !== 1) return []
    directPages.delete(src)
    if (text.length <= 512_000) directPages.set(src, { url: direct.url, text, expires: Date.now() + 60_000 })
    return [direct]
  }
  return pickBookList(
    ctx, doc, bookList,
    { name: nameRule, author: authorRule, bookUrl: bookUrlRule, coverUrl: coverRule },
    baseUrl,
  )
}

export async function search(
  src: BookSource,
  key: string,
  page = 1,
  opts?: BookFetchOptions,
): Promise<BookItem[]> {
  if(sourceMediaKind(src)==='audio')return []
  const id = src.sourceId ?? src.bookSourceUrl
  const signed=(src.ruleSearch?.bookList||src.ruleExplore?.bookList)?.trim().match(/^[+-]/)
  const cacheKey = `book:search:${signed?'v2:direction':'v2'}:${id}:${hashText(`${key}|${page}${signed?'|'+(src.ruleSearch?.bookList||src.ruleExplore?.bookList):''}`)}`
  if (opts?.fresh) cacheDelete(cacheKey)
  const list=await cached(
    cacheKey,
    TTL.search,
    (signal) => searchRaw(src, key, page, signal, !!opts?.fresh),
    opts?.signal,
    (list) => list.length > 0,
  )
  return list.filter(row=>row.mediaKind!=='audio')
}

export interface ExploreCategory {
  name: string
  url: string
}

/** Sigma's ordinary text discovery format accepts && and line breaks.
 * Treat structured URL-option data as inert text; keep delimiters inside it
 * and query fragments unchanged. A label without an address is not a link. */
function splitExploreEntries(text:string):string[]{
  const rows:string[]=[]
  let start=0,depth=0,quote='',label=false,addressStarted=false
  type Segment={text:string;label:boolean;separator:string}
  const parts:Segment[]=[]
  for(let i=0;i<text.length;i++){
    const c=text[i]
    if(quote){
      if(c==='\\')i++
      else if(c===quote)quote=''
      continue
    }
    if(depth&& (c==='"'||c==="'")){quote=c;continue}
    if(addressStarted&&(c==='{'||c==='[')){depth++;continue}
    if((c==='}'||c===']')&&depth){depth--;continue}
    if(depth)continue
    if(!addressStarted&&c===':'&&text[i+1]===':'){label=true;addressStarted=true;i++;continue}
    if(c==='\n'||(c==='&'&&text[i+1]==='&')){
      const separator=c==='\n'?'\n':'&&'
      parts.push({text:text.slice(start,i),label,separator})
      if(separator==='&&')i++
      start=i+1;label=false
      addressStarted=separator==='&&'&&/^\s*[^\s&=:]+=/u.test(text.slice(start,start+256))
    }
  }
  parts.push({text:text.slice(start),label,separator:''})
  let current='',separator=''
  for(const p of parts){
    if(p.label){
      if(current)rows.push(current)
      current=p.text
    }else if(current&&separator==='&&'&&/^\s*[^\s&=]+=/u.test(p.text)){
      // An ordinary query value, rather than a new name::address category.
      current+='&&'+p.text
    }
    if(p.separator==='\n'){if(current)rows.push(current);current=''}
    separator=p.separator
  }
  if(current)rows.push(current)
  return rows
}

/** Older source exports can leave a final comma in JSON category arrays.
 * Normalize only commas outside JSON strings, then use the strict data parser.
 * This never evaluates expressions or changes addresses. */
function withoutTrailingJsonCommas(text:string):string {
  let output='', quoted=false, escaped=false
  for(let i=0;i<text.length;i++){
    const c=text[i]
    if(quoted){
      output+=c
      if(escaped)escaped=false
      else if(c==='\\')escaped=true
      else if(c==='"')quoted=false
      continue
    }
    if(c==='"')quoted=true
    if(c===','){
      let next=i+1
      while(next<text.length&&/\s/.test(text[next]))next++
      if(text[next]===']'||text[next]==='}')continue
    }
    output+=c
  }
  return output
}

export function parseStaticExploreText(raw: string): ExploreCategory[] {
  const text = String(raw ?? '').trim()
  if (!text) return []
  if (text.startsWith('[')) {
    try {
      let arr: unknown
      try { arr=JSON.parse(text) } catch { arr=JSON.parse(withoutTrailingJsonCommas(text)) }
      if (Array.isArray(arr)) {
        return arr
          .map((x: any) => {
            // Native text/buttons/toggles/selects are not navigable categories.
            if(x?.type != null && x.type!=='url')return null
            const label=x?.title ?? x?.name
            const name = typeof label==='string' ? label.trim() : ''
            const url = typeof x?.url==='string' ? x.url.trim() : ''
            return name && url ? { name, url } : null
          })
          .filter((x): x is ExploreCategory => x !== null)
      }
    } catch {
      // 不是合法 JSON，落到下面的文本格式
    }
  }
  return splitExploreEntries(text)
    .map((line) => {
      const i = line.indexOf('::')
      if (i < 0) return null
      const name = line.slice(0, i).trim()
      const url = line.slice(i + 2).trim()
      return name && url ? { name, url } : null
    })
    .filter((x): x is ExploreCategory => x !== null)
}

/**
 * 解析 exploreUrl。书源里有三种写法：
 *   文本：「分类名::地址」一行一个
 *   JSON：[{"title":"玄幻","url":"/xuanhuan/{{page}}.html"}]
 *   @js: 脚本（可调 java.ajax 取分类接口后返回 JSON 数组）
 * 只有地址的分类会被留下——地址为空的那些要配合 ruleExplore.url 再拼，这里不处理。
 */
export async function parseExploreUrl(
  src: BookSource,
  opts?: BookFetchOptions,
): Promise<ExploreCategory[]> {
  if (src.enabledExplore === false) return []
  const raw = String(src.exploreUrl ?? '').trim()
  if (!raw) return []
  if (!raw.startsWith('@js:') && !raw.startsWith('<js>')) return parseStaticExploreText(raw)
  const id = src.sourceId ?? src.bookSourceUrl
  const cacheKey = `book:categ:${id}:${hashText(raw)}`
  if (opts?.fresh) cacheDelete(cacheKey)
  return cached(
    cacheKey,
    TTL.static,
    async (signal) => {
      const code =
        raw.startsWith('@js:')
          ? raw.slice(4).trim()
          : raw.replace(/^<js>/, '').replace(/<\/js>$/, '').trim()
      return parseStaticExploreText(
        await runJsExpr(ctxOf(src, { signal, fresh: opts?.fresh }), code, '', src.bookSourceUrl),
      )
    },
    opts?.signal,
    (list) => list.length > 0,
  )
}

async function exploreRaw(
  src: BookSource,
  categoryUrl: string,
  page: number,
  signal?: AbortSignal,
  fresh = false,
): Promise<BookItem[]> {
  const ctx = ctxOf(src, { signal, fresh })
  const re = src.ruleExplore || {}
  const {url: address, opts} = splitUrlOptions(fillUrl(categoryUrl || re.url || src.bookSourceUrl,'',page))
  const url = abs(address, src.bookSourceUrl)
  const headers = await resolveHeaders(src, signal)
  const text = await request(url, src.bookSourceUrl, {...opts,headers:{...headers,...opts.headers}}, src.sourceId, src.bookSourceUrl, signal, fresh)

  if (looksLikeJson(text)) {
    let data: any
    try {
      data = JSON.parse(text)
    } catch {
      throw new Error('源站返回的 JSON 解析不了')
    }
    return pickBookList(
      ctx, data, re.bookList,
      { name: re.name, author: re.author, bookUrl: re.bookUrl, coverUrl: re.coverUrl },
      url,
    )
  }

  const doc = new DOMParser().parseFromString(text, 'text/html')
  return pickBookList(
    ctx, doc, re.bookList,
    { name: re.name, author: re.author, bookUrl: re.bookUrl, coverUrl: re.coverUrl },
    url,
  )
}

/** 分类浏览：地址用分类里给的，解析规则走 ruleExplore。翻页靠分类地址里的 {{page}} */
export async function explore(
  src: BookSource,
  categoryUrl: string,
  page = 1,
  opts?: BookFetchOptions,
): Promise<BookItem[]> {
  if(sourceMediaKind(src)==='audio')return []
  const id = src.sourceId ?? src.bookSourceUrl
  const signed=src.ruleExplore?.bookList?.trim().match(/^[+-]/)
  const cacheKey = `book:explore:${/\b(shencou|wowenku)\.com/i.test(src.bookSourceUrl) ? 'v3' : 'v2'}${signed?':direction':''}:${id}:${hashText(signed?categoryUrl+'|'+src.ruleExplore?.bookList:categoryUrl)}:${page}`
  if (opts?.fresh) cacheDelete(cacheKey)
  const list=await cached(
    cacheKey,
    TTL.explore,
    (signal) => exploreRaw(src, categoryUrl, page, signal, !!opts?.fresh),
    opts?.signal,
    (list) => list.length > 0,
  )
  return list.filter(row=>row.mediaKind!=='audio')
}

// 详情字段共用预处理结果，避免为每个字段重新运行同一脚本。
async function detailRoot(ctx: RuleCtx, root: any, rule: string, url: string) {
  const script = leadingScript(rule)
  if (script) {
    const data = scriptRoot(await runJsRule(ctx, root, script.code, url))
    if (data == null) return root
    if (!script.tail) return data
    root = data
    rule = script.tail
  }
  if (rule.startsWith('@js:')) return scriptRoot(await pick(ctx, root, rule, url)) ?? root
  const path = rule.replace(/^@json:\s*/i, '')
  if (path.startsWith('$')) {
    const value = jsonPath(root, path)
    return value && typeof value === 'object' ? value : root
  }
  return (await pickList(ctx, root, rule, url))[0] ?? root
}

/** 书籍详情：按 ruleBookInfo 解析，包含 tocUrl 供目录请求使用 */
async function bookInfoRaw(
  src: BookSource,
  bookUrl: string,
  signal?: AbortSignal,
  fresh = false,
): Promise<BookInfo> {
  const empty: BookInfo = {
    name: '',
    author: '',
    kind: '',
    intro: '',
    cover: '',
    lastChapter: '',
    updateTime: '',
    wordCount: '',
    tocUrl: '',
    ...(sourceMediaKind(src)!=='text'?{mediaKind:sourceMediaKind(src)}:{}),
  }
  const ri = src.ruleBookInfo
  if (!ri) return empty
  const ctx = ctxOf(src, { signal, fresh,bookUrl })
  const headers = await resolveHeaders(src, signal)
  const text = await bookPage(src, bookUrl, headers, signal, fresh)
  let root: any
  if(isLegadoDataAddress(bookUrl))root=text
  else if (looksLikeJson(text)) {
    try {
      root = JSON.parse(text)
    } catch {
      root = text
    }
  } else {
    root = new DOMParser().parseFromString(text, 'text/html')
  }
  const baseUrl = bookUrl
  if (ri.init?.trim()) root = await detailRoot(ctx, root, ri.init.trim(), baseUrl)
  ctx.typedRow=isPlainObjectRoot(root)
  const name=await pickMetadata(ctx,root,ri.name,baseUrl)
  ctx.book.metadata={name}
  const author=await pickMetadata(ctx,root,ri.author,baseUrl)
  ctx.book.metadata.author=author
  const kind=await pickMetadata(ctx,root,ri.kind,baseUrl)
  const intro=await pickMetadata(ctx,root,ri.intro,baseUrl)
  ctx.book.metadata.abstract=intro
  const cover=await pick(ctx,root,ri.coverUrl,baseUrl)
  const lastChapter=await pickMetadata(ctx,root,ri.lastChapter,baseUrl)
  const updateTime=await pickMetadata(ctx,root,ri.updateTime,baseUrl)
  const wordCount=await pickMetadata(ctx,root,ri.wordCount,baseUrl)
  const tocUrl=await pick(ctx,root,ri.tocUrl,baseUrl)
  return {
    name,
    author,
    kind,
    intro,
    cover: safeCover(shencouCover(bookUrl) || abs(cover,bookUrl)),
    lastChapter,
    updateTime,
    wordCount,
    tocUrl: tocUrl ? abs(tocUrl, bookUrl) : '',
    ...(runtimeMediaKind(ctx.book.type)!=='text'||sourceMediaKind(src)!=='text'?{mediaKind:runtimeMediaKind(ctx.book.type)}:{}),
  }
}

export async function bookInfo(
  src: BookSource,
  bookUrl: string,
  opts?: BookFetchOptions,
): Promise<BookInfo> {
  if(sourceMediaKind(src)==='audio')throw Error('不支持听书源')
  const id = src.sourceId ?? src.bookSourceUrl
  const cacheKey = `book:info:${id}:${hashText(bookUrl)}`
  if (opts?.fresh) cacheDelete(cacheKey)
  const info=await cached(
    cacheKey,
    TTL.detail,
    (signal) => bookInfoRaw(src, bookUrl, signal, !!opts?.fresh),
    opts?.signal,
    (info) => !!(info.name || info.intro || info.cover || info.tocUrl || info.author),
  )
  // A cache hit must hydrate the context just as a fresh detail does.
  const ctx=ctxOf(src,{...opts,bookUrl})
  ctx.book.metadata={name:info.name,author:info.author,abstract:info.intro}
  if(info.mediaKind&&runtimeMediaKind(ctx.book.type)!==info.mediaKind)ctx.book.type=runtimeType(info.mediaKind)
  return info
}

/** 有些站把完整目录单独放一页，书籍页只留一个入口。阅友写的是「查看目录」，最初没进名单 ⇒ 只显示试读 3 章 */
const TOC_ENTRY = /全部章[节節]|完整目录|完整章节|查看全部|查看目录|查看所有|章节列表|全部目录|更多章节/

/** 锚点里常挂「免费／VIP／新书」这类角标 span，规则写 text 就会把角标一起带进章节名 */
function chapterLabel(el: any, raw: string): string {
  const own = el?.childNodes
    ? [...el.childNodes]
        .filter((n: Node) => n.nodeType === 3)
        .map((n: Node) => n.textContent)
        .join('')
        .replace(/\s+/g, ' ')
        .trim()
    : ''
  return own || raw
}

function chapterAddress(raw: string, pageUrl: string) {
  // 仅移除独立的 WebView 标志，保留网址内的逗号和其他请求参数。
  const address = raw.replace(/,\s*\{\s*(['"])webView\1\s*:\s*(?:true|false)\s*\}\s*$/, '')
  return abs(address, pageUrl)
}

function ruleTrue(value:string) {return /^(?:true|1|yes)$/i.test(value.trim())}
async function chapterFlags(ctx:RuleCtx,root:any,baseUrl:string){
  const rt=ctx.src.ruleToc||{}
  const flags={...(rt.isVip?{isVip:ruleTrue(await pick(ctx,root,rt.isVip,baseUrl))}:{}),
    ...(rt.isPay?{isPay:ruleTrue(await pick(ctx,root,rt.isPay,baseUrl))}:{}),
    ...(rt.isVolume?{isVolume:ruleTrue(await pick(ctx,root,rt.isVolume,baseUrl))}:{})}
  const mediaKind=runtimeMediaKind(ctx.book.type)
  return {...flags,...(mediaKind!=='text'||sourceMediaKind(ctx.src)!=='text'?{mediaKind}:{})}
}
/** Preserve existing rule evaluation order, but a marked volume is metadata only. */
async function readChapterRow(row:RuleCtx,root:any,name:string,pageUrl:string):Promise<Chapter>{
  const rawUrl=await pick(row,root,row.src.ruleToc?.chapterUrl,pageUrl)
  const flags=await chapterFlags(row,root,pageUrl)
  if(flags.isVolume)return {name:name.trim().slice(0,256),url:'',isVolume:true}
  return {name,url:chapterAddress(rawUrl,pageUrl),...flags}
}
function directoryRow(c:Chapter){return !!c.name&&(c.isVolume||!!c.url)}
function appendDirectory(out:Chapter[],seen:Set<string>,list:Chapter[]){
  for(const c of list){
    if(c.isVolume){if(c.name)out.push({...c,url:'',volumeKey:String(out.length)});continue}
    if(!c.url||seen.has(c.url))continue
    seen.add(c.url);out.push(c)
  }
}
/**
 * Legado prefix signs are directory direction, not part of the selector.
 * Enable only an explicitly static, unambiguous selector: never turn a
 * previously invalid signed rule into a new executable script.
 */
export function tocDirection(rule:string|undefined):{rule:string|undefined;direction?:'forward'|'reverse'}{
  if(typeof rule!=='string')return {rule}
  const text=rule.trim()
  if(!/^[+-]/.test(text))return {rule}
  const direction=text[0]==='-'?'reverse':'forward'
  const body=text.slice(1).trim()
  const invalid=()=>{throw Error('目录方向前缀仅支持明确的静态 CSS / JSONPath 选择器')}
  if(!body||body.length>512||/^[+-]/.test(body)||/<\/?js\b|@js\s*:|##|\{\{|\}\}|&&|\|\||%%|[<;{}\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/i.test(body)||isXPathRule(body))return invalid()
  // JSONPath's existing strict grammar validates without traversing a real response.
  const json=body.replace(/^@json:\s*/i,'')
  if(json==='$'||json.startsWith('$.')||json.startsWith('$[')){
    if(/^@css:/i.test(body))return invalid()
    try{jsonPath({},json,{strict:true})}catch{return invalid()}
    return {rule:json,direction}
  }
  if(/^@json:/i.test(body))return invalid()
  const css=body.replace(/^@css:\s*/i,'')
  if(!css||css.startsWith('@')||css.startsWith('/')||/^[+-]/.test(css))return invalid()
  const steps=cssSteps(css)
  if(steps.length>8||steps.some(step=>!step||/^[+-@/$]/.test(step)))return invalid()
  // Validate normal CSS using an inert empty document, without fetching or
  // executing content. The existing static Legado shorthand/index grammar is
  // accepted only as an entire segment, with no attribute extraction/actions.
  const legacyPattern=/^(children|(?:class|tag|id|text)\.[^.![]+)(?:([.!])(-?\d+(?::-?\d+)*)|\[\s*(!?)([\d,:\s-]*)\])?$/
  const read=isReadRule(css)
  if(read&&splitRead(css).path.length!==steps.length)return invalid()
  try{
    const empty=new DOMParser().parseFromString('<html><body></body></html>','text/html')
    for(const step of steps){
      if(isReadRule(step)){if(!legacyPattern.test(step))return invalid();continue}
      if(read)return invalid()
      const selector=step.replace(/:eq\(\s*-?\d+\s*\)$/,'').replace(/:eq\(\s*(\d+)\s*\)/g,(_m,n)=>':nth-child('+(Number(n)+1)+')').replace(/\.-?\d+$/,'')
      if(!selector)return invalid()
      bookQueryAll(empty,selector)
    }
  }catch{return invalid()}
  return {rule:css,direction}
}
async function readChapters(ctx: RuleCtx, doc: Document, pageUrl: string): Promise<Chapter[]> {
  const rt = ctx.src.ruleToc || {}
  const items = await pickList(ctx, doc, tocDirection(rt.chapterList).rule, pageUrl)
  // Avoid a sandbox round trip per chapter when the source already supplied canonical links.
  if(/^https:\/\/www\.sudugu\.cc\//.test(pageUrl)&&rt.chapterList==='#list li a'&&
    !rt.isVolume&&rt.chapterName==='@text'&&rt.chapterUrl?.includes('href')&&rt.chapterUrl.includes('data-enc')&&
    items.length&&items.every(a=>/^https:\/\/www\.sudugu\.cc\/\d+\/\d+\.html$/.test(a.getAttribute?.('href')||''))){
    return items.map(a=>({name:a.textContent.trim(),url:a.getAttribute('href')})).filter(c=>c.name)
  }
  const list = await Promise.all(
    items.map(async (el) => {
      const row = rowContext(ctx)
      const raw = await pick(row, el, rt.chapterName, pageUrl)
      const name=/^(?:@?text)?$/i.test(rt.chapterName?.trim() || '') ? chapterLabel(el, raw) : raw
      return readChapterRow(row,el,name,pageUrl)
    }),
  )
  return list.filter(directoryRow)
}

const CHAPTER_NO = /^\s*(?:第\s*([0-9]+)\s*章|([0-9]+))/
const chapterNo = (name: string) => {
  const m = name.match(CHAPTER_NO)
  if (!m) return Number.NaN
  const n = Number(m[1] ?? m[2])
  return Number.isFinite(n) ? n : Number.NaN
}

async function tocRaw(
  src: BookSource,
  bookUrl: string,
  tocUrl: string | undefined,
  signal?: AbortSignal,
  fresh = false,
): Promise<BookTocResult> {
  const direction=tocDirection(src.ruleToc?.chapterList).direction
  const result = await readToc(src, bookUrl, tocUrl, signal, fresh)
  const list = pairChapters(result.chapters.map(c=>({...c,bookUrl,mediaKind:c.mediaKind??sourceMediaKind(src)})))
  const finish=(chapters:Chapter[]):BookTocResult=>({...result,chapters})
  // Explicit original prefix takes precedence over number heuristics and the
  // Moe-specific reverse flag; perform direction exactly once after remote pages.
  if(direction)return finish(direction==='reverse'?reverseChapterGroups(list):list)
  /**
   * 站点给的目录顺序并不统一：同一个站在不同书上都能一个倒序一个正序，
   * 靠一个 reverse 开关治不了。章节名里带序号的直接按序号排最稳；
   * 认不出序号的源再退回 reverse 开关。
   */
  if(list.some(c=>c.isVolume))return finish(src.ruleToc?.reverse?reverseChapterGroups(list):list)
  if(list.some(c=>c.mediaKind&&c.mediaKind!=='text'))return finish(src.ruleToc?.reverse?list.slice().reverse():list)
  const nums = list.map((c) => chapterNo(c.name))
  const numberedCount = nums.filter((n) => Number.isFinite(n)).length
  if (numberedCount >= list.length * 0.7 && list.length > 1) {
    let ordered = true
    let prev = -Infinity
    for (const n of nums) {
      if (!Number.isFinite(n)) continue
      if (n < prev) {
        ordered = false
        break
      }
      prev = n
    }
    if (!ordered) {
      const indexed = list.map((c, i) => ({ c, n: Number.isFinite(nums[i]) ? nums[i] : Number.MAX_SAFE_INTEGER }))
      indexed.sort((a, b) => a.n - b.n)
      return finish(indexed.map((x) => x.c))
    }
    return finish(list)
  }

  return finish(src.ruleToc?.reverse ? list.slice().reverse() : list)
}

export type BookTocResult = {chapters:Chapter[];warning?:string}

export async function tocResult(
  src: BookSource,
  bookUrl: string,
  tocUrl?: string,
  opts?: BookFetchOptions,
): Promise<BookTocResult> {
  if(sourceMediaKind(src)==='audio')return {chapters:[]}
  const id = src.sourceId ?? src.bookSourceUrl
  const parsedDirection=tocDirection(src.ruleToc?.chapterList)
  const directionKey=parsedDirection.direction?JSON.stringify([parsedDirection.direction,parsedDirection.rule]):''
  const cacheKey = `book:toc:v3:${id}:${hashText(`${bookUrl}|${tocUrl || ''}${directionKey}`)}`
  if (opts?.fresh) cacheDelete(cacheKey)
  const result=await cached(
    cacheKey,
    TTL.detail,
    (signal) => tocRaw(src, bookUrl, tocUrl, signal, !!opts?.fresh),
    opts?.signal,
    (r) => !r.warning && r.chapters.some(isReadableChapter),
  )
  return {...result,chapters:result.chapters.map((chapter,index)=>({...chapter,index})).filter(ch=>ch.mediaKind!=='audio')}
}


export async function toc(src:BookSource,bookUrl:string,tocUrl?:string,opts?:BookFetchOptions):Promise<Chapter[]> {
  const result=await tocResult(src,bookUrl,tocUrl,opts)
  if(result.warning)throw Error(result.warning)
  return result.chapters
}

/** 目录翻页上限：规则写错时别把源站抓爆 */
const MAX_TOC_PAGES = 20

/** 部分站点的目录分页条只写在脚本模板里（DOM 为空），静态取出模板 HTML，不执行站点脚本 */
function scriptListPageHtml(doc: Document): string {
  for (const s of doc.querySelectorAll('script')) {
    const text = s.textContent || ''
    const re = /(?:var|let|const)\s+listpageHTML\s*=\s*(`|'|")([\s\S]*?)\1/g
    let m: RegExpExecArray | null
    while ((m = re.exec(text))) {
      const html = m[2]
      if (html && html.includes('<')) return html.replace(/\\`/g, '`')
    }
  }
  return ''
}

async function chaptersOf(
  src: BookSource,
  text: string,
  pageUrl: string,
  signal?: AbortSignal,
  fresh = false,
  bookUrl?:string,
): Promise<{ list: Chapter[]; next: string }> {
  const ctx = ctxOf(src, { signal, fresh,bookUrl })
  const rt = src.ruleToc || {}
  if (isLegadoDataAddress(pageUrl)||looksLikeJson(text)) {
    let data: any=text
    if(!isLegadoDataAddress(pageUrl))try {
      data = JSON.parse(text)
    } catch {
      return { list: [], next: '' }
    }
    const rule=tocDirection(rt.chapterList).rule
    // Recovery never starts/extends automatic TOC paging or a dynamic
    // catalog request; ordinary existing pagination stays unchanged.
    const original=await pickList(ctx,data,rule,pageUrl)
    const recovered=!original.length&&sourceMediaKind(src)==='text'&&!rt.nextTocUrl&&!rt.catalogUrl?
      recoveredJsonInterleave(data,rule,[rt.chapterName,rt.chapterUrl,rt.isVip,rt.isPay,rt.isVolume],pageUrl):undefined
    const items = recovered?ordinaryInterleaveRows(recovered,rt.chapterUrl,pageUrl,rt.isVolume):original
    const list = await Promise.all(
      items.map(async (item) => {
        const row = rowContext(ctx)
        const raw = await pick(row, item, rt.chapterName, pageUrl)
        return readChapterRow(row,item,raw,pageUrl)
      }),
    )
    return { list: list.filter(chapter=>directoryRow(chapter)&&(!recovered||chapter.isVolume||ordinaryInterleaveTarget(chapter.url,pageUrl))), next: await pick(ctx, data, rt.nextTocUrl, pageUrl) }
  }
  const doc = new DOMParser().parseFromString(text, 'text/html')
  const list = await readChapters(ctx, doc, pageUrl)
  let next = await pick(ctx, doc, rt.nextTocUrl, pageUrl)
  if (!next && rt.nextTocUrl) {
    const template = scriptListPageHtml(doc)
    if (template) {
      const frag = new DOMParser().parseFromString(template, 'text/html')
      next = await pick(ctx, frag, rt.nextTocUrl, pageUrl)
    }
  }
  return { list, next }
}

async function readToc(
  src: BookSource,
  bookUrl: string,
  tocUrl?: string,
  signal?: AbortSignal,
  fresh = false,
): Promise<BookTocResult> {
  throwIfAborted(signal)
  const headers = await resolveHeaders(src, signal)
  const rt=src.ruleToc
  if(rt?.catalogUrl){
    const bookId=new URL(bookUrl).pathname.split('/').filter(Boolean).pop()||''
    if(!/^[a-z0-9_-]+$/i.test(bookId))throw Error('书籍编号无效')
    const fill=(s:string)=>s.replaceAll('{{bookId}}',bookId)
    const rules={...src,ruleToc:{...rt,chapterUrl:fill(rt.chapterUrl||'')}}
    const out:Chapter[]=[]
    const unique=new Set<string>()
    let offset=0
    for(let i=0;i<MAX_TOC_PAGES;i++){
      const url=abs(fill(rt.catalogUrl).replaceAll('{{offset}}',String(offset)),bookUrl)
      const body=rt.catalogPost?fill(rt.catalogPost):undefined
      const text=await request(url,bookUrl,{method:body?'POST':'GET',body,headers},src.sourceId,src.bookSourceUrl,signal,fresh)
      const {list}=await chaptersOf(rules,text,url,signal,fresh)
      const before=out.length
      appendDirectory(out,unique,list)
      if(!rt.catalogUrl.includes('{{offset}}'))break
      const data=JSON.parse(text)
      if(!Array.isArray(data.rows)||out.length===before)throw Error('目录分页异常，请刷新重试')
      offset+=data.rows.length
      if(offset>=Number(data.total))break
      if(i===MAX_TOC_PAGES-1)throw Error('目录过长，未能完整载入')
    }
    return {chapters:out}
  }
  const firstUrl = tocUrl ? abs(tocUrl, bookUrl) : bookUrl
  const text = await bookPage(src, firstUrl, headers, signal, fresh)

  const first = await chaptersOf(src, text, firstUrl, signal, fresh,bookUrl)
  let list = first.list
  let next = first.next
  let lastUrl = firstUrl

  // 章节这么少，多半是书籍页只放了个入口，真正的目录在另一页
  if (list.filter(isReadableChapter).length <= 5 && !isLegadoDataAddress(firstUrl) && !looksLikeJson(text)) {
    const doc = new DOMParser().parseFromString(text, 'text/html')
    const entry = [...doc.querySelectorAll('a')].find((a) => {
      const href = abs(a.getAttribute('href') || '', bookUrl)
      return TOC_ENTRY.test((a.textContent || '').trim()) && href && href !== bookUrl
    })
    const entryUrl = entry ? abs(entry.getAttribute('href') || '', bookUrl) : ''
    if (entryUrl) {
      try {
        const more = await chaptersOf(
          src,
          await getText(entryUrl, src.bookSourceUrl, headers, src.sourceId, src.bookSourceUrl, signal, fresh),
          entryUrl,
          signal,
          fresh,
          bookUrl,
        )
        if (more.list.filter(isReadableChapter).length > list.filter(isReadableChapter).length) {
          list = more.list
          next = more.next
          lastUrl = entryUrl
        }
      } catch (e) {
        if (isAbortError(e) || signal?.aborted) throw abortError()
        /* 入口页抓不到就用书籍页上那几条 */
      }
    }
  }

  // 目录翻页：nextTocUrl 给出下一页地址，一页页追加
  const seen = new Set<string>([bookUrl, firstUrl, lastUrl])
  let warning:string|undefined
  let page = 1
  for (; next && page < MAX_TOC_PAGES; page++) {
    throwIfAborted(signal)
    const url = abs(next, lastUrl || src.bookSourceUrl)
    if (!url || seen.has(url)) break
    seen.add(url)
    lastUrl = url

    let pageText: string
    try {
      pageText = await getText(url, src.bookSourceUrl, headers, src.sourceId, src.bookSourceUrl, signal, fresh)
    } catch (e) {
      if (isAbortError(e) || signal?.aborted) throw abortError()
      warning='目录后续页加载失败，未能完整载入'
      break
    }
    const more = await chaptersOf(src, pageText, url, signal, fresh,bookUrl)
    if (!more.list.length) break
    list = list.concat(more.list)
    next = more.next
  }

  if(page===MAX_TOC_PAGES && next){
    const remaining=abs(next,lastUrl||src.bookSourceUrl)
    if(remaining && !seen.has(remaining)) warning='目录超过单次加载上限，未能完整载入'
  }

  // 翻页可能把同一话重复带进来，按地址去重
  const uniq: Chapter[] = []
  const urls = new Set<string>()
  appendDirectory(uniq,urls,list)
  return {chapters:uniq,...(warning?{warning}:{})}
}

/**
 * 有些书源的正文规则（尤其是 `<js>` 那种）把换行留成 \n、不带任何标签，
 * 直接塞进页面会挤成一大段，首行缩进和段间距也都没处生效。
 * 这里按 \n 拆成 <p>；已经有块级标签的正文原样返回。
 */
function paragraphs(text: string): string {
  const t = String(text || '').trim()
  if (!t) return ''
  if (/<(p|div|br|h[1-6]|ul|ol|blockquote)\b/i.test(t)) return t

  const doc = new DOMParser().parseFromString('<body></body>', 'text/html')
  for (const line of t.split(/\n+/)) {
    const s = line.trim()
    if (!s) continue
    const p = doc.createElement('p')
    // 用 innerHTML 赋值，实体（&nbsp; 之类）照常解析；非法标签后面还有 sanitize 兜底
    p.innerHTML = s
    doc.body.appendChild(p)
  }
  return doc.body.innerHTML
}

/** 正文翻页上限：一章被站点拆成几十屏时也别无休止地抓 */
const MAX_CONTENT_PAGES = 20

// Legado's ruleContent.title is metadata from the chapter's first response.
// Limit this new behavior to the existing bounded, inert CSS/JSON text
// subset. It never runs source code or requests another page.
function chapterTitleRule(src:BookSource):string {
  const raw=src.ruleContent?.title
  if(typeof raw!=='string'||raw.length>512)return ''
  const rule=raw.trim()
  return rule&&!/@js:|<\s*\/?\s*js\s*>|@(?:put|get):|\{\{|##|%%|&&|\|\|/i.test(rule)&&!isXPathRule(rule)?rule:''
}
function validChapterTitle(value:unknown):string {
  if(typeof value!=='string'||!value.trim()||value.length>256||/[<>\x00-\x1f\x7f\u2028-\u202e\u2066-\u2069]/.test(value))return ''
  return value.trim()
}

// 只优化整段脚本自行按章节地址请求正文的情况。分页、依赖原文或外部库时仍先取页面。
function usesChapterAddressOnly(src: BookSource) {
  const rc = src.ruleContent
  if (!rc?.content || rc.nextContentUrl || src.jsLib) return false
  const script = leadingScript(rc.content.trim())
  if (!script || script.tail) return false
  const code = script.code.replace(/\\u(?:\{([0-9a-f]+)\}|([0-9a-f]{4}))/gi,
    (_, braced, plain) => String.fromCharCode(parseInt(braced || plain, 16)))
  return /\bbaseUrl\b/.test(code) && /\bjava\.ajax\s*\(/.test(code) &&
    !/\b(?:result|arguments|eval|Function|constructor)\b/.test(code)
}

async function contentRaw(
  src: BookSource,
  chapterUrl: string,
  signal?: AbortSignal,
  fresh = false,
  meta?: { polluted?: boolean; title?:string },
  bookUrl?:string,
  chapter?:Pick<Chapter,'name'|'index'>,
  nextChapterUrls?:readonly string[],
): Promise<string> {
  throwIfAborted(signal)
  const ctx = ctxOf(src, { signal, fresh,bookUrl })
  ctx.chapter={values:{},title:chapter?.name,index:chapter?.index}
  const rc = src.ruleContent || {}
  // 用户手动重试时走完整路径，兼容需要先访问章节页的源。
  if (!fresh && usesChapterAddressOnly(src)) {
    const raw = await pick(ctx, '', rc.content, chapterUrl, true)
    throwIfAborted(signal)
    const polluted = pollutedBookRaw(raw)
    if (meta) meta.polluted = polluted
    if (polluted) throw new Error(POLLUTED_BOOK_ERROR)
    return sanitize(paragraphs(purify(raw, rc.replaceRegex)))
  }
  const headers = await resolveHeaders(src, signal)
  const parts: string[] = []
  const seen = new Set<string>()
  const boundary=new Set(chapterBoundaryUrls(nextChapterUrls))
  let url = chapterUrl
  let polluted = false
  let supplement = ''
  let plainInterleave = false
  let staticAll = false

  let page = 0
  for (; url && page < MAX_CONTENT_PAGES; page++) {
    throwIfAborted(signal)
    if (seen.has(url)) break
    seen.add(url)

    const fetched = await fetchChapterText(url, src, headers, signal, fresh)
    const text = fetched.text
    if (fetched.polluted || pollutedBookRaw(text)) polluted = true
    if(/<title[^>]*>\s*(?:Loading\.{3}|Just a moment\.\.\.)\s*<\/title>/i.test(text))
      throw Error('源站要求浏览器验证，请前往原站阅读或更换书源。')
    if(page===0&&meta&&!polluted&&/^https?:\/\//i.test(url)){
      const rule=chapterTitleRule(src)
      if(rule){
        const title=validChapterTitle(textSupplement(rule,text))
        if(title&&!pollutedBookText(title))meta.title=title
      }
    }
    // Only the first response already obtained by the ordinary text reader.
    // Do not alter the address-only optimization or fetch any supplemental URL.
    if (page === 0 && rc.subContent && !polluted && /^https?:\/\//i.test(url)) {
      const value = textSupplement(rc.subContent,text)
      if (value && !pollutedBookText(value)) supplement=value
    }
    let html = ''
    let next = ''
    const baseUrl = url
    const interleaved=rc.content?.includes('%%')&&/^https?:\/\//i.test(url)?mainTextInterleave(rc.content,text):undefined
    if(interleaved!==undefined)plainInterleave=true
    const all=sourceMediaKind(src)==='text'&&runtimeMediaKind(ctx.book.type)==='text'&&rc.content?.trim().endsWith('@all')&&/^https?:\/\//i.test(url)?mainTextAll(rc.content,text):undefined
    if(all!==undefined){
      staticAll=true
      html=all
      // Without an existing pagination rule, there is no reason to parse
      // resource-bearing HTML outside the inert text selector.
      if(rc.nextContentUrl){
        let root:any
        if(looksLikeJson(text)){try{root=JSON.parse(text)}catch{root=text}}
        else root=new DOMParser().parseFromString(text,'text/html')
        next=await pick(ctx,root,rc.nextContentUrl,baseUrl)
      }
    } else if (isLegadoDataAddress(url)) {
      html=await pick(ctx,text,rc.content,baseUrl,true)
      next=await pick(ctx,text,rc.nextContentUrl,baseUrl)
    } else if (looksLikeJson(text)) {
      let data: any
      try {
        data = JSON.parse(text)
      } catch {
        data = text
      }
      // A static JSON root of primitive paragraphs is ordinary text only.
      // Keep selectors used for addresses, images and scripts unchanged.
      const rootText=sourceMediaKind(src)==='text'&&runtimeMediaKind(ctx.book.type)==='text'
        &&/^(?:@json:\s*)?\$$/i.test(rc.content?.trim()||'')
        &&Array.isArray(data)&&data.every(v=>v===null||['string','number','boolean'].includes(typeof v))
        ?data.map(v=>v==null?'':String(v)).join('\n'):undefined
      if(rootText!==undefined)plainInterleave=true
      html = rootText ?? interleaved ?? await pick(ctx, data, rc.content, baseUrl, true)
      next = await pick(ctx, data, rc.nextContentUrl, baseUrl)
    } else {
      const doc = new DOMParser().parseFromString(text, 'text/html')
      html = interleaved ?? await pick(ctx, doc, rc.content, baseUrl, true)
      next = await pick(ctx, doc, rc.nextContentUrl, baseUrl)
    }
    if (html && pollutedBookText(html)) polluted = true
    if(page>0 && !html.trim() && next) throw Error('正文分页中途没有有效内容，未能完整载入')
    if (html) parts.push(html)
    url = next ? abs(next, baseUrl) : ''
    // Legado stops nextContentUrl when it points to the next directory
    // chapter, not another page of this chapter. Never request the boundary.
    if(url&&boundary.has(plainChapterBoundary(url)))break
  }

  throwIfAborted(signal)
  if(page===MAX_CONTENT_PAGES && url && !seen.has(url) && !boundary.has(plainChapterBoundary(url)))
    throw Error('正文超过单次加载上限，未能完整载入')
  const joined=purify(parts.join('\n'), rc.replaceRegex)
  // Newly supported pure text cannot become image/link markup, even after
  // applying the reader's existing replacement rule.
  const out = staticAll?paragraphs(textOnlyLayout(joined)):sanitize(paragraphs(plainInterleave?joined.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'):joined))
  if (pollutedBookText(out)) polluted = true
  if (meta) meta.polluted = polluted
  if (polluted) throw new Error(POLLUTED_BOOK_ERROR)
  // Keep the primary replacement/sanitizer and alternate detection unchanged.
  // The supplement cannot restore a missing primary body or create links/images.
  if (!supplement || !readable(out)) return out
  const plain = supplement.split('\n').map(line=>'<p>'+line.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')+'</p>').join('')
  return out+plain
}

function contentKey(src: BookSource, url: string, nextChapterUrls?:readonly string[]) {
  const boundary=src.ruleContent?.nextContentUrl?chapterBoundaryUrls(nextChapterUrls):[]
  // Previous entries may contain merged following chapters. When a boundary
  // is known, isolate both cache and in-flight work under its exact identity.
  const titleRule=chapterTitleRule(src)
  return JSON.stringify([src.ruleContent?.subContent?'book:content:v2:sub':'book:content:v2', src.sourceId ?? src.bookSourceUrl, url,...(boundary.length?['boundary-v1',boundary]:[]),...(titleRule?['title-v1',titleRule]:[])])
}

interface CachedChapter {
  html: string
  polluted: boolean
  title?:string
}

function cachedChapterHtml(hit: unknown): string | undefined {
  if (typeof hit === 'string') return pollutedBookText(hit) ? undefined : hit
  if (hit && typeof hit === 'object' && typeof (hit as CachedChapter).html === 'string') {
    const value = hit as CachedChapter
    return value.polluted || pollutedBookText(value.html) ? undefined : value.html
  }
  return undefined
}

export async function content(
  src: BookSource,
  chapterUrl: string,
  opts?: BookFetchOptions,
): Promise<string> {
  if(sourceMediaKind(src)!=='text')throw Error('该书源不是文字正文类型')
  const cacheKey = contentKey(src, chapterUrl,opts?.nextChapterUrls)
  if (opts?.fresh) cacheDelete(cacheKey)
  const result = await cached<CachedChapter>(
    cacheKey,
    TTL.content,
    async (signal) => {
      const meta:{polluted:boolean;title?:string} = { polluted: false }
      const html = await contentRaw(src, chapterUrl, signal, !!opts?.fresh, meta,opts?.bookUrl,opts?.chapter,opts?.nextChapterUrls)
      return { html, polluted: !!meta.polluted,...(meta.title?{title:meta.title}:{}) }
    },
    opts?.signal,
    (value) => readable(value.html) && !value.polluted && !pollutedBookText(value.html),
  )
  if (result.polluted || pollutedBookText(result.html)) {
    cacheDelete(cacheKey)
    throw new Error(POLLUTED_BOOK_ERROR)
  }
  return result.html
}

/** Display metadata comes only from a successfully cached body that matches
 * the body currently shown (including alternate/cache/prefetch paths).
 * The directory chapter object and its stable reading-position key stay intact. */
export function chapterContentTitle(src:BookSource,chapter:Chapter,html:string,nextChapterUrls?:readonly string[]):string {
  if(!chapterTitleRule(src)||!readable(html))return ''
  for(const url of chapterUrls(chapter)){
    const hit=cacheGet<CachedChapter>(contentKey(src,url,nextChapterUrls))
    if(hit&&typeof hit==='object'&&!hit.polluted&&hit.html===html&&readable(hit.html)){
      const title=validChapterTitle(hit.title)
      if(title&&!pollutedBookText(title))return title
    }
  }
  return ''
}

export async function chapterContent(src: BookSource, chapter: Chapter, opts?: BookFetchOptions) {
  throwIfAborted(opts?.signal)
  if(!isReadableChapter(chapter))throw Error('分卷标题或空地址不是可阅读章节')
  if((chapter.mediaKind??sourceMediaKind(src))!=='text')throw Error('该章节不是文字正文，请使用对应媒体浏览器')
  // 主地址为空时只会缓存备用正文。回看时直接复用，避免重复等待无效地址。
  if (chapter.alternate && !opts?.fresh) {
    const hit = cachedChapterHtml(cacheGet<unknown>(contentKey(src, chapter.url,opts?.nextChapterUrls))) ??
      cachedChapterHtml(cacheGet<unknown>(contentKey(src, chapter.alternate,opts?.nextChapterUrls)))
    if (hit) return hit
  }
  return loadChapter(chapter, url => content(src, url, {...opts,bookUrl:chapter.bookUrl,chapter}), opts?.signal)
}

/** Resolve a rule only for the explicitly selected media chapter. */
async function chapterMediaValue(src:BookSource,chapter:Chapter,opts:BookFetchOptions|undefined,multiple:boolean):Promise<string>{
  throwIfAborted(opts?.signal)
  const ctx=ctxOf(src,{...opts,bookUrl:chapter.bookUrl})
  ctx.chapter={values:{},title:chapter.name,index:chapter.index}
  const rule=src.ruleContent?.content
  let value=chapter.url
  if(rule){
    const direct=decodeLegadoDataAddress(chapter.url)
    const payload=direct!==null?direct:await bookPage(src,chapter.url,await resolveHeaders(src,opts?.signal),opts?.signal,opts?.fresh)
    let root:any=payload
    if(direct===null){
      if(looksLikeJson(payload)){try{root=JSON.parse(payload)}catch{throw Error('媒体章节响应格式无效')}}
      else root=new DOMParser().parseFromString(payload,'text/html')
    }
    value=await pick(ctx,root,rule,chapter.url,multiple)
  }
  throwIfAborted(opts?.signal)
  return value.trim()
}

/** Strict direct public image pages; return metadata only, no image bytes or
 * cached media URLs. The reader fetches visible pages anonymously. */
export async function chapterImageResources(src:BookSource,chapter:Chapter,opts?:BookFetchOptions):Promise<{kind:'image';urls:string[]}>{
  throwIfAborted(opts?.signal)
  if((chapter.mediaKind??sourceMediaKind(src))!=='image')throw Error('该章节不是已识别的图片类型')
  if(chapter.isVip||chapter.isPay||chapter.isVolume)throw Error('会员、付费或分卷章节暂不支持直接阅读')
  return {kind:'image',urls:publicImagePages(await chapterMediaValue(src,chapter,opts,true))}
}
