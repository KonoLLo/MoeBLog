<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { Loader2, RefreshCw, Save } from 'lucide-vue-next'
import { api, post, put } from '@/lib/api'
import { toast } from '@/lib/toast'
import { assetUrl, siteDark, siteFlag, SITE_DEFAULTS } from '@/lib/siteConfig'
import SelectMenu from '@/components/SelectMenu.vue'

const emit = defineEmits<{ unauthorized: [] }>()

const FIELDS = [
  { key: 'site_name', label: '站点名', placeholder: 'MoeBLog' },
  { key: 'site_slogan', label: '一句话介绍', placeholder: '一个人的二次元小站' },
  { key: 'profile_name', label: '昵称', placeholder: 'KLein' },
  { key: 'profile_bio', label: '个性签名', placeholder: '沉默是金' },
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
  { key: 'hitokoto_fallback_source', label: '获取失败来源', placeholder: 'KLein' },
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
]

const form = reactive<Record<string, string>>({})
const loading = ref(true)
const saving = ref(false)
const syncing = ref(false)
const err = ref('')
/** 上次加载或保存成功后的表单快照，保存时只提交改动过的键 */
let snapshot: Record<string, string> = {}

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

/** 和前台 parseModels 同一套口径：只认 http(s)，最多 8 个 */
const modelPreview = computed(() =>
  modelText.value
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => /^https?:\/\/.+/i.test(s))
    .slice(0, 8),
)

/** 装饰插画的预览只在填了合法地址时挂 src，空串会让浏览器去请求一次当前页 */
function hasAsset(v: string) {
  return !!assetUrl(v)
}

function collectValues(): Record<string, string> {
  const values: Record<string, string> = {}
  for (const f of ALL) values[f.key] = form[f.key] ?? ''
  values.live2d_enabled = String(live2d.value)
  values.live2d_model = modelPreview.value.join('\n')
  values.status_enable = String(statusOn.value)
  values.status_current = statusCur.value
  // 头图只认 http(s) 地址，其余当没填
  values.cover_urls = JSON.stringify(coverPreview.value)
  values.ad_filter_code = adFilterCode.value.trim()
  values.default_dark = String(defaultDark.value)
  values.comments_enabled = String(commentsOn.value)
  values.rss_enabled = String(rssOn.value)
  return values
}

async function load() {
  loading.value = true
  err.value = ''
  try {
    const [cfg, cover] = await Promise.all([
      api<Record<string, string>>('/api/site-config'),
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
    snapshot = { ...snapshot, ...values }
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
        <h3 class="h-sec mb-4">首页头图</h3>
        <div class="field">
          <label>图片地址，一行一个</label>
          <textarea
            v-model="coverText"
            class="ta !min-h-[180px]"
            placeholder="https://example.com/banner-1.jpg&#10;https://example.com/banner-2.jpg"
          ></textarea>
        </div>
        <p class="mt-2 text-[12px] leading-relaxed text-faint">
          留空则用默认的渐变底；多于一张时轮播，间隔 6.5 秒。图片建议 16:9 或更宽的横图。
        </p>

        <div v-if="coverPreview.length" class="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
          <img
            v-for="(u, i) in coverPreview"
            :key="i"
            :src="u"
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

      <section class="card p-5">
        <h3 class="h-sec mb-4">外观</h3>
        <div class="kv">
          <span>看板娘</span>
          <button class="sw" :class="{ on: live2d }" @click="live2d = !live2d"><i></i></button>
        </div>
        <p class="mt-2 text-[12px] leading-relaxed text-faint">
          关掉后前台不再加载 Live2D 的脚本和模型，移动端建议关。
        </p>

        <div v-if="live2d" class="field mt-4">
          <label>看板娘模型，一行一个 model3.json 地址</label>
          <textarea
            v-model="modelText"
            class="ta !min-h-[110px]"
            placeholder="https://你的存储/live2d/Diana/Diana.model3.json&#10;https://你的存储/live2d/Ava/Ava.model3.json"
          ></textarea>
          <p class="mt-2 text-[12px] leading-relaxed text-faint">
            留空则用看板娘脚本里内置的模型。填多个时，点模型旁的换肤按钮可以轮流切。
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
            :src="form[f.key]"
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

      <section class="card p-5">
        <h3 class="h-sec mb-4">播放去广告</h3>
        <p class="mb-3 text-[12.5px] leading-relaxed text-faint">
          内置规则已经在用：丢掉地址含广告关键字的分段，以及夹在断点之间、目录与正片不同且总时长不超过 90
          秒的短块。填了这里就以你的代码为准，内置规则不再介入。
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
    </template>
  </div>
</template>
