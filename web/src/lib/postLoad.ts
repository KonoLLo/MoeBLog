let tavernPreloadDone = false
let resolveTavernPreload: (() => void) | null = null
const tavernPreloadPromise = new Promise<void>((resolve) => {
  resolveTavernPreload = resolve
})

/** 页面 load 之后，酒馆路由和过场素材是最先启动的一批；完成后放行其余预取与看板娘 */
export function markTavernPreloadDone() {
  if (tavernPreloadDone) return
  tavernPreloadDone = true
  resolveTavernPreload?.()
}

export function waitForTavernPreload(): Promise<void> {
  return tavernPreloadPromise
}

export function whenPageLoaded(): Promise<void> {
  if (document.readyState === 'complete') return Promise.resolve()
  return new Promise<void>((resolve) => {
    window.addEventListener('load', () => resolve(), { once: true })
  })
}


/** 首屏 load 后再等浏览器空闲（带上限），给装饰图和看板娘让路 */
export function whenIdle(timeout = 2500): Promise<void> {
  return whenPageLoaded().then(
    () =>
      new Promise<void>((resolve) => {
        const w = window as unknown as {
          requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => number
        }
        if (typeof w.requestIdleCallback === 'function') {
          w.requestIdleCallback(() => resolve(), { timeout })
        } else {
          window.setTimeout(resolve, Math.min(timeout, 1200))
        }
      }),
  )
}
