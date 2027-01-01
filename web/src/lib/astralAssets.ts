import { computed, reactive } from 'vue'
import { whenPageLoaded } from '@/lib/postLoad'
import { publicAssetUrl } from '@/lib/assets'
import { loadSiteConfig, useSiteConfig } from '@/lib/siteConfig'

function resolveAstralAssets() {
  const astralUrl = (file: string) => {
    const path = '/deco/astral/' + file
    const url = publicAssetUrl(path)
    return failedCdn.has(url) ? path : url
  }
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

// 按最终 URL 复用下载与解码。CDN 失败时，动画和加载界面同步回退到站内静态资源。
const failedCdn = reactive(new Set<string>())
const hinted = new Set<string>()
const downloads = new Map<string, { img: HTMLImageElement; task: Promise<boolean> }>()

function preloadImage(url: string, urgent: boolean): Promise<boolean> {
  const cached = downloads.get(url)
  if (cached) {
    if (urgent) cached.img.fetchPriority = 'high'
    return cached.task
  }
  const img = new Image()
  img.decoding = 'async'
  img.fetchPriority = urgent ? 'high' : 'low'
  const task = new Promise<boolean>((resolve) => {
    img.onload = async () => {
      try { await img.decode() } catch { /* 旧浏览器以 load 事件为准 */ }
      resolve(img.naturalWidth > 0)
    }
    img.onerror = () => {
      downloads.delete(url)
      if (url.startsWith('/')) return resolve(false)
      failedCdn.add(url)
      const local = '/deco/astral/' + url.slice(url.lastIndexOf('/') + 1)
      resolve(preloadImage(local, urgent))
    }
    img.src = url
  })
  downloads.set(url, { img, task })
  return task
}

/** 只准备当前屏幕需要的背景及六张共用图。 */
export async function preloadAstralAssets(urgent = false): Promise<boolean> {
  // 直达酒馆且 HTML 未内嵌配置时，等共用配置请求完成再选址，避免先下载一套站内图。
  await loadSiteConfig()
  const assets = resolveAstralAssets()
  const mobile = window.matchMedia('(max-width: 760px)').matches
  const urls = [
    mobile ? assets.sceneMobile : assets.sceneDesktop,
    assets.ring, assets.gate, assets.guide, assets.emblem, assets.portalLight, assets.stardust,
  ]
  // 提示浏览器尽早下载，但不要让 7 个 Image 元素把页面 load 事件拖到最慢的 CDN 响应之后。
  // 用户立即进入时直接开始解码，与预加载使用完全相同的 URL。
  if (!urgent && document.readyState !== 'complete') {
    for (const url of urls) {
      if (hinted.has(url) || downloads.has(url)) continue
      hinted.add(url)
      const link = document.createElement('link')
      link.rel = 'preload'
      link.as = 'image'
      link.fetchPriority = 'low'
      link.href = url
      document.head.appendChild(link)
    }
    await whenPageLoaded()
  }
  const results = await Promise.all(urls.map((url) => preloadImage(url, urgent)))
  return results.every(Boolean)
}
