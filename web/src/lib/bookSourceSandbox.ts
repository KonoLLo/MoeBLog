// 小说书源 JS 沙箱宿主。书源代码只在隐藏的 sandbox iframe 内创建的独立 Worker 中执行：
// iframe 不开启 allow-same-origin，处在不透明源里；父页面不向它暴露 Cookie、DOM 或后台接口，
// 只通过 postMessage 传入规则代码、result、baseUrl，并接收字符串结果。

import { versionedAssetUrl } from '@/lib/assets'

const SANDBOX_URL = versionedAssetUrl('/workers/book-source-sandbox.html')
const SANDBOX_FLAG = 'moe-book-source-sandbox'
const READY_TIMEOUT = 5_000
const EVAL_TIMEOUT = 3_000

interface SandboxMessage {
  flag?: unknown
  kind?: unknown
  id?: unknown
  ok?: unknown
  value?: unknown
  error?: unknown
}

interface PendingEval {
  resolve: (value: string) => void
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
    p.resolve(typeof data.value === 'string' ? data.value : String(data.value ?? ''))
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

/** 在隔离沙箱里执行一段书源 JS，只传 result / baseUrl，只拿回字符串结果 */
export async function evalBookSourceJs(code: string, result: string, baseUrl: string): Promise<string> {
  if (!code) return ''
  await ensureFrame()
  const target = frame?.contentWindow
  if (!target) throw new Error('书源执行环境未就绪')

  return new Promise<string>((resolve, reject) => {
    const id = ++seq
    const timer = window.setTimeout(() => {
      if (!pending.has(id)) return
      teardown(new Error('书源规则执行超时'))
    }, EVAL_TIMEOUT)
    pending.set(id, { resolve, reject, timer })
    try {
      // iframe 是不透明源，无法用具体 origin 作为 targetOrigin
      target.postMessage(
        {
          flag: SANDBOX_FLAG,
          kind: 'eval',
          id,
          code: String(code),
          result: String(result ?? ''),
          baseUrl: String(baseUrl ?? ''),
        },
        '*',
      )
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
