import { publicAssetUrl } from '@/lib/assets'

const astralUrl = (file: string) => publicAssetUrl('/deco/astral/' + file)

export const astralAssets = {
  sceneDesktop: astralUrl('astral-scene-desktop.webp'),
  sceneMobile: astralUrl('astral-scene-mobile.webp'),
  stardust: astralUrl('stardust-overlay.png'),
  ring: astralUrl('astrolabe-ring.png'),
  gate: astralUrl('moon-gate.png'),
  guide: astralUrl('guide-girl.png'),
  emblem: astralUrl('astral-emblem.png'),
  portalLight: astralUrl('portal-light.png'),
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
  const urls = Array.from(new Set(Object.values(astralAssets)))
  return Promise.all(urls.map(preloadImage)).then(() => undefined)
}
