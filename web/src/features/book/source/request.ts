// 请求参数、代理网络、沙箱网络桥及搜索直达页共享。缓存仅属于当前会话。
import { type SharedEntry, runShared, throwIfAborted, raceAbort, isAbortError, abortError } from '@/lib/abort'
import { evalBookSourceJs, type SandboxNetRequest, type SandboxNetResponse } from './sandbox'
import { decodeLegadoDataAddress, isLegadoDataAddress } from './legadoAddress'
import { runtimeOf, type RuleCtx } from './sigmaRuleContext'
import { budgeted, requestLane, RequestLimit } from '@/lib/requestBudget'
import type { BookSource } from './types'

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
  const isolated=requestLane(signal)
  const cachedKey = !isolated && keyCache.get(cacheKey)
  if (cachedKey && cachedKey.exp > Date.now()) return cachedKey.key

  const sign = (sharedSignal:AbortSignal) => budgeted(sharedSignal, async () => {
    const body: Record<string, unknown> = { base: url, referer: validReferer }
    if (sourceId != null) body.sourceId = sourceId
    if (sourceKey) body.sourceKey = sourceKey
    const r = await fetch('/api/read/sign', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: sharedSignal,
    })
    if (isolated && !r.ok) throw new Error('签名失败 HTTP ' + r.status)
    const d = await r.json()
    if (!r.ok) throw new Error(d.error || '申请转发密钥失败')
    if(!isolated){
      if(keyCache.size>=128){const first=keyCache.keys().next().value;if(first!==undefined)keyCache.delete(first)}
      keyCache.set(cacheKey, { key: d.key, exp: Date.now() + (d.ttl - 60) * 1000 })
    }
    return String(d.key)
  })
  if(signal && isolated) return sign(signal)
  return runShared(keyPending,cacheKey,sign,signal)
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

export async function getText(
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
  charset?: 'gbk'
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
export async function resolveHeaders(src: BookSource, signal?: AbortSignal): Promise<Record<string, string>> {
  throwIfAborted(signal)
  const raw = String(src.header ?? '').trim()
  if (!raw) return {}
  if (/^@webjs:/i.test(raw)) throw Error('原生能力缺失，网页书源不支持 WebView 请求头')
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
      sourceKey:src.bookSourceUrl,
      sourceName:src.bookSourceName ?? src.name,
      signal,
    })
      .then((text) => parseHeaderJson(text))
      .catch((e) => {
        if (isAbortError(e) || String(e).includes('原生能力缺失')) {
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
export function splitUrlOptions(tpl: string): { url: string; opts: ReqOptions } {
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
      ...(/^gb(?:k|2312)$/i.test(String(o.charset ?? '').trim()) ? { charset:'gbk' as const } : {}),
      body: o?.body != null ? String(o.body) : undefined,
      headers,
    },
  }
}

const getPending = new Map<string, SharedEntry>()

export async function requestRaw(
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
  if (fresh || requestLane(signal)) headers['x-moe-nocache'] = '1'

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
    return budgeted(runSignal,async()=>{
      const r = await fetch(`/proxy/fetch?k=${encodeURIComponent(key)}&u=${encodeURIComponent(url)}`, init)
      const text = await decodeBody(r)
      return { status: r.status, text, polluted: r.headers.get('x-moe-polluted') === '1',failureOrigin:r.headers.get('x-moe-response-origin')??undefined,responseHeaders:{'content-type':r.headers.get('content-type')??'','retry-after':r.headers.get('retry-after')??''} }
    })
  }

  if (dedupeKey && !requestLane(signal)) {
    return runShared(getPending, dedupeKey, (sharedSignal) => run(sharedSignal), signal)
  }
  return run(signal)
}

/** 源站请求一律走本站转发；书源自己的头用 x-proxy-* 前缀带过去，由代理白名单校验 */
export async function request(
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

export function errorFromBody(status: number, text: string, origin?: string): Error {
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
export async function bridgeNet(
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
    const failure=res.status>=400 ? errorFromBody(res.status,'',res.failureOrigin) : undefined
    return { status: res.status, body: res.text, headers:res.responseHeaders, failure }
  } catch (e) {
    if (isAbortError(e) || runSignal?.aborted) throw abortError()
    if (e instanceof RequestLimit || /原生能力缺失/.test(String(e))) throw e
    return { status: 0, body: '', failure:Error('书源网络请求失败') }
  }
}

export function safeCover(raw: string): string {
  try { const u=new URL(raw); return /^https?:$/.test(u.protocol)&&!u.username&&!u.password?u.href:'' } catch { return '' }
}

export function abs(u: string, base: string): string {
  if (!u) return ''
  if(u.startsWith('data:'))return isLegadoDataAddress(u)?u:''
  try {
    return new URL(u, base).toString()
  } catch {
    return u
  }
}

export function fillUrl(tpl: string | undefined, key: string, page: number, encode:(key:string)=>string = encodeURIComponent): string {
  const encoded = encode(key)
  return String(tpl || '')
    .replace(
      /\{\{\s*java\.(?:encodeURIComponent|encodeURI)\(\s*(?:key|keyword|searchKey)\s*\)\s*\}\}/g,
      encoded,
    )
    .replace(/\{\{\s*(key|keyword|searchKey)\s*\}\}/g, encoded)
    .replace(/\{\{\s*page\s*\}\}/g, String(page))
    .replace(/([?&=\/])\{key\}(?=[&#/]|$)/g, '$1' + encoded)
}

export const HAS_KEY_SLOT = /\{\{\s*(?:java\.(?:encodeURIComponent|encodeURI)\(\s*)?(?:key|keyword|searchKey)\s*\)?\s*\}\}/

// 同一书源仅暂存最近的一份直达页，供随后点击的详情和目录共享。
const directPages = new WeakMap<BookSource, { url: string; text: string; expires: number }>()

export function rememberDirectPage(src: BookSource, url: string, text: string) {
  directPages.delete(src)
  if (text.length <= 512_000) directPages.set(src, { url, text, expires: Date.now() + 60_000 })
}

export function bookPage(src: BookSource, url: string, headers: Record<string, string>, signal?: AbortSignal, fresh = false) {
  throwIfAborted(signal)
  const hit = directPages.get(src)
  if (hit && (fresh || hit.expires <= Date.now())) directPages.delete(src)
  else if (hit?.url === url) return Promise.resolve(hit.text)
  return getText(url, src.bookSourceUrl, headers, src.sourceId, src.bookSourceUrl, signal, fresh)
}
