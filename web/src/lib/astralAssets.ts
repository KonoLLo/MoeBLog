import { publicAssetUrl } from '@/lib/assets'

const astralUrl = (file: string) => publicAssetUrl('/deco/astral/' + file)

export const astralAssets = {
  sceneDesktop: astralUrl('astral-scene-desktop.webp'),
  sceneMobile: astralUrl('astral-scene-mobile.webp'),
  stardust: astralUrl('stardust-overlay.webp'),
  ring: astralUrl('astrolabe-ring.webp'),
  gate: astralUrl('moon-gate.webp'),
  guide: astralUrl('guide-girl.webp'),
  emblem: astralUrl('astral-emblem.webp'),
  portalLight: astralUrl('portal-light.webp'),
} as const

export const astralBackgroundStyle = {
  '--astral-scene-desktop': `url("${astralAssets.sceneDesktop}")`,
  '--astral-scene-mobile': `url("${astralAssets.sceneMobile}")`,
  '--astral-stardust': `url("${astralAssets.stardust}")`,
} as const

const keepAlive = new Set<HTMLImageElement>()

function preloadImage(url: string): Promise<void> {
  if (!url) return Promise.resolve()
  return new Promise<void>((resolve) => {
    const img = new Image()
    img.decoding = 'async'
    img.setAttribute('fetchpriority', 'high')
    keepAlive.add(img)
    const done = () => {
      keepAlive.delete(img)
      resolve()
    }
    img.onload = done
    img.onerror = done
    img.src = url
  })
}

/** 与酒馆过场/加载界面共用同一组 URL，进酒馆时直接命中浏览器缓存 */
export function preloadAstralAssets(): Promise<void> {
  const mobile = window.matchMedia('(max-width: 760px)').matches
  const urls = Array.from(
    new Set([
      mobile ? astralAssets.sceneMobile : astralAssets.sceneDesktop,
      astralAssets.stardust,
      astralAssets.ring,
      astralAssets.gate,
      astralAssets.guide,
      astralAssets.emblem,
      astralAssets.portalLight,
    ]),
  )
  return Promise.all(urls.map(preloadImage)).then(() => undefined)
}
