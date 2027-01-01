import { createRouter, createWebHistory, type RouteLocationNormalized, type RouteRecordRaw } from 'vue-router'
import { watch } from 'vue'
import { SITE_DEFAULTS, assetDisplayUrl, useSiteConfig } from '@/lib/siteConfig'
import HomeView from '@/views/HomeView.vue'

declare module 'vue-router' {
  interface RouteMeta {
    /** 头图形态：full 首页大图，slim 其他页面矮条，none 不显示 */
    hero?: 'full' | 'slim' | 'none'
    title?: string
    /** 是否显示页脚等外壳 */
    chrome?: boolean
    /** 应用型页面外壳：保留导航，不显示头图和页脚，版心与高度交给页面自己控制 */
    shell?: 'workspace'
  }
}

const routes: RouteRecordRaw[] = [
  {
    path: '/',
    name: 'home',
    component: HomeView,
    meta: { hero: 'full', title: '首页' },
  },
  {
    path: '/blog/',
    name: 'blog',
    component: () => import('@/views/BlogView.vue'),
    meta: { hero: 'slim', title: '文章' },
  },
  {
    path: '/blog/post',
    name: 'post',
    component: () => import('@/views/PostView.vue'),
    meta: { hero: 'none', title: '文章' },
  },
  {
    path: '/video/',
    name: 'video',
    component: () => import('@/views/VideoView.vue'),
    meta: { hero: 'slim', title: '视频' },
  },
  {
    path: '/video/emby/',
    name: 'emby',
    component: () => import('@/views/EmbyView.vue'),
    meta: { hero: 'slim', title: 'Emby 影库' },
  },
  {
    path: '/drive/',
    name: 'drive',
    component: () => import('@/views/DriveView.vue'),
    meta: { hero: 'slim', title: '网盘' },
  },
  {
    path: '/comic/',
    name: 'comic',
    component: () => import('@/views/ComicView.vue'),
    meta: { hero: 'slim', title: '漫画' },
  },
  {
    path: '/tavern/',
    name: 'tavern',
    component: () => import('@/views/TavernView.vue'),
    meta: { hero: 'none', title: '酒馆', shell: 'workspace' },
  },
  {
    path: '/listen/',
    name: 'listen',
    component: () => import('@/views/ListenView.vue'),
    meta: { hero: 'slim', title: '听书' },
  },
  {
    path: '/read/',
    name: 'read',
    component: () => import('@/views/BookView.vue'),
    meta: { hero: 'slim', title: '小说' },
  },
  {
    path: '/gallery/',
    name: 'gallery',
    component: () => import('@/views/GalleryView.vue'),
    meta: { hero: 'slim', title: '相册' },
  },
  {
    path: '/monitor/',
    name: 'monitor',
    component: () => import('@/views/MonitorView.vue'),
    meta: { hero: 'slim', title: '服务器' },
  },
  {
    path: '/play/',
    name: 'play',
    component: () => import('@/views/GamesView.vue'),
    meta: { hero: 'slim', title: '小游戏' },
  },
  {
    path: '/gba/',
    name: 'gba',
    component: () => import('@/views/GbaView.vue'),
    meta: { hero: 'none', title: '模拟器' },
  },
  {
    path: '/links/',
    name: 'links',
    component: () => import('@/views/LinksView.vue'),
    meta: { hero: 'slim', title: '友链' },
  },
  {
    path: '/about/',
    name: 'about',
    component: () => import('@/views/AboutView.vue'),
    meta: { hero: 'none', title: '关于' },
  },
  {
    path: '/admin/',
    name: 'admin',
    component: () => import('@/views/AdminView.vue'),
    meta: { hero: 'none', title: '后台', chrome: false },
  },
  {
    path: '/:pathMatch(.*)*',
    name: 'notfound',
    component: () => import('@/views/NotFoundView.vue'),
    meta: { hero: 'none', title: '走丢了' },
  },
]

export const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior(to, from, saved) {
    if (saved) return saved
    if (to.name === 'listen' && to.query.id !== from.query.id) return { top: 0 }
    // 只改查询参数（翻页、搜索）时保持位置，避免列表跳一下
    if (to.path === from.path) return false
    return { top: 0 }
  },
})

const siteConfig = useSiteConfig()

function setMeta(name: string, content: string) {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)
  if (!el) {
    el = document.createElement('meta')
    el.setAttribute('name', name)
    document.head.appendChild(el)
  }
  el.setAttribute('content', content)
}

function removeMeta(name: string) {
  document.head.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)?.remove()
}

function setCanonical(href: string) {
  let el = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]')
  if (!href) {
    el?.remove()
    return
  }
  if (!el) {
    el = document.createElement('link')
    el.setAttribute('rel', 'canonical')
    document.head.appendChild(el)
  }
  el.setAttribute('href', href)
}

function faviconType(href: string): string {
  const path = href.split(/[?#]/)[0].toLowerCase()
  if (path.endsWith('.svg')) return 'image/svg+xml'
  if (path.endsWith('.png')) return 'image/png'
  if (path.endsWith('.ico')) return 'image/x-icon'
  if (path.endsWith('.webp')) return 'image/webp'
  return ''
}

function setFavicon(href: string) {
  let el = document.head.querySelector<HTMLLinkElement>('link[rel="icon"]')
  if (el?.getAttribute('href') === href) return
  if (!el) {
    el = document.createElement('link')
    el.setAttribute('rel', 'icon')
    document.head.appendChild(el)
  }
  el.setAttribute('href', href)
  const type = faviconType(href)
  if (type) el.setAttribute('type', type)
  else el.removeAttribute('type')
}

function buildCanonical(siteUrl: string | undefined, path: string): string {
  const raw = (siteUrl || '').trim()
  if (!/^https?:\/\//i.test(raw)) return ''
  try {
    const u = new URL(raw)
    const basePath = u.pathname.replace(/\/+$/, '')
    const p = path.startsWith('/') ? path : '/' + path
    const full = basePath && (p === basePath || p.startsWith(basePath + '/')) ? p : basePath + p
    return u.origin + (full || '/')
  } catch {
    return ''
  }
}

function applyDocumentMeta(to: RouteLocationNormalized, updateTitle = true) {
  const cfg = siteConfig.value
  const siteName = cfg.site_name || SITE_DEFAULTS.siteName
  if (updateTitle) {
    const title = to.meta.title
    document.title = title && title !== '首页' ? `${title} · ${siteName}` : siteName
  }

  const description = (cfg.site_description || cfg.site_slogan || SITE_DEFAULTS.siteDescription).trim()
  setMeta('description', description)

  const keywords = (cfg.site_keywords || '').trim()
  if (keywords) setMeta('keywords', keywords)
  else removeMeta('keywords')

  setCanonical(buildCanonical(cfg.site_url, to.fullPath))
  setFavicon(assetDisplayUrl(cfg.site_favicon_url) || SITE_DEFAULTS.logo)
}

router.afterEach((to, _from, failure) => {
  if (failure) return
  applyDocumentMeta(to)
  try {
    sessionStorage.removeItem('moe_boot_reload')
  } catch {
    // 忽略隐私模式下的存储异常
  }
})

watch(siteConfig, () => {
  const to = router.currentRoute.value
  if (to.name === undefined) return
  // 文章页标题由 PostView 拿到正文后自己更新
  applyDocumentMeta(to, to.name !== 'post')
})

/**
 * 路由是懒加载的：点导航之后浏览器才去拉那个页面的 chunk 和 CSS。
 * 跨洋到 Cloudflare 一趟就是几百毫秒，叠上 out-in 的切换动画，
 * 表现就是「点了半天才进页面」。鼠标搭上导航项就先把 chunk 取回来，
 * 点击时已经在内存里了。
 */
const preloading = new Map<string, Promise<void>>()

export function preloadRoute(to: string): Promise<void> {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection
  if (connection?.saveData || /^(slow-)?2g$/.test(connection?.effectiveType || '')) return Promise.resolve()
  // 菜单可填写省略末尾斜线的路径或带筛选参数的链接，按路由记录去重。
  const path = router.resolve(to).matched.at(-1)?.path
  if (!path || path === '/:pathMatch(.*)*') return Promise.resolve()
  const existing = preloading.get(path)
  if (existing) return existing
  const rec = routes.find((r) => r.path === path)
  const loader = typeof rec?.component === 'function' ? (rec.component as () => Promise<unknown>) : null
  if (!loader) return Promise.resolve()
  const task = loader()
    .then(() => undefined)
    .catch(() => {
      // 预取失败不算事，点击时路由自己会再试一次
      preloading.delete(path)
    })
  preloading.set(path, task)
  return task
}
