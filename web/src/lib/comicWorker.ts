// 书源在 Web Worker 里执行，页面只发消息。HTML 解析用 linkedom，Worker 里没有 DOMParser。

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
const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>()

function ensure(): Worker {
  if (worker) return worker
  worker = new Worker('/workers/venera-worker.js', { type: 'module' })
  worker.onmessage = (e) => {
    const p = pending.get(e.data.id)
    if (!p) return
    pending.delete(e.data.id)
    if (e.data.ok) p.resolve(e.data)
    else p.reject(new Error(e.data.error || '书源执行失败'))
  }
  worker.onerror = (e) => {
    for (const p of pending.values()) p.reject(new Error(e.message || '书源 Worker 崩了'))
    pending.clear()
  }
  return worker
}

function send<T>(msg: Record<string, unknown>): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = ++seq
    pending.set(id, { resolve, reject })
    ensure().postMessage({ ...msg, id })
  })
}

export async function loadSources(sources: WorkerSource[]) {
  const res = await send<{
    loaded: LoadedSource[]
    failed: { key: string; error: string }[]
    loginErrors?: { key: string; error: string }[]
  }>({
    cmd: 'load',
    sources,
  })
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
  let timer: number | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => reject(new Error('登录超时')), 45_000)
  })
  try {
    const res = await Promise.race([
      send<LoginResult>({ cmd: 'login', sourceKey, script, account, password, saveUrl }),
      timeout,
    ])
    return { savedToken: !!res.savedToken, savedCookie: !!res.savedCookie, dataKeys: res.dataKeys }
  } finally {
    clearTimeout(timer)
  }
}

/** 这个源正文图 / 封面要不要走 Worker 图片管线（有 onImageLoad / onThumbnailLoad 的才要） */
export async function imagePipeline(sourceKey: string): Promise<{ image: boolean; thumb: boolean }> {  const res = await send<{ image: boolean; thumb: boolean }>({ cmd: 'call', sourceKey, method: '__imagePipeline', args: [] })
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
  const res = await send<{ buffer: ArrayBuffer }>({
    cmd: 'call',
    sourceKey,
    method: '__loadImage',
    args: [url, comicId, epId, isThumb],
  })
  return res.result.buffer
}

/** 书源脚本可能卡住（源站不响应之类），不加上限的话界面会一直转 */
const CALL_TIMEOUT = 25_000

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
  let timer: number | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => reject(new Error('书源响应超时')), CALL_TIMEOUT)
  })

  try {
    const res = await Promise.race([
      send<{ result: T }>({ cmd: 'call', sourceKey, method, args, referer }),
      timeout,
    ])
    cleanTitles(res.result)
    return res.result
  } finally {
    clearTimeout(timer)
  }
}
