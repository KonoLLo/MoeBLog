// 书源在 Web Worker 里执行，页面只发消息。HTML 解析用 linkedom，Worker 里没有 DOMParser。
import { versionedAssetUrl } from '@/lib/assets'

export interface WorkerSource {
  key: string
  script: string
  /** 服务端已保存 token 时，Worker 只注入占位符，真实值由代理注入 */
  hasToken?: boolean
}

export interface LoginResult {
  savedToken: boolean
  savedCookie: boolean
  dataKeys?: string[]
}

export interface LoadedSource {
  key: string
  name: string
  version: string
}

export interface Comic {
  id: string
  title: string
  subTitle?: string
  cover?: string
  tags?: string[]
  description?: string
}

export interface Chapter {
  id: string
  title: string
  url?: string
}

let worker: Worker | null = null
let seq = 0
let workerReady = false
let lastSources: WorkerSource[] | null = null
let reloadPromise: Promise<unknown> | null = null

interface PendingCall {
  resolve: (v: any) => void
  reject: (e: Error) => void
  timer: number
}

const pending = new Map<number, PendingCall>()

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
    pending.delete(e.data.id)
    window.clearTimeout(p.timer)
    if (e.data.ok) p.resolve(e.data)
    else p.reject(new Error(e.data.error || '书源执行失败'))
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

function postRaw<T>(msg: Record<string, unknown>, timeoutMs: number, timeoutMessage: string): Promise<T> {
  const w = ensureWorker()
  return new Promise<T>((resolve, reject) => {
    const id = ++seq
    const timer = window.setTimeout(() => {
      const p = pending.get(id)
      if (!p) return
      pending.delete(id)
      p.reject(new Error(timeoutMessage))
      failWorker('书源 Worker 超时已重启，请重试')
    }, timeoutMs)
    pending.set(id, { resolve, reject, timer })
    try {
      w.postMessage({ ...msg, id })
    } catch (e) {
      pending.delete(id)
      window.clearTimeout(timer)
      reject(e instanceof Error ? e : new Error('书源 Worker 发送失败'))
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

function send<T>(msg: Record<string, unknown>, timeoutMs: number, timeoutMessage: string): Promise<T> {
  return ensureLoaded().then(() => postRaw<T>(msg, timeoutMs, timeoutMessage))
}

export async function loadSources(sources: WorkerSource[]) {
  lastSources = sources
  if (reloadPromise) {
    try {
      await reloadPromise
    } catch {
      /* 重启失败时直接往新 Worker 重新加载 */
    }
  }
  workerReady = false
  const res = await postRaw<{
    loaded: LoadedSource[]
    failed: { key: string; error: string }[]
    loginErrors?: { key: string; error: string }[]
  }>(
    {
      cmd: 'load',
      sources,
    },
    LOAD_TIMEOUT,
    '书源加载超时',
  )
  if (lastSources === sources) workerReady = true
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
export async function imagePipeline(sourceKey: string): Promise<{ image: boolean; thumb: boolean }> {
  const res = await send<{ result: { image: boolean; thumb: boolean } }>(
    { cmd: 'call', sourceKey, method: '__imagePipeline', args: [] },
    CALL_TIMEOUT,
    '书源响应超时',
  )
  return { image: !!res.result?.image, thumb: !!res.result?.thumb }
}

/**
 * 按书源的 ImageLoadingConfig 拉一张图：带它的头、跑它的 onResponse 字节处理和 modifyImage 重组，
 * 返回处理完的字节。直连 <img> 做不到这些（漫蛙吧的图是加密的、禁漫天堂的图要重组）。
 */
export async function loadImage(
  sourceKey: string,
  url: string,
  comicId: string,
  epId: string,
  isThumb = false,
): Promise<ArrayBuffer> {
  const res = await send<{ result: { buffer: ArrayBuffer } }>(
    {
      cmd: 'call',
      sourceKey,
      method: '__loadImage',
      args: [url, comicId, epId, isThumb],
    },
    IMAGE_TIMEOUT,
    '书源图片加载超时',
  )
  return res.result.buffer
}

interface ImageJob {
  run: () => Promise<ArrayBuffer>
  priority: number
  seq: number
  cancelled: boolean
  resolve: (v: ArrayBuffer) => void
  reject: (e: Error) => void
}

const IMAGE_CONCURRENCY = 4
const imageQueue: ImageJob[] = []
let imageActive = 0
let imageSeq = 0

function pumpImageQueue() {
  while (imageActive < IMAGE_CONCURRENCY && imageQueue.length) {
    let best = 0
    for (let i = 1; i < imageQueue.length; i++) {
      const a = imageQueue[i]
      const b = imageQueue[best]
      if (a.priority > b.priority || (a.priority === b.priority && a.seq < b.seq)) best = i
    }
    const job = imageQueue.splice(best, 1)[0]
    if (job.cancelled) continue
    imageActive += 1
    job
      .run()
      .then(job.resolve, job.reject)
      .finally(() => {
        imageActive -= 1
        pumpImageQueue()
      })
  }
}

/** 队列化加载图片：限制同一时刻的 Worker 请求数，可见区优先 */
export function loadImageQueued(
  sourceKey: string,
  url: string,
  comicId: string,
  epId: string,
  isThumb = false,
  priority = 0,
): { promise: Promise<ArrayBuffer>; cancel: () => void } {
  let job: ImageJob | null = null
  const promise = new Promise<ArrayBuffer>((resolve, reject) => {
    job = {
      run: () => loadImage(sourceKey, url, comicId, epId, isThumb),
      priority,
      seq: ++imageSeq,
      cancelled: false,
      resolve,
      reject,
    }
    imageQueue.push(job)
    pumpImageQueue()
  })
  return {
    promise,
    cancel: () => {
      if (!job || job.cancelled) return
      job.cancelled = true
      const idx = imageQueue.indexOf(job)
      if (idx >= 0) imageQueue.splice(idx, 1)
      job.reject(new Error('图片加载已取消'))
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
  for (const k of Object.keys(o)) {
    if (TEXT_KEYS.has(k)) o[k] = cleanText(o[k])
    else cleanTitles(o[k], depth + 1)
  }
}

export async function callSource<T>(
  sourceKey: string,
  method: string,
  args: unknown[] = [],
  referer?: string,
): Promise<T> {
  const res = await send<{ result: T }>(
    { cmd: 'call', sourceKey, method, args, referer },
    CALL_TIMEOUT,
    '书源响应超时',
  )
  cleanTitles(res.result)
  return res.result
}
