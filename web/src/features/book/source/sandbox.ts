// 小说书源 JS 沙箱宿主。书源代码只在隐藏的 sandbox iframe 内创建的独立 Worker 中执行：
// iframe 不开启 allow-same-origin，处在不透明源里；父页面不向它暴露 Cookie、DOM 或后台接口，
// 只通过 postMessage 传入规则代码、result、baseUrl 和受控的源状态，并接收字符串结果。
// 规则里的 java.* 网络调用不会真的从沙箱发请求：沙箱把缺的请求报回来，由宿主走签名代理取回后重放。

import { versionedAssetUrl } from '@/lib/assets'
import { abortError, throwIfAborted } from '@/lib/abort'
import { selectLocal, selectionKey, validateSelection, type SelectionRequest, type SelectionResult } from './legadoSelection'

const SANDBOX_URL = versionedAssetUrl('/workers/book-source-sandbox.html')
const SANDBOX_FLAG = 'moe-book-source-sandbox'
const READY_TIMEOUT = 5_000
const EVAL_TIMEOUT = 5_000
const MAX_NET_ROUNDS = 8
const MAX_NET_REQUESTS = 32
const MAX_SELECT_REQUESTS=16
const MAX_SELECT_BYTES=512*1024

export interface SandboxNetRequest {
  url: string
  method: "GET" | "POST"
  body: string
  headers: Record<string, string>
}

export interface SandboxNetResponse {
  status: number
  body: string
  headers?: Record<string,string>
  /** Host-only summary. boundedNetResponse strips it before replay. */
  failure?: Error
}

// Only public response metadata. Never send Set-Cookie, Location, authorization
// or arbitrary upstream headers into the rule sandbox.
function boundedNetResponse(raw: SandboxNetResponse): SandboxNetResponse {
  const headers:Record<string,string>={}
  for(const [key,value] of Object.entries(raw.headers??{})){
    const name=key.toLowerCase()
    if(typeof value!=='string'||value.length>256||/[\x00-\x1f\x7f]/.test(value))continue
    if(name==='content-type'){
      const mime=value.match(/^([a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+)(?:\s*;\s*charset\s*=\s*(?:"([a-z0-9._-]+)"|([a-z0-9._-]+)))?\s*$/i)
      if(mime){const charset=mime[2]||mime[3];headers[name]=mime[1]+(charset?'; charset='+charset:'')}
    }else if(name==='retry-after'&&(/^[0-9]{1,10}$/.test(value)||/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(value)))headers[name]=value
  }
  return {status:Number.isInteger(raw.status)&&raw.status>=100&&raw.status<=599?raw.status:0,body:typeof raw.body==='string'?raw.body:'',headers}
}

export interface SandboxBookMetadata { name?: string; author?: string; abstract?: string }
export interface SandboxBookState { type: number; values: Record<string,string>; metadata?: SandboxBookMetadata }
export interface SandboxChapterState { values: Record<string,string>; title?: string; index?: number }
function boundedMetadata(raw: unknown): SandboxBookMetadata {
  const out: SandboxBookMetadata = {}
  if(!raw || typeof raw !== 'object')return out
  const record=raw as Record<string,unknown>
  for(const key of ['name','author','abstract'] as const){
    const value=record[key]
    if(typeof value==='string')out[key]=value.slice(0,key==='abstract'?4096:512)
  }
  return out
}
function boundedChapter(raw: SandboxChapterState | undefined): SandboxChapterState | undefined {
  if(!raw)return
  return {values:boundedValues(raw.values),title:typeof raw.title==='string'?raw.title.slice(0,512):'',
    index:typeof raw.index==='number'&&Number.isSafeInteger(raw.index)&&raw.index>=0?raw.index:undefined}
}
export function validRuleVariable(key:string) {
  return /^[\p{L}\p{N}_.-]{1,64}$/u.test(key) && !/^(?:__proto__|prototype|constructor)$/i.test(key)
    && !/password|cookie|token|auth|credential|secret|密码|密钥|凭据|令牌/i.test(key)
}
function boundedValues(raw: unknown): Record<string,string> {
  const out: Record<string,string> = Object.create(null)
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return out
  for(const [k,v] of Object.entries(raw).slice(0,64)) {
    if(!validRuleVariable(k)||typeof v!=='string'||v.length>2048)continue
    out[k]=v
  }
  return out
}
function boundedBook(raw: unknown): SandboxBookState | undefined {
  if(!raw||typeof raw!=='object')return
  const o=raw as Partial<SandboxBookState>
  if(typeof o.type!=='number'||!Number.isSafeInteger(o.type)||o.type < -1||o.type>255)return
  return {type:o.type,values:boundedValues(o.values),metadata:boundedMetadata(o.metadata)}
}
/** Volatile per-source cache; never backed by KV, IndexedDB or browser storage. */
interface RuleCacheEntry { encoded: string; expiresAt: number }
type RuleCache = Record<string, RuleCacheEntry>
const RULE_CACHE_ENTRIES = 32
const RULE_CACHE_VALUE_LIMIT = 8192
const RULE_CACHE_TOTAL = 64 * 1024
const RULE_CACHE_TTL = 10 * 60 * 1000
function validCacheKey(key: string): boolean {
  if(!/^(?:text|mem):/.test(key))return false
  const name=key.slice(key.indexOf(':')+1)
  return !!name && name.length<=128 && !/[\x00-\x1f\x7f]/.test(name) &&
    !/^(?:__proto__|prototype|constructor)$/i.test(name) &&
    !/password|cookie|token|auth|credential|secret|session|device|account|login|登录|密码|令牌|验证码|设备|账号|凭据/i.test(name)
}
function boundedCache(raw: unknown, now: number): RuleCache {
  const out:RuleCache=Object.create(null)
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return out
  let size=0,count=0
  const encoder=new TextEncoder()
  for(const [key,value] of Object.entries(raw).slice(0,RULE_CACHE_ENTRIES*4)){
    if(count>=RULE_CACHE_ENTRIES)break
    if(!validCacheKey(key)||!value||typeof value!=='object')continue
    const {encoded,expiresAt}=value as Partial<RuleCacheEntry>
    if(typeof encoded!=='string'||encoded.length>RULE_CACHE_VALUE_LIMIT||
      typeof expiresAt!=='number'||!Number.isSafeInteger(expiresAt)||expiresAt<=now||expiresAt>now+RULE_CACHE_TTL)continue
    try {
      const parsed=JSON.parse(encoded)
      if(key.startsWith('text:')&&typeof parsed!=='string')continue
    } catch {continue}
    const bytes=encoder.encode(encoded).length
    const entrySize=bytes+encoder.encode(key).length
    if(bytes>RULE_CACHE_VALUE_LIMIT||size+entrySize>RULE_CACHE_TOTAL)continue
    out[key]={encoded,expiresAt};size+=entrySize;count++
  }
  return out
}
function sameEntry(a:RuleCacheEntry|undefined,b:RuleCacheEntry|undefined):boolean {
  return a?.encoded===b?.encoded&&a?.expiresAt===b?.expiresAt
}
/** Merge only this evaluation's actual changes, avoiding stale snapshots
 * erasing unrelated keys written by a concurrent evaluation. */
function commitCache(current:RuleCache|undefined, before:RuleCache, after:RuleCache, now:number):RuleCache {
  const live=boundedCache(current,now)
  for(const key of Object.keys(before)){
    if(!after[key]&&sameEntry(live[key],before[key]))delete live[key]
  }
  for(const [key,entry] of Object.entries(after)){
    if(!sameEntry(entry,before[key]))live[key]=entry
  }
  return boundedCache(live,now)
}

export interface SandboxState {
  variable: string
  sourceValues?: Record<string,string>
  ruleCache?: RuleCache
}

export interface EvalOptions {
  nextChapterUrl?: string
  /** 书源自带的 jsLib，在每条规则执行前注入同一作用域 */
  lib?: string
  state?: SandboxState
  net?: (req: SandboxNetRequest, signal?: AbortSignal) => Promise<SandboxNetResponse>
  signal?: AbortSignal
  /** 书源地址与原始 header，供 source.getKey() / source.header 使用 */
  sourceKey?: string
  sourceName?: string
  sourceHeader?: string
  /** 目录 JS 规则拿到的轻量元素树，存在时沙箱里的 result 是元素数组 */
  elements?: unknown
  jsonValue?: unknown
  book?: SandboxBookState
  chapter?: SandboxChapterState
}

interface SandboxMessage {
  flag?: unknown
  kind?: unknown
  id?: unknown
  ok?: unknown
  value?: unknown
  error?: unknown
  missing?: unknown
  selectionMissing?: unknown
  variable?: unknown
  sourceValues?: unknown
  ruleCache?: unknown
  book?: unknown
  chapter?: unknown
}

interface RawResult {
  value: string
  missing: SandboxNetRequest[]
  selectionMissing: SelectionRequest[]
  variable?: string
  sourceValues?: Record<string,string>
  ruleCache?: unknown
  book?: SandboxBookState
  chapter?: SandboxChapterState
}

interface PendingEval {
  resolve: (value: RawResult) => void
  reject: (error: Error) => void
  timer: number
}

let frame: HTMLIFrameElement | null = null
let readyPromise: Promise<void> | null = null
let readyResolve: (() => void) | null = null
let readyReject: ((error: Error) => void) | null = null
let readyTimer = 0
let ready = false
let seq = 0
let listenerBound = false
const pending = new Map<number, PendingEval>()

function isSandboxMessage(data: unknown): data is SandboxMessage {
  if (!data || typeof data !== 'object') return false
  const d = data as Record<string, unknown>
  return d.flag === SANDBOX_FLAG && typeof d.kind === 'string'
}

function teardown(error: Error): void {
  const old = frame
  frame = null
  ready = false
  if (readyTimer) {
    window.clearTimeout(readyTimer)
    readyTimer = 0
  }
  const rejectReady = readyReject
  readyResolve = null
  readyReject = null
  readyPromise = null
  if (old) old.remove()
  if (rejectReady) rejectReady(error)
  if (pending.size) {
    const waiting = [...pending.values()]
    pending.clear()
    for (const p of waiting) {
      window.clearTimeout(p.timer)
      p.reject(error)
    }
  }
}

function parseMissing(raw: unknown): SandboxNetRequest[] {
  if (!Array.isArray(raw)) return []
  const out: SandboxNetRequest[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const o = item as Record<string, unknown>
    if (typeof o.url !== 'string' || !o.url) continue
    const headers: Record<string, string> = {}
    if (o.headers && typeof o.headers === 'object') {
      for (const [k, v] of Object.entries(o.headers as Record<string, unknown>)) {
        headers[String(k)] = String(v ?? '')
      }
    }
    const method=String(o.method??'GET').toUpperCase()
    if(method!=='GET'&&method!=='POST')throw new Error('书源请求方法暂不支持，仅允许 GET 和 POST')
    out.push({
      url: o.url,
      method,
      body: typeof o.body === 'string' ? o.body : '',
      headers,
    })
  }
  return out
}

export function netKey(req: SandboxNetRequest): string {
  const headers = Object.keys(req.headers)
    .sort()
    .map((k) => [k.toLowerCase(), String(req.headers[k] ?? '')])
  return JSON.stringify([req.method, req.url, req.body || '', headers])
}

function onWindowMessage(event: MessageEvent): void {
  if (!frame || event.source !== frame.contentWindow) return
  const data = event.data
  if (!isSandboxMessage(data)) return

  if (data.kind === 'ready') {
    if (ready) return
    ready = true
    if (readyTimer) {
      window.clearTimeout(readyTimer)
      readyTimer = 0
    }
    const resolveReady = readyResolve
    readyResolve = null
    readyReject = null
    resolveReady?.()
    return
  }

  if (data.kind === 'fatal') {
    teardown(new Error(typeof data.error === 'string' && data.error ? data.error : '书源执行环境异常'))
    return
  }

  if (data.kind !== 'result') return
  const id = Number(data.id)
  const p = pending.get(id)
  if (!p) return
  pending.delete(id)
  window.clearTimeout(p.timer)
  if (data.ok === true) {
    let missing:SandboxNetRequest[],selectionMissing:SelectionRequest[]
    try{
      missing=parseMissing(data.missing)
      const raw=data.selectionMissing
      if(raw!==undefined&&(!Array.isArray(raw)||raw.length>MAX_SELECT_REQUESTS))throw Error('书源选择器请求超出预算')
      selectionMissing=Array.isArray(raw)?raw.map(validateSelection):[]
    }catch(e){p.reject(e instanceof Error?e:new Error('书源请求格式无效'));return}
    p.resolve({
      value: typeof data.value === 'string' ? data.value : String(data.value ?? ''),
      missing,selectionMissing,
      variable: typeof data.variable === 'string' ? data.variable : undefined,
      sourceValues: data.sourceValues === undefined ? undefined : boundedValues(data.sourceValues),
      ruleCache:data.ruleCache,
      book: boundedBook(data.book),
      chapter: data.chapter && typeof data.chapter === 'object' ? {values:boundedValues((data.chapter as SandboxChapterState).values)} : undefined,
    })
  } else {
    p.reject(new Error(typeof data.error === 'string' && data.error ? data.error : '书源规则执行失败'))
  }
}

function ensureMessageListener(): void {
  if (listenerBound) return
  listenerBound = true
  window.addEventListener('message', onWindowMessage)
}

function createFrame(): Promise<void> {
  ensureMessageListener()
  const f = document.createElement('iframe')
  f.setAttribute('sandbox', 'allow-scripts')
  f.setAttribute('aria-hidden', 'true')
  f.setAttribute('title', 'book source sandbox')
  f.tabIndex = -1
  f.referrerPolicy = 'no-referrer'
  f.style.cssText =
    'position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;border:0;opacity:0;pointer-events:none'
  frame = f
  ready = false
  readyPromise = new Promise<void>((resolve, reject) => {
    readyResolve = resolve
    readyReject = reject
  })
  readyTimer = window.setTimeout(() => {
    if (frame !== f) return
    teardown(new Error('书源执行环境启动超时'))
  }, READY_TIMEOUT)
  f.src = SANDBOX_URL
  document.body.appendChild(f)
  return readyPromise
}

function ensureFrame(): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !document.body) {
    return Promise.reject(new Error('当前环境无法运行书源规则'))
  }
  if (frame && readyPromise) return readyPromise
  return createFrame()
}

async function evalOnceWithDetails(
  payload: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<RawResult> {
  if (signal?.aborted) throw abortError()
  const target = frame?.contentWindow
  if (!target) throw new Error('书源执行环境未就绪')
  return new Promise<RawResult>((resolve, reject) => {
    const id = ++seq
    const timer = window.setTimeout(() => {
      if (!pending.has(id)) return
      teardown(new Error('书源规则执行超时'))
    }, EVAL_TIMEOUT)
    let onAbort: (() => void) | null = null
    const entry: PendingEval = {
      resolve: (v) => {
        if (onAbort && signal) signal.removeEventListener('abort', onAbort)
        resolve(v)
      },
      reject: (e) => {
        if (onAbort && signal) signal.removeEventListener('abort', onAbort)
        reject(e)
      },
      timer,
    }
    if (signal) {
      onAbort = () => {
        const p = pending.get(id)
        if (!p) return
        pending.delete(id)
        window.clearTimeout(timer)
        p.reject(abortError())
      }
      if (signal.aborted) {
        window.clearTimeout(timer)
        reject(abortError())
        return
      }
      signal.addEventListener('abort', onAbort, { once: true })
    }
    pending.set(id, entry)
    try {
      target.postMessage({ ...payload, flag: SANDBOX_FLAG, kind: 'eval', id }, '*')
    } catch (e) {
      const p = pending.get(id)
      if (p) {
        pending.delete(id)
        window.clearTimeout(timer)
        p.reject(e instanceof Error ? e : new Error('书源规则发送失败'))
      }
    }
  })
}

/** 在隔离沙箱里执行一段书源 JS，只传 result / baseUrl 和书源上下文，只拿回字符串结果 */
export async function evalBookSourceJs(
  code: string,
  result: string,
  baseUrl: string,
  options?: EvalOptions,
): Promise<string> {
  if (!code) return ''
  const signal = options?.signal
  throwIfAborted(signal)
  await ensureFrame()
  throwIfAborted(signal)
  const state: SandboxState = options?.state ?? { variable: '' }
  const lib = String(options?.lib ?? '')
  if (/^\s*(?:https?:\/\/|\{\s*["'][^"']+["']\s*:\s*["']https?:\/\/)/i.test(lib))
    throw Error('原生能力缺失，网页书源不加载远程公共脚本')
  const netCache: Record<string, SandboxNetResponse> = {}
  const selectionCache:Record<string,SelectionResult>=Object.create(null)
  // Replay is a provisional computation: publish source/book/chapter state only
  // after no network dependencies remain. A dynamic second POST is unsafe;
  // never retry a distinct side-effecting request across replay rounds.
  const initial = { variable: state.variable, sourceValues: boundedValues(state.sourceValues) }
  const cacheClock=Date.now()
  const ruleCache=boundedCache(state.ruleCache,cacheClock)
  const book = boundedBook(options?.book)
  const chapter = boundedChapter(options?.chapter)
  let fetched = 0,netRounds=0,selected=0,selectionBytes=0
  let lastFailure: { error:Error; body:string } | undefined
  let postKey = ''
  // Preserve the original network replay budget; local pure selectors get
  // their own bounded rounds, never relaxing network or POST restrictions.
  for (let round = 0; round < MAX_NET_ROUNDS+MAX_SELECT_REQUESTS; round++) {
    throwIfAborted(signal)
    const outcome = await evalOnceWithDetails(
      {
        code: String(code),
        result: String(result ?? ''),
        baseUrl: String(baseUrl ?? ''),
        lib,
        ...initial,
        book, chapter, ruleCache, cacheClock,
        nextChapterUrl:options?.nextChapterUrl?.slice(0,4096),
        ...(options?.jsonValue !== undefined ? {jsonValue:options.jsonValue} : {}),
        net: netCache,selectionCache,
        sourceKey: String(options?.sourceKey ?? ''),
        sourceName: String(options?.sourceName ?? '').slice(0,512),
        sourceHeader: String(options?.sourceHeader ?? ''),
        ...(options?.elements !== undefined ? { elements: options.elements } : {}),
      },
      signal,
    )
    const missing = outcome.missing.filter(req => !Object.prototype.hasOwnProperty.call(netCache, netKey(req)))
    const queries=outcome.selectionMissing.filter(req=>!Object.prototype.hasOwnProperty.call(selectionCache,selectionKey(req)))
    const pendingReads=missing.filter(req=>req.method==='GET')
    if(queries.length&&!pendingReads.length){
      // Resolve pure dependencies before any possible write. Missing reads
      // come first because selector input may be derived from their bodies.
      for(const req of queries){
        throwIfAborted(signal)
        const key=selectionKey(req)
        if(Object.prototype.hasOwnProperty.call(selectionCache,key))continue
        if(selected>=MAX_SELECT_REQUESTS)throw Error('书源 JS 选择器请求超出总预算')
        const encoder=new TextEncoder()
        selectionBytes+=encoder.encode(key).length
        if(selectionBytes>MAX_SELECT_BYTES)throw Error('书源 JS 选择器数据超出总预算')
        const result=selectLocal(req)
        selectionBytes+=encoder.encode(JSON.stringify(result)).length
        if(selectionBytes>MAX_SELECT_BYTES)throw Error('书源 JS 选择器数据超出总预算')
        throwIfAborted(signal)
        selected++;selectionCache[key]=result
      }
      continue
    }
    if (!missing.length) {
      throwIfAborted(signal)
      // A script can recover from a failed request by returning a fallback.
      // Otherwise keep the HTTP failure distinct from an empty selector.
      if (lastFailure && (!outcome.value.trim() || outcome.value===lastFailure.body)) throw lastFailure.error
      if (outcome.variable !== undefined) state.variable = outcome.variable.slice(0,8192)
      if(outcome.sourceValues!==undefined)state.sourceValues=outcome.sourceValues
      if(outcome.ruleCache!==undefined){
        const next=boundedCache(outcome.ruleCache,cacheClock)
        state.ruleCache=commitCache(state.ruleCache,ruleCache,next,Date.now())
      }
      if(options?.book&&outcome.book){options.book.type=outcome.book.type;options.book.values=outcome.book.values}
      if(options?.chapter&&outcome.chapter)options.chapter.values=outcome.chapter.values
      return outcome.value
    }
    if(++netRounds>=MAX_NET_ROUNDS)throw new Error('书源规则网络重放未收敛')
    if(!options?.net)throw new Error('书源规则需要网络，但此处不支持网络访问')
    // Do not send a speculative POST assembled from an unresolved read or
    // selector. Re-evaluation decides whether the write is still necessary.
    for (const req of pendingReads.length?pendingReads:missing) {
      throwIfAborted(signal)
      const key=netKey(req)
      if(Object.prototype.hasOwnProperty.call(netCache,key))continue
      if(fetched >= MAX_NET_REQUESTS)throw new Error('书源规则请求超出总预算')
      if(req.method==='POST'){
        if(postKey&&postKey!==key)throw new Error('书源规则需要多个不同的 POST，安全重放暂不支持')
        postKey=key
      }
      fetched++
      const response=await options.net(req,signal)
      lastFailure=response.failure ? {error:response.failure,body:response.body} : undefined
      netCache[key]=boundedNetResponse(response)
    }
  }
  throw new Error('书源规则重放未收敛')
}
