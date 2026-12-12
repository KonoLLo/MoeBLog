import { reactive, watch } from 'vue'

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
}

function load(): Prefs {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }
  } catch {
    return { ...DEFAULTS }
  }
}

export const prefs = reactive<Prefs>(load())

/**
 * 把偏好写到根元素上。整套配色由 --hue 驱动，主题只需切 data-theme；
 * 卡片样式走 body 上的类，CSS 里按类覆盖。
 */
export function applyPrefs() {
  const root = document.documentElement
  root.style.setProperty('--hue', String(prefs.hue))
  root.setAttribute('data-theme', prefs.dark ? 'dark' : 'light')
  document.body.classList.toggle('no-border', !prefs.border)
  document.body.classList.toggle('tint', prefs.tint)
  document.body.classList.toggle('glass', prefs.glass)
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
