import { abortError } from './abort'

export const IMAGE_CONCURRENCY = 4

interface SlotWaiter {
  priority: number
  seq: number
  resolve: (release: () => void) => void
  reject: (err: Error) => void
  signal?: AbortSignal
  onAbort?: () => void
  done: boolean
}

let active = 0
let seq = 0
const waiters: SlotWaiter[] = []

function pump() {
  while (active < IMAGE_CONCURRENCY && waiters.length) {
    let best = -1
    for (let i = 0; i < waiters.length; i += 1) {
      const w = waiters[i]
      if (best < 0) {
        best = i
        continue
      }
      const b = waiters[best]
      if (w.priority > b.priority || (w.priority === b.priority && w.seq < b.seq)) best = i
    }
    if (best < 0) return
    const w = waiters.splice(best, 1)[0]
    if (w.done) continue
    w.done = true
    if (w.signal && w.onAbort) w.signal.removeEventListener('abort', w.onAbort)
    active += 1
    let released = false
    const release = () => {
      if (released) return
      released = true
      active -= 1
      pump()
    }
    w.resolve(release)
  }
}

/**
 * 图片请求并发闸门：同一时刻最多 4 张在途，优先级高的（可视区）先发。
 * 拿到 release 后调用方在图片 load/error/取消时释放名额，确保真实网络请求受控。
 */
export function acquireImageSlot(priority = 0, signal?: AbortSignal): Promise<() => void> {
  if (signal?.aborted) return Promise.reject(abortError())
  return new Promise<() => void>((resolve, reject) => {
    const waiter: SlotWaiter = {
      priority,
      seq: ++seq,
      resolve,
      reject,
      signal,
      done: false,
    }
    if (signal) {
      waiter.onAbort = () => {
        if (waiter.done) return
        waiter.done = true
        const idx = waiters.indexOf(waiter)
        if (idx >= 0) waiters.splice(idx, 1)
        reject(abortError())
      }
      signal.addEventListener('abort', waiter.onAbort, { once: true })
    }
    waiters.push(waiter)
    pump()
  })
}

export function imageQueueStats(): { active: number; waiting: number } {
  return { active, waiting: waiters.length }
}
