import { abortError } from './abort'

function networkLimit() {
  const config = navigator as Navigator & {connection?:{saveData?:boolean}; deviceMemory?:number}
  return config.connection?.saveData ? 2 : (config.deviceMemory ?? 4) <= 2 ? 3 : 6
}
let limit = Math.min(4, networkLimit())
let readerLimit = 6
export function setReaderImageLimit(value: number) {
  readerLimit = value
  pump()
}

export function imageBudget(speed: number, lowMemory: boolean) {
  const device = navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string }
    deviceMemory?: number
  }
  const compact = lowMemory || (device.deviceMemory ?? 4) <= 2
  const slow = device.connection?.saveData || /2g/.test(device.connection?.effectiveType ?? '') || limit <= 2
  // 大幅跳页时只取当前屏，持续滚动则沿滚动方向提前加载。
  if (speed > 4 || slow || compact) return { ahead: speed > 4 || device.connection?.saveData ? 0 : 1, behind: 0, slots: 2 }
  return speed > 0.7 ? { ahead: 4, behind: 1, slots: 6 } : { ahead: 2, behind: 1, slots: 4 }
}
let fast = 0
export function imageMargin() {
  if (networkLimit() === 2) return 320
  // 慢网减少并发，但提前发现下方的图片，给请求留出往返时间。
  return Math.min(2200, Math.max(1100, Math.round(window.innerHeight * 1.8)))
}
export function imageTiming(ms:number,failed=false) {
  const max = networkLimit()
  if(failed || ms>4500) { fast=0; limit=Math.max(2,limit-1) }
  else if (ms<1200 && ++fast>=4) {fast=0;limit++}
  else if (ms>=1200) fast=0
  limit=Math.min(limit,max)
  pump()
}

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
  while (active < Math.min(limit, readerLimit) && waiters.length) {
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
 * 图片请求并发闸门：同一时刻动态限制 2～6 张在途，优先级高的（可视区）先发。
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
    // 同一轮挂载可见图和前后预取图时先比较优先级。
    queueMicrotask(pump)
  })
}
