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
