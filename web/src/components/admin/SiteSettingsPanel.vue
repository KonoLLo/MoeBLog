<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import {
  ArrowDown,
  ArrowUp,
  Eraser,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
} from 'lucide-vue-next'
import { api, post, put } from '@/lib/api'
import { toast } from '@/lib/toast'
import {
  assetDisplayUrl,
  assetUrl,
  linkUrl,
  live2dModelUrls,
  normalizeLive2dBase,
  refreshSiteConfig,
  siteDark,
  siteFlag,
  SITE_DEFAULTS,
} from '@/lib/siteConfig'
import { DEFAULT_NAV_MENU, parseNavEntries, type NavMenuEntry } from '@/lib/nav'
import SelectMenu from '@/components/SelectMenu.vue'

const emit = defineEmits<{ unauthorized: [] }>()

const FIELDS = [
  { key: 'site_name', label: '站点名', placeholder: 'MoeBLog' },
  { key: 'site_slogan', label: '一句话介绍', placeholder: '一个人的二次元小站' },
  { key: 'profile_name', label: '昵称', placeholder: '你的昵称' },
  { key: 'profile_bio', label: '个性签名', placeholder: '你的个性签名' },
  { key: 'profile_url', label: '头像点击跳转', placeholder: '/about（站内路径或完整链接）' },
  { key: 'avatar_url', label: '头像地址', placeholder: 'https://…（留空用默认头像）' },
]

/** 和侧栏个人卡的状态徽章一一对应，改这里要同步 SideProfile.vue 的 STATUSES */
const STATUSES = [
  { v: 'online', n: '在线中', key: 'status_text_online' },
  { v: 'energetic', n: '元气满满', key: 'status_text_energetic' },
  { v: 'emo', n: 'emo中', key: 'status_text_emo' },
  { v: 'study', n: '学习中', key: 'status_text_study' },
  { v: 'busy', n: '忙碌中', key: 'status_text_busy' },
  { v: 'dnd', n: '请勿打扰', key: 'status_text_dnd' },
  { v: 'sleep', n: '睡觉中', key: 'status_text_sleep' },
  { v: 'away', n: '暂时离开', key: 'status_text_away' },
]
const STATUS_OPTIONS = STATUSES.map((s) => ({ value: s.v, label: s.n }))

const SOCIALS = [
  { key: 'social_github', label: 'GitHub', placeholder: 'https://github.com/你的用户名' },
  { key: 'social_bilibili', label: 'bilibili', placeholder: 'https://space.bilibili.com/123456' },
  { key: 'social_twitter', label: 'Twitter / X', placeholder: 'https://x.com/你的用户名' },
  { key: 'social_qq', label: 'QQ', placeholder: 'tencent://message/?uin=123456' },
  { key: 'social_email', label: '邮箱', placeholder: 'mailto:you@example.com' },
]

const HITOKOTO = [
  { key: 'hitokoto_api', label: '一言接口', placeholder: '留空用 https://v1.hitokoto.cn/' },
  { key: 'hitokoto_fallback_text', label: '获取失败文案', placeholder: '世界很大，开心第一。' },
  { key: 'hitokoto_fallback_source', label: '获取失败来源', placeholder: '留空不显示来源' },
]

/**
 * 装饰插画槽位。站内不自带任何插画，也不生成带平台标识的图，
 * 所以这三格就是给访客页面准备的贴图位：填了才渲染，留空完全不占地方。
 */
const DECOS = [
  { key: 'deco_hero_url', label: '头图立绘', placeholder: 'https://… 或 /deco/…（贴在头图右下角）' },
  { key: 'deco_bg_url', label: '背景插画', placeholder: 'https://… 或 /deco/…（贴在视口右下角，属背景层）' },
  { key: 'deco_footer_url', label: '页脚剪影', placeholder: 'https://… 或 /deco/…（建议透明底 PNG）' },
]

const SEO_FIELDS = [
  { key: 'site_description', label: '站点描述', placeholder: '用于 meta description，留空回退一句话介绍', maxlength: 300 },
  { key: 'site_keywords', label: '站点关键词', placeholder: '二次元, 博客, 个人站（留空不输出）', maxlength: 300 },
  { key: 'site_url', label: '站点地址', placeholder: 'https://example.com（用于 canonical / sitemap / robots）', maxlength: 300 },
  { key: 'site_logo_url', label: '站点 Logo', placeholder: 'https://… 或 /logo.png（留空用默认图标）', maxlength: 500 },
  { key: 'site_favicon_url', label: 'Favicon', placeholder: 'https://… 或 /favicon.svg（留空用默认）', maxlength: 500 },
]

const FOOTER_FIELDS = [
  { key: 'footer_copyright', label: '版权文案', placeholder: '留空自动生成，填写后原样显示', maxlength: 300 },
  { key: 'footer_icp', label: 'ICP 备案号', placeholder: '如 粤ICP备12345678号（留空不显示）', maxlength: 100 },
  { key: 'footer_since', label: '建站年份', placeholder: '如 2024（用于版权年份区间）', maxlength: 4 },
]

const APPEARANCE_FIELDS = [
  { key: 'default_hue', label: '默认主题色相', placeholder: '345（0–360，留空用 345）', maxlength: 4 },
]

const BLOG_FIELDS = [
  { key: 'posts_per_page', label: '每页文章数', placeholder: '10（1–50）', maxlength: 3 },
  { key: 'comment_max_length', label: '评论最大字数', placeholder: '600（1–5000）', maxlength: 5 },
  { key: 'comment_author_max_length', label: '昵称最大字数', placeholder: '24（1–50）', maxlength: 3 },
]

const RSS_FIELDS = [{ key: 'rss_limit', label: 'RSS 输出篇数', placeholder: '50（0–200，0 等同关闭）', maxlength: 4 }]

const TAVERN_FIELDS = [
  {
    key: 'tavern_url',
    label: '酒馆地址',
    placeholder: 'https://tavern.example.com/（留空不显示酒馆入口和页面）',
    maxlength: 500,
  },
]

const HERO_FIELDS = [
  { key: 'hero_title', label: '主标题', placeholder: '留空不显示，例如：欢迎来到 MoeBLog', maxlength: 80 },
  { key: 'hero_subtitle', label: '副标题', placeholder: '显示在主标题下方，留空不显示', maxlength: 160 },
  { key: 'hero_primary_text', label: '主按钮文案', placeholder: '例如：开始阅读（留空不显示）', maxlength: 24 },
  { key: 'hero_primary_url', label: '主按钮链接', placeholder: '/blog/ 或 https://…', maxlength: 300 },
  { key: 'hero_secondary_text', label: '次按钮文案', placeholder: '例如：关于本站（留空不显示）', maxlength: 24 },
  { key: 'hero_secondary_url', label: '次按钮链接', placeholder: '/about/ 或 https://…', maxlength: 300 },
]

const VERIFY_FIELDS = [
  { key: 'site_verify_google', label: 'Google 站点验证', placeholder: 'google-site-verification 的 content 值', maxlength: 200 },
  { key: 'site_verify_bing', label: 'Bing 站点验证', placeholder: 'msvalidate.01 的 content 值', maxlength: 200 },
  { key: 'site_verify_baidu', label: '百度站点验证', placeholder: 'baidu-site-verification 的 content 值', maxlength: 200 },
]

const ANALYTICS_FIELDS = [
  {
    key: 'analytics_head',
    label: 'Head 统计代码',
    placeholder: '<script defer src="https://…"><\/script>\n或直接填写 JS 代码',
    hint: '注入到 <head>，适合统计脚本、第三方验证或 CDN 脚本；支持完整标签或纯 JS，单段最多 20000 字符。',
  },
  {
    key: 'analytics_body',
    label: 'Body 统计代码',
    placeholder: '<script>…<\/script>\n或直接填写 JS 代码',
    hint: '注入到 <body> 末尾，适合需要等节点就绪的统计脚本；同样支持完整标签或纯 JS。',
  },
]

const CUSTOM_FIELDS = [
  {
    key: 'custom_css',
    label: '自定义 CSS',
    placeholder: 'body {\n  letter-spacing: 0.01em;\n}',
    hint: '以前台 <style> 注入，留空不加载；后台页面不会应用这些样式。',
  },
  {
    key: 'custom_js',
    label: '自定义 JS',
    placeholder: 'console.log("MoeBLog ready")',
    hint: '以前台 <script> 注入，留空不加载；适合小脚本或第三方初始化代码。',
  },
]

const MAINT_FIELDS = [
  { key: 'maintenance_title', label: '维护页标题', placeholder: '站点维护中', maxlength: 60 },
  { key: 'maintenance_message', label: '维护提示文案', placeholder: '站点正在维护升级，请稍后再来。', maxlength: 300 },
]

const ALL = [
  ...FIELDS,
  ...SOCIALS,
  ...STATUSES.map((s) => ({ key: s.key })),
  ...HITOKOTO,
  ...DECOS,
  ...SEO_FIELDS,
  ...FOOTER_FIELDS,
  ...APPEARANCE_FIELDS,
  ...BLOG_FIELDS,
  ...RSS_FIELDS,
  ...TAVERN_FIELDS,
  { key: 'live2d_base' },
  ...HERO_FIELDS,
  { key: 'hero_carousel_seconds' },
  ...VERIFY_FIELDS,
  ...ANALYTICS_FIELDS,
  ...CUSTOM_FIELDS,
  ...MAINT_FIELDS,
]

const NAV_GROUP_OPTIONS = [
  { value: 'main', label: '主菜单' },
  { value: 'more', label: '更多菜单' },
]

const form = reactive<Record<string, string>>({})
const loading = ref(true)
const saving = ref(false)
const syncing = ref(false)
const clearing = ref(false)
const err = ref('')
/** 上次加载或保存成功后的表单快照，保存时只提交改动过的键 */
let snapshot: Record<string, string> = {}

const navItems = ref<NavMenuEntry[]>([])
const analyticsOn = ref(SITE_DEFAULTS.analyticsEnabled)
const customCodeOn = ref(SITE_DEFAULTS.customCodeEnabled)
const maintenanceOn = ref(SITE_DEFAULTS.maintenanceEnabled)
const coverText = ref('')
const listUrl = ref('')
const live2d = ref(true)
const modelText = ref('')
const statusOn = ref(true)
const statusCur = ref('online')
/** 自定义 HLS 去广告规则，留空用内置 */
const adFilterCode = ref('')
const defaultDark = ref(SITE_DEFAULTS.defaultDark)
const commentsOn = ref(SITE_DEFAULTS.commentsEnabled)
const rssOn = ref(SITE_DEFAULTS.rssEnabled)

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
const modelPreview = computed(() => live2dModelUrls(modelText.value))
const buildLive2dBase = normalizeLive2dBase(import.meta.env.VITE_LIVE2D_BASE)
const live2dBase = computed(() => normalizeLive2dBase(form.live2d_base) || buildLive2dBase)
const live2dBaseMissing = computed(() => !loading.value && !live2dBase.value)

/** 装饰插画的预览只在填了合法地址时挂 src，空串会让浏览器去请求一次当前页 */
function hasAsset(v: string) {
  return !!assetUrl(v)
}

function collectValues(): Record<string, string> {
  const values: Record<string, string> = {}
  for (const f of ALL) values[f.key] = form[f.key] ?? ''
  values.live2d_enabled = String(live2d.value)
  values.live2d_model = modelPreview.value.join('\n')
  values.live2d_base = normalizeLive2dBase(form.live2d_base)
  values.status_enable = String(statusOn.value)
  values.status_current = statusCur.value
  // 头图只认 http(s) 地址，其余当没填
  values.cover_urls = JSON.stringify(coverPreview.value)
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
  return values
}

function addNavItem() {
  if (navItems.value.length >= 30) return toast('导航菜单最多 30 项', 'err')
  navItems.value.push({ label: '', url: '', group: 'more', newTab: false })
}

function removeNavItem(index: number) {
  navItems.value.splice(index, 1)
}

function moveNavItem(index: number, dir: -1 | 1) {
  const target = index + dir
  if (target < 0 || target >= navItems.value.length) return
  const [item] = navItems.value.splice(index, 1)
  navItems.value.splice(target, 0, item)
}

function resetNav() {
  navItems.value = DEFAULT_NAV_MENU.map((item) => ({ ...item }))
}

function validateTavern(): string {
  const raw = (form.tavern_url || '').trim()
  if (!raw) return ''
  try {
    const u = new URL(raw)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '酒馆地址只支持 http(s) 链接'
    if (u.username || u.password) return '酒馆地址不能包含用户名或密码'
  } catch {
    return '酒馆地址格式不正确'
  }
  return ''
}

function validateLive2dBase(): string {
  const raw = (form.live2d_base || '').trim()
  if (!raw) return ''
  return normalizeLive2dBase(raw) ? '' : '看板娘脚本目录需为 http(s) 地址或以 / 开头的站内路径'
}

function validateNav(): string {
  let count = 0
  for (const item of navItems.value) {
    const label = item.label.trim()
    const url = item.url.trim()
    if (!label && !url) continue
    if (!label) return '导航菜单里有未填写名称的项'
    if (!url || !linkUrl(url)) return `导航链接不合法：${url || '（空）'}`
    count++
  }
  if (!count) return '导航菜单至少保留一项'
  if (count > 30) return '导航菜单最多 30 项'
  return ''
}

async function load() {
  loading.value = true
  err.value = ''
  try {
    const [cfg, cover] = await Promise.all([
      api<Record<string, string>>('/api/site-config', { cache: 'no-store' }),
      api<{ urls: string[] }>('/api/cover-list'),
    ])
    for (const f of ALL) form[f.key] = cfg[f.key] ?? ''
    live2d.value = cfg.live2d_enabled !== 'false'
    modelText.value = cfg.live2d_model || ''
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
    coverText.value = (cover.urls || []).join('\n')
    snapshot = collectValues()
  } catch (e: any) {
    if (e?.status === 401) return emit('unauthorized')
    err.value = e instanceof Error ? e.message : '加载失败'
  } finally {
    loading.value = false
  }
}

async function save() {
  if (saving.value) return
  const navErr = validateNav()
  if (navErr) return toast(navErr, 'err')
  const tavernErr = validateTavern()
  if (tavernErr) return toast(tavernErr, 'err')
  const live2dBaseErr = validateLive2dBase()
  if (live2dBaseErr) return toast(live2dBaseErr, 'err')
  saving.value = true
  const urls = coverPreview.value
  const models = modelPreview.value.join('\n')
  const values = collectValues()
  const changed: Record<string, string> = {}
  for (const [k, v] of Object.entries(values)) {
    if (snapshot[k] !== v) changed[k] = v
  }
  if (!Object.keys(changed).length) {
    toast('没有改动需要保存', 'info')
    saving.value = false
    return
  }

  try {
    await put('/api/blog/admin/config', { values: changed })
    coverText.value = urls.join('\n')
    modelText.value = models
    form.live2d_base = values.live2d_base
    snapshot = { ...snapshot, ...values }
    void refreshSiteConfig()
    toast('已保存，刷新页面就能看到', 'ok')
  } catch (e) {
    toast(e instanceof Error ? e.message : '保存失败', 'err')
  } finally {
    saving.value = false
  }
}

/** 从 GitHub 上的 JSON 清单导入头图。整批覆盖，所以同步完要重新读一遍 */
async function syncList() {
  const url = listUrl.value.trim()
  if (!url) return toast('先填清单地址', 'err')

  syncing.value = true
  try {
    const r = await post<{ count: number }>('/api/img/cover-sync', { url })
    const cover = await api<{ urls: string[] }>('/api/cover-list')
    coverText.value = (cover.urls || []).join('\n')
    listUrl.value = ''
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
</script>

<template>
  <div>
    <div class="adm-head">
      <div>
        <h2>站点设置</h2>
        <p>侧栏个人卡、关于页、页脚和首页头图显示的内容</p>
      </div>
      <div class="adm-tools">
        <button class="btn btn-sm" :disabled="saving" @click="save">
          <Loader2 v-if="saving" class="size-4 animate-spin" />
          <Save v-else class="size-4" />
          保存
        </button>
      </div>
    </div>

    <div v-if="loading" class="card flex items-center justify-center gap-2 py-16 text-faint">
      <Loader2 class="size-5 animate-spin" />加载中…
    </div>
    <div v-else-if="err" class="card empty">{{ err }}</div>

    <template v-else>
      <section class="card mb-4 p-5">
        <h3 class="h-sec mb-4">基本资料</h3>
        <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div v-for="f in FIELDS" :key="f.key" class="field !mb-0">
            <label>{{ f.label }}</label>
            <input v-model="form[f.key]" class="inp" :placeholder="f.placeholder" maxlength="300" />
          </div>
        </div>
      </section>

      <section class="card mb-4 p-5">
        <h3 class="h-sec mb-4">站点基础 / SEO</h3>
        <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div v-for="f in SEO_FIELDS" :key="f.key" class="field !mb-0">
            <label>{{ f.label }}</label>
            <input v-model="form[f.key]" class="inp" :placeholder="f.placeholder" :maxlength="f.maxlength" />
          </div>
        </div>
        <p class="mt-3 text-[12px] leading-relaxed text-faint">
          站点地址用于 canonical、robots.txt 和 sitemap.xml；留空时不输出 canonical，robots/sitemap
          使用当前请求域名兜底。Logo 显示在导航栏，Favicon 留空用默认图标。
        </p>
      </section>

      <section class="card mb-4 p-5">
        <h3 class="h-sec mb-4">站点验证</h3>
        <div class="grid grid-cols-1 gap-3 md:grid-cols-3">
          <div v-for="f in VERIFY_FIELDS" :key="f.key" class="field !mb-0">
            <label>{{ f.label }}</label>
            <input v-model="form[f.key]" class="inp" :placeholder="f.placeholder" :maxlength="f.maxlength" />
          </div>
        </div>
        <p class="mt-3 text-[12px] leading-relaxed text-faint">
          留空不输出；填写后会在前台页面 <code>&lt;head&gt;</code> 输出对应的验证 meta，后台页面不输出。
        </p>
      </section>

      <section class="card mb-4 p-5">
        <h3 class="h-sec mb-4">社交链接</h3>
        <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div v-for="f in SOCIALS" :key="f.key" class="field !mb-0">
            <label>{{ f.label }}</label>
            <input v-model="form[f.key]" class="inp" :placeholder="f.placeholder" maxlength="300" />
          </div>
        </div>
        <p class="mt-3 text-[12px] leading-relaxed text-faint">
          留空的那个图标不会显示在个人卡上。
        </p>
      </section>

      <section class="card mb-4 p-5">
        <h3 class="h-sec mb-4">在线状态</h3>
        <div class="kv">
          <span>显示状态徽章</span>
          <button class="sw" :class="{ on: statusOn }" @click="statusOn = !statusOn"><i></i></button>
        </div>
        <template v-if="statusOn">
          <div class="field mt-4">
            <label>当前状态</label>
            <SelectMenu v-model="statusCur" block :options="STATUS_OPTIONS" />
          </div>
          <div class="field">
            <label>{{ curStatus.n }}的文案</label>
            <input
              v-model="form[curStatus.key]"
              class="inp"
              :placeholder="curStatus.n"
              maxlength="10"
            />
          </div>
        </template>
        <p class="mt-3 text-[12px] leading-relaxed text-faint">
          徽章显示在侧栏昵称右侧，鼠标悬停能看到文案。登录后台后在侧栏直接点徽章也能切换。
        </p>
      </section>

      <section class="card mb-4 p-5">
        <h3 class="h-sec mb-4">一言</h3>
        <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div v-for="f in HITOKOTO" :key="f.key" class="field !mb-0">
            <label>{{ f.label }}</label>
            <input v-model="form[f.key]" class="inp" :placeholder="f.placeholder" maxlength="300" />
          </div>
        </div>
        <p class="mt-3 text-[12px] leading-relaxed text-faint">
          接口不通或超时就用「获取失败文案」顶上，侧栏不会出现空白块。
        </p>
      </section>

      <section class="card mb-4 p-5">
        <h3 class="h-sec mb-4">页脚</h3>
        <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div v-for="f in FOOTER_FIELDS" :key="f.key" class="field !mb-0">
            <label>{{ f.label }}</label>
            <input v-model="form[f.key]" class="inp" :placeholder="f.placeholder" :maxlength="f.maxlength" />
          </div>
        </div>
        <p class="mt-3 text-[12px] leading-relaxed text-faint">
          版权文案留空时自动按「© 建站年份–当前年 站点名」生成；ICP 备案号显示在页脚并链接到工信部备案系统。
        </p>
      </section>

      <section class="card mb-4 p-5">
        <h3 class="h-sec mb-4">导航菜单</h3>
        <div class="nav-editor">
          <div v-for="(item, i) in navItems" :key="i" class="nav-row">
            <div class="nav-group">
              <SelectMenu v-model="item.group" block :options="NAV_GROUP_OPTIONS" />
            </div>
            <input
              v-model="item.label"
              class="inp nav-label"
              placeholder="菜单名称"
              maxlength="24"
              aria-label="菜单名称"
            />
            <input
              v-model="item.url"
              class="inp nav-url"
              placeholder="/about/ 或 https://…"
              maxlength="300"
              aria-label="菜单链接"
            />
            <label class="nav-newtab">
              <input v-model="item.newTab" type="checkbox" class="adm-cb" />
              新窗口
            </label>
            <div class="nav-ops">
              <button
                class="nav-op"
                type="button"
                title="上移"
                :disabled="i === 0"
                @click="moveNavItem(i, -1)"
              >
                <ArrowUp class="size-4" />
              </button>
              <button
                class="nav-op"
                type="button"
                title="下移"
                :disabled="i === navItems.length - 1"
                @click="moveNavItem(i, 1)"
              >
                <ArrowDown class="size-4" />
              </button>
              <button class="nav-op danger" type="button" title="删除" @click="removeNavItem(i)">
                <Trash2 class="size-4" />
              </button>
            </div>
          </div>
        </div>
        <div class="mt-3 flex flex-wrap items-center gap-2">
          <button class="btn btn-sm" type="button" @click="addNavItem">
            <Plus class="size-4" />添加菜单项
          </button>
          <button class="btn btn-sm btn-ghost" type="button" @click="resetNav">
            <RotateCcw class="size-4" />恢复默认
          </button>
        </div>
        <p class="mt-3 text-[12px] leading-relaxed text-faint">
          主菜单显示在导航栏，更多菜单收进「更多」下拉；最多 30 项。链接支持站内路径（如 /about/）、完整
          http(s) 地址以及 mailto/tel，勾选「新窗口」后外链在新标签页打开。调整后点击右上角保存，前台导航立即更新。
          未配置酒馆地址时，前台不会显示酒馆入口。
        </p>
      </section>

      <section class="card mb-4 p-5">
        <h3 class="h-sec mb-4">酒馆</h3>
        <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div v-for="f in TAVERN_FIELDS" :key="f.key" class="field !mb-0">
            <label>{{ f.label }}</label>
            <input v-model="form[f.key]" class="inp" :placeholder="f.placeholder" :maxlength="f.maxlength" />
          </div>
        </div>
        <p class="mt-3 text-[12px] leading-relaxed text-faint">
          填自托管 SillyTavern 的地址并保存后，前台导航出现「酒馆」入口，<code>/tavern/</code> 用 iframe
          嵌入该地址；留空则不显示入口，直接访问只显示未配置提示。支持 http(s)，建议使用 HTTPS（HTTPS
          站点嵌入 http 地址会被浏览器拦截）；保存后无需重新构建，刷新页面即可生效。酒馆反代需允许本站作为父页面
          （不要返回 <code>X-Frame-Options: DENY/SAMEORIGIN</code>，并让 CSP frame-ancestors 包含本站域名）。
        </p>
      </section>

      <section class="card mb-4 p-5">
        <h3 class="h-sec mb-4">首页文案</h3>
        <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div v-for="f in HERO_FIELDS" :key="f.key" class="field !mb-0">
            <label>{{ f.label }}</label>
            <input v-model="form[f.key]" class="inp" :placeholder="f.placeholder" :maxlength="f.maxlength" />
          </div>
        </div>
        <p class="mt-3 text-[12px] leading-relaxed text-faint">
          只在首页大横幅显示；标题、副标题、按钮文案全部留空时不渲染任何额外节点，保持原有头图效果。
          按钮必须同时填写文案和合法链接才会显示，链接支持站内路径或 http(s) 地址。
        </p>
      </section>

      <section class="card mb-4 p-5">
        <h3 class="h-sec mb-4">首页轮播图</h3>
        <div class="field">
          <label>图片地址，一行一个</label>
          <textarea
            v-model="coverText"
            class="ta !min-h-[180px]"
            placeholder="https://example.com/banner-1.jpg&#10;https://example.com/banner-2.jpg"
          ></textarea>
        </div>
        <div class="field max-w-[240px]">
          <label>轮播间隔（秒）</label>
          <input
            v-model="form.hero_carousel_seconds"
            class="inp"
            placeholder="6.5（2–60）"
            maxlength="4"
          />
        </div>
        <p class="mt-2 text-[12px] leading-relaxed text-faint">
          留空则用默认的渐变底；多于一张时轮播，间隔默认 6.5 秒，可在上方调整（范围 2–60 秒）。
          图片建议 16:9 或更宽的横图。
        </p>

        <div v-if="coverPreview.length" class="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
          <img
            v-for="(u, i) in coverPreview"
            :key="i"
            :src="assetDisplayUrl(u)"
            alt=""
            referrerpolicy="no-referrer"
            class="aspect-video w-full rounded-md border border-line object-cover"
          />
        </div>

        <div class="mt-5 border-t border-line pt-4">
          <div class="field">
            <label>从 GitHub 清单同步（会覆盖上面的地址）</label>
            <div class="flex flex-col gap-2 sm:flex-row">
              <input
                v-model="listUrl"
                class="inp flex-1"
                placeholder="https://raw.githubusercontent.com/…/list.json"
              />
              <button class="btn btn-sm shrink-0" :disabled="syncing" @click="syncList">
                <Loader2 v-if="syncing" class="size-4 animate-spin" />
                <RefreshCw v-else class="size-4" />
                同步清单
              </button>
            </div>
          </div>
          <p class="mt-2 text-[12px] leading-relaxed text-faint">
            清单支持纯数组、<code>{images:[...]}</code>、按分类分组三种格式。同步后首页随机图
            <code>/api/random-cover</code> 也从这份清单里挑，加图只改 GitHub 仓库、不用重新部署。
          </p>
        </div>
      </section>

      <section class="card mb-4 p-5">
        <h3 class="h-sec mb-4">外观</h3>
        <div class="kv">
          <span>看板娘</span>
          <button class="sw" :class="{ on: live2d }" @click="live2d = !live2d"><i></i></button>
        </div>
        <p class="mt-2 text-[12px] leading-relaxed text-faint">
          关掉后前台不再加载 Live2D 的脚本和模型，移动端建议关。看板娘脚本目录可在下方填写，保存后无需重新构建；
          也可在构建时配置 <code>VITE_LIVE2D_BASE</code>，两处都未配置时不会加载看板娘。
        </p>
        <p v-if="live2dBaseMissing" class="mt-2 text-[12px] leading-relaxed text-err">
          当前未配置看板娘脚本目录，前台不会加载看板娘脚本；请在下方「看板娘脚本目录」填写，或设置构建环境变量
          <code>VITE_LIVE2D_BASE</code> 后重新构建。
        </p>

        <div class="field mt-4">
          <label>看板娘脚本目录</label>
          <input
            v-model="form.live2d_base"
            class="inp"
            placeholder="https://你的存储/live2d/ 或 /live2d/"
            maxlength="500"
          />
          <p class="mt-2 text-[12px] leading-relaxed text-faint">
            需包含 <code>pio.css</code>、<code>TweenLite.js</code>、<code>live2dcubismcore.min.js</code>、
            <code>pixi.min.js</code>、<code>cubism4.min.js</code>、<code>pio.js</code>、<code>pio_sdk4.js</code>、
            <code>load.js</code>；支持完整 http(s) 地址或站内根路径（以 / 开头、以 / 结尾），保存后刷新前台生效。
          </p>
        </div>

        <div v-if="live2d" class="field mt-4">
          <label>看板娘模型，一行一个 model3.json 地址</label>
          <textarea
            v-model="modelText"
            class="ta !min-h-[110px]"
            placeholder="/deco/你的模型/xxx.model3.json&#10;https://你的存储/live2d/Diana/Diana.model3.json"
          ></textarea>
          <p class="mt-2 text-[12px] leading-relaxed text-faint">
            支持站内根路径（如 <code>/deco/.../xxx.model3.json</code>）或完整 http(s) 地址；留空则用看板娘脚本里内置的模型。填多个时，点模型旁的换肤按钮可以轮流切。仓库 <code>public/</code> 下的文件（含不进入构建产物的 <code>public/deco/DeepSeek</code>）生产环境会自动走 CDN，也可填独立静态托管地址。
          </p>
          <div v-if="modelPreview.length" class="mt-2 flex flex-wrap gap-1.5">
            <span v-for="(u, i) in modelPreview" :key="i" class="chip" :title="u">
              {{ u.replace(/^https?:\/\//, '').slice(0, 42) }}
            </span>
            <span v-if="modelPreview.length < 2" class="chip">只配了 1 个，换肤按钮不会出现</span>
          </div>
        </div>
      </section>

      <section class="card mb-4 p-5">
        <h3 class="h-sec mb-4">装饰插画</h3>
        <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div v-for="f in DECOS" :key="f.key" class="field !mb-0">
            <label>{{ f.label }}</label>
            <input v-model="form[f.key]" class="inp" :placeholder="f.placeholder" maxlength="500" />
          </div>
        </div>
        <p class="mt-3 text-[12px] leading-relaxed text-faint">
          三格留空就完全不渲染，不会给你留空框。头图立绘建议竖构图、透明底，最高显示 200px；
          背景插画贴在视口右下角、压在内容层下面，属于背景的一部分，不可点击也不会动，
          建议透明底 PNG、宽 280px 以内，窄于 820px 不显示；页脚剪影用透明底 PNG，最高 64px。
        </p>
        <div class="mt-3 flex flex-wrap gap-3">
          <img
            v-for="f in DECOS"
            :key="f.key + '-pv'"
            v-show="hasAsset(form[f.key])"
            :src="assetDisplayUrl(form[f.key])"
            :alt="f.label"
            referrerpolicy="no-referrer"
            class="h-16 rounded-md border border-line bg-surface-2 object-contain"
          />
        </div>
      </section>

      <section class="card mb-4 p-5">
        <h3 class="h-sec mb-4">默认外观</h3>
        <div class="kv">
          <span>默认暗色模式</span>
          <button class="sw" :class="{ on: defaultDark }" @click="defaultDark = !defaultDark"><i></i></button>
        </div>
        <div class="field mt-4">
          <label>默认主题色相</label>
          <input v-model="form.default_hue" class="inp" placeholder="345（0–360，留空用 345）" maxlength="4" />
        </div>
        <p class="mt-3 text-[12px] leading-relaxed text-faint">
          仅影响没有本地外观偏好的首次访问，已有访客自己保存的主题色和亮暗模式不会被覆盖。
        </p>
      </section>

      <section class="card mb-4 p-5">
        <h3 class="h-sec mb-4">博客与评论</h3>
        <div class="grid grid-cols-1 gap-3 md:grid-cols-3">
          <div v-for="f in BLOG_FIELDS" :key="f.key" class="field !mb-0">
            <label>{{ f.label }}</label>
            <input v-model="form[f.key]" class="inp" :placeholder="f.placeholder" :maxlength="f.maxlength" />
          </div>
        </div>
        <div class="kv mt-4">
          <span>开启评论</span>
          <button class="sw" :class="{ on: commentsOn }" @click="commentsOn = !commentsOn"><i></i></button>
        </div>
        <p class="mt-3 text-[12px] leading-relaxed text-faint">
          关闭评论后前台隐藏评论区，评论接口也会拒绝新评论；字数限制前后端同时生效。
        </p>
      </section>

      <section class="card mb-4 p-5">
        <h3 class="h-sec mb-4">RSS</h3>
        <div class="kv">
          <span>开启 RSS 订阅</span>
          <button class="sw" :class="{ on: rssOn }" @click="rssOn = !rssOn"><i></i></button>
        </div>
        <div class="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
          <div v-for="f in RSS_FIELDS" :key="f.key" class="field !mb-0">
            <label>{{ f.label }}</label>
            <input v-model="form[f.key]" class="inp" :placeholder="f.placeholder" :maxlength="f.maxlength" />
          </div>
        </div>
        <p class="mt-3 text-[12px] leading-relaxed text-faint">
          /rss.xml 输出最新已发布文章；关闭开关或篇数填 0 时返回 404，默认输出 50 篇。
        </p>
      </section>

      <section class="card mb-4 p-5">
        <h3 class="h-sec mb-4">统计代码</h3>
        <div class="kv">
          <span>在前台注入统计代码</span>
          <button class="sw" :class="{ on: analyticsOn }" @click="analyticsOn = !analyticsOn"><i></i></button>
        </div>
        <div class="mt-4 grid grid-cols-1 gap-4">
          <div v-for="f in ANALYTICS_FIELDS" :key="f.key" class="field !mb-0">
            <label>{{ f.label }}</label>
            <textarea
              v-model="form[f.key]"
              class="ta !min-h-[120px] font-mono text-[12.5px]"
              :placeholder="f.placeholder"
              maxlength="20000"
            ></textarea>
            <p class="mt-1 text-[12px] leading-relaxed text-faint">{{ f.hint }}</p>
          </div>
        </div>
        <p class="mt-3 text-[12px] leading-relaxed text-faint">
          仅在开关开启且访问前台页面时注入；后台页面、酒馆工作区和关闭开关时都不会输出。保存后最迟一分钟生效，
          可点底部「一键清理缓存」加速。
        </p>
      </section>

      <section class="card mb-4 p-5">
        <h3 class="h-sec mb-4">自定义 CSS / JS</h3>
        <div class="kv">
          <span>在前台注入自定义样式和脚本</span>
          <button class="sw" :class="{ on: customCodeOn }" @click="customCodeOn = !customCodeOn"><i></i></button>
        </div>
        <div class="mt-4 grid grid-cols-1 gap-4">
          <div v-for="f in CUSTOM_FIELDS" :key="f.key" class="field !mb-0">
            <label>{{ f.label }}</label>
            <textarea
              v-model="form[f.key]"
              class="ta !min-h-[120px] font-mono text-[12.5px]"
              :placeholder="f.placeholder"
              maxlength="20000"
            ></textarea>
            <p class="mt-1 text-[12px] leading-relaxed text-faint">{{ f.hint }}</p>
          </div>
        </div>
        <p class="mt-3 text-[12px] leading-relaxed text-faint">
          与统计代码独立开关；只在开关开启且访问前台页面时注入，后台页面不会加载。
        </p>
      </section>

      <section class="card mb-4 p-5">
        <h3 class="h-sec mb-4">维护模式</h3>
        <div class="kv">
          <span>开启维护模式</span>
          <button class="sw" :class="{ on: maintenanceOn }" @click="maintenanceOn = !maintenanceOn"><i></i></button>
        </div>
        <div class="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
          <div v-for="f in MAINT_FIELDS" :key="f.key" class="field !mb-0" :class="{ 'md:col-span-2': f.key === 'maintenance_message' }">
            <label>{{ f.label }}</label>
            <textarea
              v-if="f.key === 'maintenance_message'"
              v-model="form[f.key]"
              class="ta !min-h-[92px]"
              :placeholder="f.placeholder"
              :maxlength="f.maxlength"
            ></textarea>
            <input
              v-else
              v-model="form[f.key]"
              class="inp"
              :placeholder="f.placeholder"
              :maxlength="f.maxlength"
            />
          </div>
        </div>
        <p class="mt-3 text-[12px] leading-relaxed text-faint">
          开启后非管理员访问前台会看到维护提示页（HTTP 503），前台接口返回维护提示；后台
          <code>/admin/</code>、登录接口和已登录管理员不受限。关闭并保存后恢复。
        </p>
      </section>

      <section class="card mb-4 p-5">
        <h3 class="h-sec mb-4">播放去广告</h3>
        <p class="mb-3 text-[12.5px] leading-relaxed text-faint">
          内置规则已经在用：丢掉地址含广告关键字（sponsor、/ad/、/ads/、advert、advertisement、/adjump、redtraffic）的分段，
          并跳过 #EXT-X-DISCONTINUITY。填了这里就以你的代码为准，内置规则不再介入。
        </p>

        <div class="field">
          <label>自定义规则（可选）</label>
          <textarea
            v-model="adFilterCode"
            class="ta !min-h-[130px] font-mono text-[12.5px]"
            placeholder="function run(m3u8) {
  return m3u8.split('\n').filter(function (l) {
    return !/xxx\.ts/.test(l)
  }).join('\n')
}"
          ></textarea>
          <p class="mt-2 text-[12px] leading-relaxed text-faint">
            要定义 <code>function run(m3u8)</code>，返回处理后的播放列表字符串。留空、执行报错、或者返回值不像播放列表，
            都会自动退回内置规则，不会把流清空。
          </p>
          <p class="mt-1 text-[12px] leading-relaxed text-faint">
            这段代码会随站点配置下发给每个访客，控制在几 KB 内；改完最迟一分钟生效。
          </p>
        </div>
      </section>

      <section class="card p-5">
        <h3 class="h-sec mb-4">缓存维护</h3>
        <p class="text-[12.5px] leading-relaxed text-faint">
          清空服务端 KV 缓存：站点配置、文章元信息、漫画/小说源清单、代理规则、播放地址解析、
          首页/豆瓣/搜索缓存等。清完后下一次请求会重新从数据库读取最新配置。
        </p>
        <div class="mt-4 flex flex-wrap items-center gap-2">
          <button class="btn btn-sm btn-ghost" type="button" :disabled="clearing" @click="clearCache">
            <Loader2 v-if="clearing" class="size-4 animate-spin" />
            <Eraser v-else class="size-4" />
            一键清理缓存
          </button>
        </div>
      </section>
    </template>
  </div>
</template>

<style scoped>
.nav-editor {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.nav-row {
  display: grid;
  grid-template-columns: 124px 140px minmax(0, 1fr) auto auto;
  gap: 8px;
  align-items: center;
}
.nav-newtab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  color: var(--color-text-muted);
  white-space: nowrap;
}
.nav-ops {
  display: flex;
  align-items: center;
  gap: 4px;
}
.nav-op {
  display: inline-grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border: 1px solid var(--color-border);
  border-radius: var(--r-s);
  background: var(--color-surface);
  color: var(--color-text-muted);
  transition:
    background var(--dur-fast) var(--ease-out),
    border-color var(--dur-fast) var(--ease-out),
    color var(--dur-fast) var(--ease-out);
}
.nav-op:hover:not(:disabled) {
  border-color: var(--primary-line);
  background: var(--color-primary-soft);
  color: var(--color-primary);
}
.nav-op.danger:hover:not(:disabled) {
  border-color: color-mix(in oklch, var(--err) 35%, transparent);
  background: color-mix(in oklch, var(--err) 10%, transparent);
  color: var(--err);
}
.nav-op:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
@media (max-width: 760px) {
  .nav-row {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    padding: 10px;
    border: 1px solid var(--color-border);
    border-radius: var(--r-s);
    background: var(--color-surface-muted);
  }
  .nav-url {
    grid-column: 1 / -1;
  }
  .nav-ops {
    grid-column: 1 / -1;
    justify-content: flex-end;
  }
}
</style>
