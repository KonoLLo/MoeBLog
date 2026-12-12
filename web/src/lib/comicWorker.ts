// 书源在 Web Worker 里执行，页面只发消息。HTML 解析用 linkedom，Worker 里没有 DOMParser。

export interface WorkerSource {
  key: string
  script: string
  /** 书源登录账号。有的话 Worker 加载后会调 account.login 换 token */
  account?: string | null
  password?: string | null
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
    /** 配了账号但登录失败的书源，界面上要提示，不然只会看到空白 */
    loginErrors?: { key: string; error: string }[]
  }>({
    cmd: 'load',
    sources,
  })
  return res
}

/** 书源脚本可能卡住（源站不响应之类），不加上限的话界面会一直转 */
const CALL_TIMEOUT = 25_000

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
    return res.result
  } finally {
    clearTimeout(timer)
  }
}
