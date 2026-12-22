import { createApp, type Directive } from 'vue'
import App from './App.vue'
import { router } from './router'
import { applyPrefs, applySiteDefaults } from './lib/prefs'
import { loadSiteConfig } from './lib/siteConfig'
import { attachOverlayScroll } from './lib/overlayScroll'
import { flushMusicProgress } from './music/player'
import './styles/main.css'

const mediaRoutes = new Set(['read','comic','music','video'])
let mediaStyles: Promise<unknown> | undefined
router.beforeEach(async to => {
  if (!mediaRoutes.has(String(to.name))) return
  mediaStyles ??= Promise.all([import('./styles/polish.css'), import('./styles/edition.css')])
    .catch(error => { mediaStyles = undefined; console.warn('媒体页样式加载失败', error) })
  await mediaStyles
})
router.afterEach((to, _from, failure) => {
  if (failure) return
  flushMusicProgress()
  const enabled = mediaRoutes.has(String(to.name))
  document.documentElement.classList.toggle('polish', enabled)
  document.documentElement.classList.toggle('edition', enabled)
})

// 挂载前先落主题和色相，避免首屏闪一下默认配色
applyPrefs()
loadSiteConfig().then((cfg) => applySiteDefaults(cfg.default_hue, cfg.default_dark))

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
