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
