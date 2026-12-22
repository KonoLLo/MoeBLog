import { loadSiteConfig } from '@/lib/siteConfig'
import { abortError, onAbort, raceAbort, throwIfAborted } from '@/lib/abort'
import { musicCatalog } from '../../../src/modules/musicCatalog'
import { mergeCooldown } from '../../../src/lib/musicCooldown'

let count = 0
const idle: Worker[] = []
const workers = new Set<Worker>()
let moroCooldownUntil = 0
const cleanup = new WeakMap<Worker, number>()
type Waiter = { signal?: AbortSignal; resolve: (w: Worker) => void; reject: (e: unknown) => void; cleanup: () => void }
const waiting: Waiter[] = []

function acquire(signal?: AbortSignal): Promise<Worker> {
  if (signal?.aborted) return Promise.reject(abortError())
  if (idle.length) {
    const w = idle.pop()!
    clearTimeout(cleanup.get(w))
    return Promise.resolve(w)
  }
  if (count < 2) {
    const worker = new Worker(new URL('./plugin.worker.ts', import.meta.url), { type: 'module' })
    count++
    workers.add(worker)
    return Promise.resolve(worker)
  }
  return new Promise((resolve, reject) => {
    const entry: Waiter = { signal, resolve, reject, cleanup: () => undefined }
    waiting.push(entry)
    entry.cleanup = onAbort(signal, () => {
      const index = waiting.indexOf(entry)
      if (index !== -1) waiting.splice(index, 1)
      reject(abortError())
    })
  })
}

function dispatch() {
  while (waiting.length && (idle.length || count < 2)) {
    const next = waiting.shift()!
    next.cleanup()
    if (next.signal?.aborted) { next.reject(abortError()); continue }
    try { void acquire(next.signal).then(next.resolve, next.reject) }
    catch (error) { next.reject(error) }
  }
}

function release(w: Worker, healthy: boolean) {
  w.onmessage = w.onerror = w.onmessageerror = null
  if (healthy) {
    idle.push(w)
    cleanup.set(w, window.setTimeout(() => {
      const i = idle.indexOf(w)
      if (i === -1) return
      idle.splice(i, 1)
      w.terminate()
      workers.delete(w)
      count--
      dispatch()
    }, 120000))
  } else {
    w.terminate()
    workers.delete(w)
    count--
  }
  dispatch()
}

export function call(id: string, method: string, ...args: unknown[]): Promise<any> {
  return callWithSignal(undefined, id, method, ...args)
}

/** Only the caller's queued/running job is cancelled; playback and other workers are independent. */
export async function callWithSignal(signal: AbortSignal | undefined, id: string, method: string, ...args: unknown[]): Promise<any> {
  const cfg = await raceAbort(loadSiteConfig(), signal)
  throwIfAborted(signal)
  const plugin = musicCatalog(cfg.music_plugins).find((p) => p.id === id)
  const enabled =
    cfg.music_sources === undefined ||
    (cfg.music_sources || '').split(',').map((x) => x.trim()).includes(id)
  if (!plugin || !enabled) throw Object.assign(Error('音源已停用'), { code: 'disabled' })
  const w = await acquire(signal)
  let healthy = true
  let timer: number | undefined
  let removeAbort: () => void = () => undefined
  try {
    throwIfAborted(signal)
    return await new Promise((resolve, reject) => {
      timer = window.setTimeout(() => reject(Object.assign(Error('音源超时'), { code: 'timeout' })), 65000)
      healthy = false
      removeAbort = onAbort(signal, () => reject(abortError()))
      w.onerror = (e) => reject(Object.assign(Error(e.message || '加载失败'), { code: 'worker' }))
      w.onmessageerror = () => reject(Object.assign(Error('音源消息解析失败'), { code: 'worker' }))
      w.onmessage = ({ data }) => {
        if (data?.kind === 'moroCooldown') {
          const next = mergeCooldown(moroCooldownUntil, data.until)
          if (next > moroCooldownUntil) {
            moroCooldownUntil = next
            for (const worker of workers) if (worker !== w) worker.postMessage({kind:'moroCooldown',until:next})
          }
          return
        }
        healthy = true
        if (data.error) {
          const error = Error(data.error)
          if (typeof data.code === 'string') (error as { code?: string }).code = data.code
          reject(error)
        } else resolve(data.result)
      }
      if (!signal?.aborted) w.postMessage(JSON.parse(JSON.stringify({ id, method, args, plugin, moroCooldownUntil })))
    })
  } finally {
    if (timer !== undefined) window.clearTimeout(timer)
    removeAbort()
    // Terminating a cancelled worker also stops it from issuing more relay requests.
    release(w, healthy && !signal?.aborted)
  }
}
