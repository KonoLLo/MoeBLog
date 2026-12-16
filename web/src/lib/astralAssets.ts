import { computed } from 'vue'
import { publicAssetUrl } from '@/lib/assets'
import { useSiteConfig } from '@/lib/siteConfig'

function resolveAstralAssets() {
  const astralUrl = (file: string) => publicAssetUrl('/deco/astral/' + file)
  return {
    sceneDesktop: astralUrl('astral-scene-desktop.webp'),
    sceneMobile: astralUrl('astral-scene-mobile.webp'),
    stardust: astralUrl('stardust-overlay.webp'),
    ring: astralUrl('astrolabe-ring.webp'),
    gate: astralUrl('moon-gate.webp'),
    guide: astralUrl('guide-girl.webp'),
    emblem: astralUrl('astral-emblem.webp'),
    portalLight: astralUrl('portal-light.webp'),
  } as const
}

export function useAstralAssets() {
  const cfg = useSiteConfig()
  const astralAssets = computed(() => {
    // 依赖运行时配置里的 CDN 基址，后台修改后重新生成地址
    void cfg.value.asset_cdn_base
    return resolveAstralAssets()
  })
  const astralBackgroundStyle = computed(() => {
    const assets = astralAssets.value
    return {
      '--astral-scene-desktop': `url("${assets.sceneDesktop}")`,
      '--astral-scene-mobile': `url("${assets.sceneMobile}")`,
      '--astral-stardust': `url("${assets.stardust}")`,
    }
  })
  return { astralAssets, astralBackgroundStyle }
}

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
  const assets = resolveAstralAssets()
  const mobile = window.matchMedia('(max-width: 760px)').matches
  const urls = Array.from(
    new Set([
      mobile ? assets.sceneMobile : assets.sceneDesktop,
      assets.stardust,
      assets.ring,
      assets.gate,
      assets.guide,
      assets.emblem,
      assets.portalLight,
    ]),
  )
  return Promise.all(urls.map(preloadImage)).then(() => undefined)
}
