import { createApp, watch, watchEffect, type Directive } from 'vue'
import App from './App.vue'
import { router } from './router'
import { applyPrefs, applySiteDefaults, prefs } from './lib/prefs'
import { loadSiteConfig, useSiteConfig } from './lib/siteConfig'
import { siteFont } from '@shared/appearance'
import { attachOverlayScroll } from './lib/overlayScroll'
import { loadDisplayFont } from './lib/displayFont'
import './styles/main.css'

const mediaRoutes = new Set(['read','comic','listen','video'])
router.afterEach((to, _from, failure) => {
  if (failure) return
  const front = to.meta.chrome !== false
  document.documentElement.classList.toggle('front', front)
  const enabled = mediaRoutes.has(String(to.name))
  document.documentElement.classList.toggle('polish', enabled)
  document.documentElement.classList.toggle('edition', enabled)
})

// 挂载前先落主题和色相，避免首屏闪一下默认配色
applyPrefs()
void loadSiteConfig().then((cfg) => {
  applySiteDefaults(cfg.default_hue, cfg.default_dark)
  const config = useSiteConfig()
  watch(() => siteFont(config.value.site_font), font => {
    document.documentElement.dataset.siteFont = font
    if (font === 'wenkai') loadDisplayFont()
  }, { immediate: true })
})

// 浏览器顶栏与页面使用相同的主题色，切换路由或外观时同步更新。
watchEffect(() => {
  const front = router.currentRoute.value.meta.chrome !== false
  const hue = prefs.hue
  const dark = prefs.dark
  const color = front ? `oklch(${dark ? '23% 0.018' : '97.5% 0.012'} ${hue})` : dark ? '#101014' : '#f4f4f6'
  document.head.querySelector('meta[name="theme-color"]')?.setAttribute('content', color)
}, { flush: 'post' })

const app = createApp(App)

/**
 * 容器级悬浮滚动条：模板上写 v-oscroll 就行，卸载时自动回收，
 * 不需要每个组件自己 import。
 */
const oscroll: Directive<HTMLElement> = {
  mounted(el) {
    ;(el as HTMLElement & { _os?: () => void })._os = attachOverlayScroll(el)
  },
  unmounted(el) {
    const holder = el as HTMLElement & { _os?: () => void }
    holder._os?.()
    delete holder._os
  },
}
app.directive('oscroll', oscroll)

// 页面自身的滚动条。文档级不挂在任何组件上，所以在这里直接建
attachOverlayScroll(document.documentElement)

app.use(router).mount('#app')
