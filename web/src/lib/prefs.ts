import { reactive, watch } from 'vue'
import { siteDark, siteHue } from './siteConfig'

export type Wallpaper = 'solid' | 'banner' | 'full' | 'transparent'
export type PostLayout = 'grid' | 'list'

export interface Prefs {
  hue: number
  dark: boolean
  /** 头图形态：纯色 / 横幅 / 全屏 / 全屏透明 */
  wallpaper: Wallpaper
  carousel: boolean
  /** 头图底部的波浪 */
  wave: boolean
  /** 卡片边框和阴影 */
  border: boolean
  /** 卡片跟随主题色 */
  tint: boolean
  /** 高级材质（更通透的毛玻璃） */
  glass: boolean
  layout: PostLayout
  /** 飘落的樱花瓣 */
  petals: boolean
  /** 头图上的天空装饰：云、飞鸟、纸飞机 */
  decor: boolean
  /**
   * 「全屏透明」壁纸下卡片／导航／悬浮面的半透明程度。
   * 对齐 Ethereal 的 cardOpacity：0.3～1，默认 0.6。
   */
  cardAlpha: number
}

const KEY = 'moehub_prefs'

const DEFAULTS: Prefs = {
  hue: 345,
  dark: false,
  wallpaper: 'banner',
  carousel: true,
  wave: true,
  border: true,
  tint: false,
  glass: false,
  layout: 'grid',
  petals: true,
  decor: true,
  cardAlpha: 0.6,
}

function load(): Prefs {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }
  } catch {
    return { ...DEFAULTS }
  }
}

export const prefs = reactive<Prefs>(load())
let hasStoredPrefs = false
try {
  hasStoredPrefs = localStorage.getItem(KEY) !== null
} catch {
  hasStoredPrefs = false
}

/** 后台配置的默认色相/暗色只给没有本地偏好的首次访问用 */
export function applySiteDefaults(hueRaw?: string, darkRaw?: string) {
  if (hasStoredPrefs) return
  try {
    if (localStorage.getItem(KEY) !== null) return
  } catch {
    /* 无法访问 localStorage 时也继续应用 */
  }
  const hue = siteHue(hueRaw)
  const dark = siteDark(darkRaw)
  if (prefs.hue === hue && prefs.dark === dark) return
  prefs.hue = hue
  prefs.dark = dark
  applyPrefs()
}

/**
 * 把偏好写到根元素上。整套配色由 --hue 驱动，主题只需切 data-theme；
 * 卡片样式走 body 上的类，CSS 里按类覆盖。
 */
export function applyPrefs() {
  const root = document.documentElement
  root.style.setProperty('--hue', String(prefs.hue))
  root.setAttribute('data-theme', prefs.dark ? 'dark' : 'light')
  // Browser chrome should match user-selected appearance, not the decorative accent.
  document.head.querySelector('meta[name="theme-color"]')?.setAttribute('content', prefs.dark ? '#101014' : '#f4f4f6')
  document.body.classList.toggle('no-border', !prefs.border)
  document.body.classList.toggle('tint', prefs.tint)
  document.body.classList.toggle('glass', prefs.glass)
  /**
   * 「全屏透明」要真的和「全屏壁纸」区分开：这一档下卡片变成半透明磨砂，
   * 透出底下的壁纸。透明度给成百分数，CSS 里直接进 color-mix。
   */
  document.body.classList.toggle('wall-transparent', prefs.wallpaper === 'transparent')
  const pct = Math.min(100, Math.max(30, Math.round(prefs.cardAlpha * 100)))
  root.style.setProperty('--card-alpha', pct + '%')
}

watch(
  prefs,
  () => {
    localStorage.setItem(KEY, JSON.stringify(prefs))
    applyPrefs()
  },
  { deep: true },
)

export function resetPrefs() {
  Object.assign(prefs, DEFAULTS)
}

/** 色相预设：按二次元常见的几种主色给几个一键切换 */
export const HUE_PRESETS = [
  { hue: 345, name: '樱粉' },
  { hue: 250, name: '星紫' },
  { hue: 215, name: '晴空' },
  { hue: 165, name: '薄荷' },
  { hue: 30, name: '暖橙' },
  { hue: 290, name: '梦紫' },
]
