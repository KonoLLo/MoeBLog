import { computed, nextTick, onMounted, reactive, ref } from 'vue'
import { api, post, put } from '@/lib/api'
import { toast } from '@/lib/toast'
import {
  assetUrl, DECORATIONS, decorationPath, DEFAULT_LIVE2D_MODEL, linkUrl, live2dModelSelection, live2dModelUrls,
  refreshSiteConfig, siteCoverUrls, siteDark, siteFlag, SITE_DEFAULTS,
} from '@/lib/siteConfig'
import { DEFAULT_NAV_MENU, parseNavEntries, type NavMenuEntry } from '@/lib/nav'
import { SCOPE_TABS, type SettingsScope, type TabId, STATUSES, ALL, METING_FIELDS, TAB_KEYS } from './fields'
import { validateSettings } from './validation'
import { homeCardStyle, siteFont } from '@shared/appearance'

export function useSiteSettings(emit: (event: 'unauthorized') => void, scope: SettingsScope) {
  const tabs = SCOPE_TABS[scope]
  const owned = new Set(tabs.flatMap(tab => TAB_KEYS[tab.id]))
  const form = reactive<Record<string, string>>({})
  const loading = ref(true)
  const saving = ref(false)
  const legacyConfigAvailable = ref(false)
  const syncing = ref(false)
  const clearing = ref(false)
  const err = ref('')
  const activeTab = ref<TabId>(tabs[0].id)
  const tabListEl = ref<HTMLElement | null>(null)
  /** 上次加载或保存成功后的表单快照（响应式，用于计算未保存状态与分组圆点） */
  const snapshot = ref<Record<string, string>>({})
  const lastSavedAt = ref('')

  const navItems = ref<NavMenuEntry[]>([])
  const analyticsOn = ref<boolean>(SITE_DEFAULTS.analyticsEnabled)
  const customCodeOn = ref<boolean>(SITE_DEFAULTS.customCodeEnabled)
  const maintenanceOn = ref<boolean>(SITE_DEFAULTS.maintenanceEnabled)
  const coverText = ref('')
  const coverAlbum=ref('')
  const coverAlbumFolders=ref<{name:string;n:number}[]>([])
  const coverAlbumsError=ref('')
  const coverAlbumOptions=computed(()=>[
    {value:'',label:'自定义图片地址（兼容旧配置）'},
    ...coverAlbumFolders.value.map(f=>({value:f.name,label:`站内相册 · ${f.name}（${f.n} 张）`})),
    ...(coverAlbum.value&&!coverAlbumFolders.value.some(f=>f.name===coverAlbum.value)?[{value:coverAlbum.value,label:`${coverAlbum.value}（相册不可用）`}]:[])
  ])
  const coverAlbumCount=computed(()=>coverAlbumFolders.value.find(f=>f.name===coverAlbum.value)?.n??0)
  const listUrl = ref('')
  const live2d = ref(true)
  const modelText = ref('')
  const statusOn = ref(true)
  const statusCur = ref('online')
  /** 自定义 HLS 去广告规则，留空用内置 */
  const adFilterCode = ref('')
  const defaultDark = ref<boolean>(SITE_DEFAULTS.defaultDark)
  const commentsOn = ref<boolean>(SITE_DEFAULTS.commentsEnabled)
  const rssOn = ref<boolean>(SITE_DEFAULTS.rssEnabled)

  /** 只展开当前选中状态的文案框，跟前台显示保持一致 */
  const curStatus = computed(() => STATUSES.find((s) => s.v === statusCur.value) ?? STATUSES[0])

  /** 头图同样允许站内相对路径，图打进 dist 就能跟站点一起走域名 */
  const coverPreview = computed(() =>
    coverText.value
      .split('\n')
      .map((s) => s.trim())
      .filter((s) => assetUrl(s)),
  )

  /** 和前台同一套口径：http(s) 或站内根路径，最多 8 个 */
  const rawModels = computed(() => live2dModelUrls(modelText.value))
  const modelPreview = computed(() => live2dModelSelection(modelText.value))
  const modelHint = computed(() => {
    const raw = rawModels.value
    if (!raw.length || (raw.length === 1 && raw[0] === DEFAULT_LIVE2D_MODEL)) return '默认使用小鲸鱼（Whale）'
    if (raw.length === 1) return '使用单个自定义模型'
    return '自定义多模型会按填写顺序加载'
  })

  /** 装饰插画的预览只在填了合法地址时挂 src，空串会让浏览器去请求一次当前页 */
  function hasAsset(v: string) {
    return !!assetUrl(v)
  }

  function collectValues(): Record<string, string> {
    const values: Record<string, string> = {}
    for (const f of ALL) values[f.key] = form[f.key] ?? ''
    values.live2d_enabled = String(live2d.value)
    values.live2d_position = form.live2d_position === 'right' ? 'right' : 'left'
    values.live2d_model = modelPreview.value.join('\n')
    values.status_enable = String(statusOn.value)
    values.status_current = statusCur.value
    // 头图只认 http(s) 地址，其余当没填
    values.cover_urls = JSON.stringify(coverPreview.value)
    values.cover_album = coverAlbum.value
    values.ad_filter_code = adFilterCode.value.trim()
    values.default_dark = String(defaultDark.value)
    values.comments_enabled = String(commentsOn.value)
    values.rss_enabled = String(rssOn.value)
    values.analytics_enabled = String(analyticsOn.value)
    values.custom_code_enabled = String(customCodeOn.value)
    values.maintenance_enabled = String(maintenanceOn.value)
    values.nav_menu = JSON.stringify(
      navItems.value
        .map((i) => ({
          label: i.label.trim().slice(0, 24),
          url: linkUrl(i.url),
          group: i.group === 'more' ? 'more' : 'main',
          newTab: !!i.newTab,
        }))
        .filter((i) => i.label && i.url),
    )
    values.tavern_url = (form.tavern_url || '').trim()
    for (const key of ['image_proxy', 'bangumi_api', 'asset_cdn_base', 'rom_cdn_base']) {
      values[key] = (form[key] || '').trim()
    }
    if (legacyConfigAvailable.value) {
      for (const key of METING_FIELDS) values[key] = (form[key] || '').trim()
    }
    return values
  }

  const currentValues = computed<Record<string, string>>(() => collectValues())
  const changedValues = computed<Record<string, string>>(() => {
    const out: Record<string, string> = {}
    if (loading.value || err.value) return out
    const cur = currentValues.value
    const snap = snapshot.value
    for (const [k, v] of Object.entries(cur)) {
      if (owned.has(k) && (snap[k] ?? '') !== v) out[k] = v
    }
    return out
  })
  const dirtyCount = computed(() => Object.keys(changedValues.value).length)
  const dirtyTabs = computed<Record<TabId, boolean>>(() => {
    const out = {} as Record<TabId, boolean>
    for (const tab of tabs) {
      out[tab.id] = TAB_KEYS[tab.id].some((key) => key in changedValues.value)
    }
    return out
  })
  const saveHint = computed(() => {
    if (dirtyCount.value > 0) return `有 ${dirtyCount.value} 项未保存`
    if (lastSavedAt.value) return `已保存 · ${lastSavedAt.value}`
    return '没有未保存的更改'
  })

  function nowLabel(): string {
    const d = new Date()
    const p = (n: number) => String(n).padStart(2, '0')
    return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
  }

  function tabButton(id: TabId): HTMLButtonElement | null {
    return tabListEl.value?.querySelector<HTMLButtonElement>(`[data-tab="${id}"]`) ?? null
  }

  function scrollTabIntoView(id: TabId, focus = false) {
    void nextTick(() => {
      const el = tabButton(id)
      if (!el) return
      if (focus) el.focus({ preventScroll: true })
      const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      el.scrollIntoView({ behavior: reduceMotion ? 'instant' : 'smooth', block: 'nearest', inline: 'center' })
    })
  }

  function selectTab(id: TabId) {
    activeTab.value = id
    scrollTabIntoView(id)
  }

  function focusTab(id: TabId) {
    activeTab.value = id
    scrollTabIntoView(id, true)
  }

  function onTabKeydown(e: KeyboardEvent, index: number) {
    let next = -1
    if (e.key === 'ArrowRight') next = (index + 1) % tabs.length
    else if (e.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = tabs.length - 1
    if (next < 0) return
    e.preventDefault()
    const id = tabs[next].id
    activeTab.value = id
    scrollTabIntoView(id, true)
  }

  function addNavItem(group: NavMenuEntry['group']) {
    if (navItems.value.length >= 30) return toast('导航菜单最多 30 项', 'err')
    navItems.value.push({ label: '', url: '', group, newTab: false })
  }

  function removeNavItem(index: number) {
    navItems.value.splice(index, 1)
  }

  function moveNavItem(index: number, dir: -1 | 1) {
    const items = navItems.value
    let target = index + dir
    while (items[target] && items[target].group !== items[index].group) target += dir
    if (!items[target]) return
    const item = items[index]
    items[index] = items[target]
    items[target] = item
  }

  function resetNav() {
    navItems.value = DEFAULT_NAV_MENU.map((item) => ({ ...item }))
  }

  async function load() {
    loading.value = true
    err.value = ''
    try {
      const [cfg, music] = await Promise.all([
        api<Record<string, string>>('/api/site-config', { cache: 'no-store' }),
        // 旧配置接口不可用时，仍可编辑其他分组，避免用默认值覆盖未读取的配置。
        scope !== 'extensions' ? null : api<Record<string, string>>('/api/blog/admin/config/music', { cache: 'no-store' })
          .catch((error) => {
            if (error?.status === 401 || error?.status === 403) throw error
            return null
          }),
      ])
      legacyConfigAvailable.value = music !== null
      coverAlbum.value = cfg.cover_album ?? ''
      if (scope === 'site') {
        try {
          const result = await api<{ folders: { name: string; n: number }[] }>('/api/extra/admin/albums')
          coverAlbumFolders.value = result.folders ?? []
        } catch (error: any) {
          if (error?.status === 401) throw error
          coverAlbumsError.value = '暂时无法读取相册清单'
        }
      }
      let coverUrls: string[]
      if (typeof cfg.cover_urls === 'string') {
        coverUrls = siteCoverUrls(cfg.cover_urls, 24)
      } else if(scope !== 'site' || coverAlbum.value) {
        coverUrls=[] // Never write the derived album list into manual configuration.
      } else {
        const cover = await api<{ urls: string[] }>('/api/cover-list')
        coverUrls = cover.urls || []
      }
      for (const f of ALL) form[f.key] = cfg[f.key] ?? ''
      form.home_card_style = homeCardStyle(cfg.home_card_style)
      form.site_font = siteFont(cfg.site_font)
      for (const key of Object.keys(DECORATIONS) as (keyof typeof DECORATIONS)[]) {
        form[key] = decorationPath(cfg, key)
      }
      form.live2d_position = cfg.live2d_position === 'right' ? 'right' : 'left'
      if (music) {
        for (const key of METING_FIELDS) form[key] = music[key] ?? ''
        form.music_server ||= 'netease'
        form.music_type ||= 'playlist'
        form.music_play_mode ||= 'list'
        form.music_volume ||= '0.7'
        form.music_autoplay ||= 'false'
      }
      live2d.value = cfg.live2d_enabled !== 'false'
      modelText.value = live2dModelUrls(cfg.live2d_model).join('\n')
      statusOn.value = cfg.status_enable !== 'false'
      statusCur.value = cfg.status_current || 'online'
      adFilterCode.value = cfg.ad_filter_code || ''
      defaultDark.value = siteDark(cfg.default_dark)
      commentsOn.value = siteFlag(cfg.comments_enabled, SITE_DEFAULTS.commentsEnabled)
      rssOn.value = siteFlag(cfg.rss_enabled, SITE_DEFAULTS.rssEnabled)
      analyticsOn.value = siteFlag(cfg.analytics_enabled, SITE_DEFAULTS.analyticsEnabled)
      customCodeOn.value = siteFlag(cfg.custom_code_enabled, SITE_DEFAULTS.customCodeEnabled)
      maintenanceOn.value = siteFlag(cfg.maintenance_enabled, SITE_DEFAULTS.maintenanceEnabled)
      navItems.value = parseNavEntries(cfg.nav_menu)
      coverText.value = coverUrls.join('\n')
      snapshot.value = collectValues()
      lastSavedAt.value = ''
    } catch (e: any) {
      if (e?.status === 401) return emit('unauthorized')
      err.value = e instanceof Error ? e.message : '加载失败'
    } finally {
      loading.value = false
    }
  }

  async function save() {
    if (loading.value || err.value || saving.value) return
    const issue = validateSettings(form, navItems.value, changedValues.value)
    if (issue) {
      focusTab(issue.tab)
      return toast(issue.message, 'err')
    }
    const changed = changedValues.value
    if (!Object.keys(changed).length) return toast('没有改动需要保存', 'info')

    // 保存期间仍可编辑，只确认本次请求已提交的值。
    const submitted = currentValues.value
    const rawCovers = coverText.value
    const rawModels = modelText.value
    const covers = coverPreview.value.join('\n')
    saving.value = true
    try {
      await put('/api/blog/admin/config', { values: changed })
      if (coverText.value === rawCovers) coverText.value = covers
      if (modelText.value === rawModels) modelText.value = submitted.live2d_model
      snapshot.value = submitted
      lastSavedAt.value = nowLabel()
      void refreshSiteConfig()
      toast('设置已保存', 'ok')
    } catch (e: any) {
      if (e?.status === 401) return emit('unauthorized')
      toast(e instanceof Error ? e.message : '保存失败', 'err')
    } finally {
      saving.value = false
    }
  }

  /** 从 GitHub 上的 JSON 清单导入头图。整批覆盖，所以同步完要重新读一遍 */
  async function syncList() {
    if(coverAlbum.value)return
    const url = listUrl.value.trim()
    if (!url) return toast('先填清单地址', 'err')

    syncing.value = true
    try {
      const r = await post<{ count: number; urls: string[] }>('/api/img/cover-sync', { url })
      coverText.value = (r.urls || []).join('\n')
      listUrl.value = ''
      void refreshSiteConfig()
      toast(`已同步 ${r.count} 张，记得点保存`, 'ok')
    } catch (e) {
      toast(e instanceof Error ? e.message : '同步失败', 'err')
    } finally {
      syncing.value = false
    }
  }

  async function clearCache() {
    if (clearing.value) return
    clearing.value = true
    try {
      const r = await post<{ ok: boolean; cleared: string[] }>('/api/blog/admin/cache/clear')
      const count = r.cleared?.length ?? 0
      toast(`缓存已清理${count ? `（${count} 项）` : ''}`, 'ok')
    } catch (e: any) {
      if (e?.status === 401) return emit('unauthorized')
      toast(e instanceof Error ? e.message : '清理失败', 'err')
    } finally {
      clearing.value = false
    }
  }

  onMounted(load)

  return {
    dirtyCount, saveHint, saving, save, loading, err, activeTab, selectTab, onTabKeydown,
    tabs, dirtyTabs, tabListEl,
    basic: {
      form,
    },
    profile: {
      form, statusOn, statusCur, curStatus,
    },
    nav: {
      navItems, moveNavItem, removeNavItem, addNavItem, resetNav, form,
    },
    home: {
      form, coverAlbum, coverAlbumOptions, syncing, coverAlbumsError, coverAlbumCount, coverText,
      coverPreview, listUrl, syncList, legacyConfigAvailable,
    },
    appearance: {
      live2d, modelText, modelPreview, modelHint, form, hasAsset, defaultDark,
    },
    seo: {
      form,
    },
    content: {
      form, commentsOn, rssOn,
    },
    code: {
      analyticsOn, form, customCodeOn, adFilterCode,
    },
    integrations: {
      form,
    },
    maintenance: {
      maintenanceOn, form, clearing, clearCache,
    },
  }
}

export type SiteModel = ReturnType<typeof useSiteSettings>
