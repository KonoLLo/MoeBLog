// 书源在 Web Worker 里执行，页面只发消息。HTML 解析用 linkedom，Worker 里没有 DOMParser。
import { versionedAssetUrl } from '@/lib/assets'
import { abortError, isAbortError, onAbort, raceAbort, runShared, throwIfAborted, type SharedEntry } from '@/lib/abort'
import { acquireImageSlot } from '@/lib/imageQueue'
import { cacheDelete, cached, TTL } from '@/lib/sessionCache'

export interface WorkerSource {
  key: string
  script: string
  /** 服务端已保存 token 时，Worker 只注入占位符，真实值由代理注入 */
  hasToken?: boolean
  settings?: Record<string,string|number|boolean>
  hasCookie?: boolean
  /** Explicit ordinary/public metadata, used for static category presets and neutral search options. */
  publicCategoryPresets?: true
}

export interface LoginResult {
  savedToken: boolean
  savedCookie: boolean
  dataKeys?: string[]
}

export interface PublicSearchGroup {
  label: string
  type: 'select' | 'multi-select' | 'dropdown'
  choices: {value:string;label:string}[]
  value: string | null
}

export interface LoadedSource {
  configuredKey?: string
  key: string
  name: string
  version: string
  tagSuggestions?: true
  publicSearchOptions?: PublicSearchGroup[]
  settings?: Array<{
    key: string
    title: string
    value: string | number | boolean
    options: Array<{ value: string | number | boolean; text: string }>
  }>
}

export interface Comic {
  id: string
  title: string
  chapters?: unknown
  thumbnails?: unknown
  subTitle?: string
  cover?: string
  tags?: string[] | Record<string, string[]> | Map<string,string[]>
  recommend?: Comic[]
  description?: string
}

export interface Chapter {
  id: string
  title: string
  url?: string
  group?: string
  single?: boolean
}

class VeneraImageConfigFailure extends Error {
  constructor(){super('图片加载配置失败，请点击重试。')}
}
export const isVeneraImageConfigFailure=(error:unknown)=>error instanceof VeneraImageConfigFailure

let worker: Worker | null = null
let seq = 0
let workerReady = false
let lastSources: WorkerSource[] | null = null
let lastSourcesSig = ''
let sourceRevision = 0
let lastLoadResult: LoadedSourcesResult | null = null
let reloadPromise: Promise<unknown> | null = null

export interface LoadedSourcesResult {
  loaded: LoadedSource[]
  failed: { key: string; error: string }[]
  loginErrors?: { key: string; error: string }[]
}

interface PendingCall {
  resolve: (v: any) => void
  reject: (e: Error) => void
  timer: number
  cleanup: () => void
  progress?: (source: LoadedSource) => void
}

const pending = new Map<number, PendingCall>()
const rawPending = new Map<string, SharedEntry>()

const LOAD_TIMEOUT = 45_000
const LOGIN_TIMEOUT = 45_000
const CALL_TIMEOUT = 25_000
const IMAGE_TIMEOUT = 45_000

function failWorker(message: string) {
  const old = worker
  worker = null
  workerReady = false
  if (old) {
    try {
      old.terminate()
    } catch {
      /* 已经终止 */
    }
  }
  for (const p of pending.values()) {
    window.clearTimeout(p.timer)
    p.cleanup()
    p.reject(new Error(message))
  }
  pending.clear()
}

function ensureWorker(): Worker {
  if (worker) return worker
  const w = new Worker(versionedAssetUrl('/workers/venera-worker.js'), { type: 'module' })
  w.onmessage = (e) => {
    if (worker !== w) return
    const p = pending.get(e.data?.id)
    if (!p) return
    if (e.data.progress) { p.progress?.(e.data.progress); return }
    pending.delete(e.data.id)
    window.clearTimeout(p.timer)
    p.cleanup()
    if (e.data.ok) p.resolve(e.data)
    else p.reject(e.data.errorCode==='IMAGE_CONFIG_FAILED'?new VeneraImageConfigFailure():new Error(e.data.error || '书源执行失败'))
  }
  w.onerror = (e) => {
    if (worker === w) failWorker(e.message || '书源 Worker 崩了')
  }
  w.onmessageerror = () => {
    if (worker === w) failWorker('书源 Worker 消息解析失败')
  }
  worker = w
  return w
}

function cancelWorkerCall(id: number) {
  if (!worker) return
  try {
    worker.postMessage({ cmd: 'cancel', targetId: id })
  } catch {
    /* Worker 已经不可用 */
  }
}

function checkWorkerAlive(w: Worker, timeoutMs = 4000): Promise<void> {
  return new Promise((resolve, reject) => {
    const id = ++seq
    let done = false
    const cleanup = () => {
      window.clearTimeout(timer)
      w.removeEventListener('message', onMessage)
    }
    const timer = window.setTimeout(() => {
      if (done) return
      done = true
      cleanup()
      reject(new Error('Worker 无响应'))
    }, timeoutMs)
    const onMessage = (e: MessageEvent) => {
      if (done || e.data?.id !== id) return
      done = true
      cleanup()
      if (e.data?.ok) resolve()
      else reject(new Error('Worker 无响应'))
    }
    w.addEventListener('message', onMessage)
    try {
      w.postMessage({ cmd: 'ping', id })
    } catch (e) {
      done = true
      cleanup()
      reject(e instanceof Error ? e : new Error('Worker 无响应'))
    }
  })
}

function postRaw<T>(
  msg: Record<string, unknown>,
  timeoutMs: number,
  timeoutMessage: string,
  signal?: AbortSignal,
  progress?: (source: LoadedSource) => void,
): Promise<T> {
  if (signal?.aborted) return Promise.reject(abortError())
  let w: Worker
  try {
    w = ensureWorker()
  } catch (e) {
    return Promise.reject(e instanceof Error ? e : new Error('书源 Worker 启动失败'))
  }
  return new Promise<T>((resolve, reject) => {
    const id = ++seq
    let removeAbort: () => void = () => undefined
    const timer = window.setTimeout(() => {
      const p = pending.get(id)
      if (!p) return
      pending.delete(id)
      p.cleanup()
      cancelWorkerCall(id)
      p.reject(new Error(timeoutMessage))
      // 单个请求慢只取消它；只有 Worker 真的卡死（ping 也不回）才整体重启，
      // 避免预取下一话超时把正在加载的正文图片一起打断。
      void checkWorkerAlive(w).catch(() => {
        if (worker === w) failWorker('书源 Worker 超时已重启，请重试')
      })
    }, timeoutMs)
    const cleanup = () => {
      removeAbort()
    }
    pending.set(id, { resolve, reject, timer, cleanup, progress })
    if (signal) {
      removeAbort = onAbort(signal, () => {
        const p = pending.get(id)
        if (!p) return
        pending.delete(id)
        window.clearTimeout(p.timer)
        p.cleanup()
        cancelWorkerCall(id)
        p.reject(abortError())
      })
    }
    if (!pending.has(id)) return
    try {
      w.postMessage({ ...msg, id })
    } catch (e) {
      const p = pending.get(id)
      if (p) {
        pending.delete(id)
        window.clearTimeout(p.timer)
        p.cleanup()
        reject(e instanceof Error ? e : new Error('书源 Worker 发送失败'))
      }
    }
  })
}

async function ensureLoaded(): Promise<void> {
  if (workerReady || !lastSources) return
  if (!reloadPromise) {
    const sources = lastSources
    reloadPromise = postRaw({ cmd: 'load', sources }, LOAD_TIMEOUT, '书源加载超时')
      .then(() => {
        if (lastSources === sources) workerReady = true
      })
      .finally(() => {
        reloadPromise = null
      })
  }
  await reloadPromise
}

async function send<T>(
  msg: Record<string, unknown>,
  timeoutMs: number,
  timeoutMessage: string,
  signal?: AbortSignal,
): Promise<T> {
  await raceAbort(ensureLoaded(), signal)
  throwIfAborted(signal)
  return postRaw<T>(msg, timeoutMs, timeoutMessage, signal)
}

export async function loadSources(input: WorkerSource[], signal?: AbortSignal, firstReady?: (source: LoadedSource) => void): Promise<LoadedSourcesResult> {
  throwIfAborted(signal)
  const sources = input
  const sig = sources
    .map((s) => `${s.key}\u0000${s.hasToken ? '1' : '0'}\u0000${s.hasCookie ? '1' : '0'}\u0000${JSON.stringify({settings:s.settings,categoryPresets:s.publicCategoryPresets===true})}\u0000${s.script}`)
    .join('\u0001')
  if (worker && workerReady && lastSources && lastSourcesSig === sig && lastLoadResult) {
    if (lastLoadResult.loaded[0]) firstReady?.(lastLoadResult.loaded[0])
    return lastLoadResult
  }
  lastSources = sources
  if (lastSourcesSig !== sig) sourceRevision += 1
  lastSourcesSig = sig
  lastLoadResult = null
  if (reloadPromise) {
    try {
      await raceAbort(reloadPromise, signal)
    } catch (e) {
      if (isAbortError(e) || signal?.aborted) throw abortError()
      /* 重启失败时直接往新 Worker 重新加载 */
    }
  }
  throwIfAborted(signal)
  workerReady = false
  const res = await postRaw<LoadedSourcesResult>(
    {
      cmd: 'load',
      sources,
      progress: !!firstReady,
    },
    LOAD_TIMEOUT,
    '书源加载超时',
    signal,
    (source) => {
      if (lastSources !== sources || signal?.aborted) return
      // 只允许已初始化的首源开始调用，不在后台加载过程中重启 Worker。
      workerReady = true
      firstReady?.(source)
    },
  ).catch((error: unknown) => {
    // A canceled/replaced progressive load is not a ready reader snapshot.
    if (lastSources === sources) {
      workerReady = false
      sourceRevision += 1
    }
    throw error
  })
  if (lastSources === sources && !signal?.aborted) {
    workerReady = true
    lastLoadResult = res
  }
  return res
}

/** 用源脚本的 account.login 登录一次，把换到的 Token/Cookie 交给服务端保存 */
export async function loginSource(
  sourceKey: string,
  script: string,
  account: string,
  password: string,
  saveUrl: string,
): Promise<LoginResult> {
  const res = await send<LoginResult>(
    { cmd: 'login', sourceKey, script, account, password, saveUrl },
    LOGIN_TIMEOUT,
    '登录超时',
  )
  return { savedToken: !!res.savedToken, savedCookie: !!res.savedCookie, dataKeys: res.dataKeys }
}

/** 这个源正文图 / 封面要不要走 Worker 图片管线（有 onImageLoad / onThumbnailLoad 的才要） */
export async function imagePipeline(
  sourceKey: string,
  signal?: AbortSignal,
): Promise<{ image: boolean; thumb: boolean }> {
  return cached(
    `comic:pipeline:${sourceRevision}:${sourceKey}`,
    TTL.static,
    async (sharedSignal) => {
      const res = await send<{ result: { image: boolean; thumb: boolean } }>(
        { cmd: 'call', sourceKey, method: '__imagePipeline', args: [] },
        CALL_TIMEOUT,
        '书源响应超时',
        sharedSignal,
      )
      if (typeof res.result?.image !== 'boolean' || typeof res.result?.thumb !== 'boolean') {
        throw new Error('无法确认漫画图片处理方式，请重试。')
      }
      return { image: res.result.image, thumb: res.result.thumb }
    },
    signal,
  )
}

/**
 * 按书源的 ImageLoadingConfig 拉一张图：带它的头、跑它的 onResponse 字节处理和 modifyImage 重组，
 * 返回处理完的字节。直连 <img> 做不到这些（漫蛙吧的图是加密的、禁漫天堂的图要重组）。
 */
export async function loadImage(
  sourceKey: string,
  url: string,
  comicId: string,
  epId: string | null,
  isThumb = false,
  signal?: AbortSignal,
  noCache = false,
): Promise<ArrayBuffer> {
  const res = await send<{ result: { buffer: ArrayBuffer } }>(
    {
      cmd: 'call',
      sourceKey,
      method: '__loadImage',
      args: [url, comicId, epId, isThumb, noCache],
    },
    IMAGE_TIMEOUT,
    '书源图片加载超时',
    signal,
  )
  return res.result.buffer
}

/** 队列化加载图片：限制同一时刻的 Worker 请求数，可见区优先 */
export function loadImageQueued(
  sourceKey: string,
  url: string,
  comicId: string,
  epId: string,
  isThumb = false,
  priority = 0,
  signal?: AbortSignal,
): { promise: Promise<ArrayBuffer>; cancel: () => void } {
  const ctrl = new AbortController()
  const removeParentAbort = onAbort(signal, () => ctrl.abort())
  const promise = acquireImageSlot(priority, ctrl.signal).then((release) => {
    const task = loadImage(sourceKey, url, comicId, epId, isThumb, ctrl.signal)
    return task.finally(() => {
      release()
      removeParentAbort()
    })
  })
  promise.catch(() => undefined)
  return {
    promise,
    cancel: () => {
      ctrl.abort()
      removeParentAbort()
    },
  }
}

/** 源站给的标题常带换行和成片制表符（wnacg 就是），压成单空格再交给界面 */
function cleanText(v: unknown): unknown {
  return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : v
}

const TEXT_KEYS = new Set(['title', 'subTitle'])

function cleanTitles(node: unknown, depth = 0): void {
  if (!node || typeof node !== 'object' || depth > 6) return
  if (Array.isArray(node)) {
    node.forEach((x) => cleanTitles(x, depth + 1))
    return
  }
  // 只动普通对象：Map、Date 这类结构化克隆过来的东西不碰
  const proto = Object.getPrototypeOf(node)
  if (proto !== Object.prototype && proto !== null) return
  const o = node as Record<string, unknown>
  if (typeof o.subtitle === 'string' && o.subTitle == null) o.subTitle = o.subtitle
  for (const k of Object.keys(o)) {
    if (TEXT_KEYS.has(k)) o[k] = cleanText(o[k])
    else cleanTitles(o[k], depth + 1)
  }
}

function hasComicContent(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false
  const v = value as { comics?: unknown; parts?: unknown }
  if (Array.isArray(v.comics)) return v.comics.length > 0
  if (Array.isArray(v.parts)) {
    return v.parts.some((p) => Array.isArray((p as { comics?: unknown })?.comics) && ((p as { comics: unknown[] }).comics.length > 0))
  }
  return false
}

function callTtl(method: string): number {
  if (method === '__tagTarget' || method === '__searchOptions' || method === '__imagePipeline' || method === '__explorePages' || method === '__categoryParts' || method === '__loadImage') {
    return TTL.static
  }
  if (method === 'search') return TTL.search
  if (method === '__loadExplore' || method === '__ranking' || method === '__categoryComics') return TTL.explore
  if (method === 'loadComicDetails' || method === 'loadEpisodes') return TTL.detail
  // loadImages 的地址可能带时效签名，不落缓存，只做并发去重
  if (method === 'loadImages') return 0
  return TTL.explore
}

export async function callSource<T>(
  sourceKey: string,
  method: string,
  args: unknown[] = [],
  referer?: string,
  signal?: AbortSignal,
  opts?: { fresh?: boolean; ttl?: number },
): Promise<T> {
  const key = `comic:call:${sourceRevision}:${sourceKey}:${method}:${JSON.stringify(args)}:${referer || ''}`
  if (opts?.fresh) cacheDelete(key)
  const ttl = opts?.ttl ?? callTtl(method)
  const run = async (sharedSignal: AbortSignal) => {
    const res = await send<{ result: T }>(
      { cmd: 'call', sourceKey, method, args, referer },
      CALL_TIMEOUT,
      '书源响应超时',
      sharedSignal,
    )
    cleanTitles(res.result)
    return res.result
  }
  if (ttl <= 0) {
    return runShared(rawPending, key, (sharedSignal) => run(sharedSignal), signal)
  }
  const shouldCache =
    method === '__loadExplore' || method === '__ranking' || method === '__categoryComics' || method === 'search'
      ? (v: T) => hasComicContent(v)
      : undefined
  return cached<T>(key, ttl, run, signal, shouldCache)
}

export { isAbortError }
