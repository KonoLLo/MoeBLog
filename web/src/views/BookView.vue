<script setup lang="ts">
import { confirmDialog } from '@/lib/confirm'
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { ArrowLeft, BookOpen, ChevronLeft, ChevronRight, Loader2, Search, Settings2, Trash2, X } from 'lucide-vue-next'
import { api } from '@/lib/api'
import { toast } from '@/lib/toast'
import { immersive } from '@/lib/immersive'
import {
  content,
  explore as exploreCategory,
  parseExploreUrl,
  search as searchBooks,
  toc as loadToc,
  type BookItem,
  type BookSource,
  type Chapter,
  type ExploreCategory,
} from '@/lib/bookSource'
import MediaCard from '@/components/MediaCard.vue'
import SelectMenu from '@/components/SelectMenu.vue'
import PageNav from '@/components/PageNav.vue'

interface SourceRow {
  id: number
  name: string
  rule_json: string
}
interface ProgressItem {
  srcIndex: number
  bookUrl: string
  title: string
  chapter: string
  at: number
}

const PROG_KEY = 'moehub_book_progress'
const RSET_KEY = 'moehub_read_prefs'

type Stage = 'home' | 'detail' | 'reader'
const stage = ref<Stage>('home')

// 正文页收起站点导航和头图，换全屏阅读；退出阅读态就恢复
watch(stage, (s) => (immersive.value = s === 'reader'))
onBeforeUnmount(() => (immersive.value = false))

const sources = ref<BookSource[]>([])
/** -1 表示不限定书源，全部一起搜 */
const srcIndex = ref(-1)
const q = ref('')

const booting = ref(true)
const searching = ref(false)
const err = ref('')

const results = ref<(BookItem & { srcIndex: number })[]>([])

const categories = ref<ExploreCategory[]>([])
/** 配了分类的书源，按顺序备选：当前源没内容时往下换 */
const catSources = ref<{ src: BookSource; cats: ExploreCategory[] }[]>([])
const catSource = ref<BookSource | null>(null)
const catItems = ref<(BookItem & { srcIndex: number })[]>([])
const curCat = ref('')
const loadingCat = ref(false)
const searched = ref(false)

/** 有的书源分类上千个，默认只铺开前 40 个 */
const CAT_LIMIT = 40
const showAllCats = ref(false)
const shownCats = computed(() => (showAllCats.value ? categories.value : categories.value.slice(0, CAT_LIMIT)))

/** 「阅读」书源不告诉我们总页数，翻页只能靠探：翻到空页就是到底了 */
const catPage = ref(1)
const catHasNext = ref(false)
const catSection = ref<HTMLElement | null>(null)
const searchPage = ref(1)
const searchHasNext = ref(false)
const searchSection = ref<HTMLElement | null>(null)

const book = ref<{ url: string; name: string } | null>(null)
const chapters = ref<Chapter[]>([])
const curChapter = ref<Chapter | null>(null)
const html = ref('')
const loadingChapter = ref(false)
const showSet = ref(false)

const recent = ref<ProgressItem[]>([])

const R_SIZES = [14, 16, 17, 19, 22]
const R_LHS = [1.6, 1.8, 1.9, 2.1, 2.4]
const R_BGS: { id: string; color: string; name: string }[] = [
  { id: 'paper', color: '#f6f1e4', name: '纸色' },
  { id: 'green', color: '#dfeadb', name: '护眼' },
  { id: 'gray', color: '#d9dde2', name: '灰调' },
  { id: 'night', color: '#1a1c20', name: '夜间' },
]

const rprefs = reactive({ size: 17, lh: 1.9, bg: 'paper' })

function loadPrefs() {
  try {
    Object.assign(rprefs, JSON.parse(localStorage.getItem(RSET_KEY) || '{}'))
  } catch {
    /* 用默认值 */
  }
}
function savePrefs() {
  localStorage.setItem(RSET_KEY, JSON.stringify(rprefs))
}

function readProgress(): Record<string, ProgressItem> {
  try {
    return JSON.parse(localStorage.getItem(PROG_KEY) || '{}')
  } catch {
    return {}
  }
}
function saveProgress(bookUrl: string, data: Partial<ProgressItem>) {
  const all = readProgress()
  all[bookUrl] = { ...(all[bookUrl] || {}), ...data, at: Date.now() } as ProgressItem
  localStorage.setItem(PROG_KEY, JSON.stringify(all))
  loadRecent()
}
function loadRecent() {
  recent.value = Object.values(readProgress())
    .sort((a, b) => b.at - a.at)
    .slice(0, 8)
}

async function clearRecent() {
  if (!(await confirmDialog({ title: '清除阅读记录', text: '清除全部阅读记录？', okText: '清除', danger: true }))) return
  localStorage.removeItem(PROG_KEY)
  recent.value = []
  toast('已清除', 'ok')
}

const curSource = computed(() => sources.value[srcIndex.value])

const sourceOptions = computed(() => [
  { value: -1, label: '全部书源' },
  ...sources.value.map((s, i) => ({
    value: i,
    label: s.bookSourceName || s.name || `书源 ${i + 1}`,
  })),
])

/** 分类跟着下拉框选的源走；选「全部书源」时用第一个配了分类的 */
function pickCatSource() {
  const list = srcIndex.value === -1 ? sources.value : [sources.value[srcIndex.value]].filter(Boolean)
  catSources.value = []
  catItems.value = []
  curCat.value = ''
  showAllCats.value = false
  catPage.value = 1
  catHasNext.value = false

  for (const s of list) {
    // 没配列表规则的书源，分类页拉回来也解析不出东西，直接跳过
    if (!s.ruleExplore?.bookList) continue
    const cats = parseExploreUrl(s)
    if (cats.length) catSources.value.push({ src: s, cats })
  }

  catSource.value = catSources.value[0]?.src ?? null
  categories.value = catSources.value[0]?.cats ?? []
}

async function boot() {
  booting.value = true
  err.value = ''
  try {
    const d = await api<{ sources: SourceRow[] }>('/api/read/sources')
    sources.value = (d.sources || []).map((s) => {
      let rule = {}
      try {
        rule = JSON.parse(s.rule_json)
      } catch {
        /* 规则损坏就当空规则 */
      }
      return { ...rule, bookSourceName: (rule as any).bookSourceName || s.name } as BookSource
    })

    pickCatSource()
  } catch (e) {
    err.value = e instanceof Error ? e.message : '书源加载失败'
  } finally {
    booting.value = false
  }
}

/**
 * 搜索。默认所有书源一起搜——不少书源压根没实现 search，或者搜索规则是 JS，
 * 只试一个源的话经常什么都搜不到。分批并发，失败或没结果的源直接跳过。
 */
async function search(page = 1) {
  const kw = q.value.trim()
  if (!kw || searching.value || !sources.value.length) return
  searching.value = true
  if (page === 1) {
    searched.value = true
    err.value = ''
    results.value = []
  }

  const targets =
    srcIndex.value === -1 ? sources.value : [sources.value[srcIndex.value]].filter(Boolean)

  const settled: PromiseSettledResult<BookItem[]>[] = []
  for (let i = 0; i < targets.length; i += 6) {
    const batch = targets.slice(i, i + 6)
    settled.push(...(await Promise.allSettled(batch.map((s) => searchBooks(s, kw, page)))))
  }

  const list: (BookItem & { srcIndex: number })[] = []
  settled.forEach((r, i) => {
    if (r.status !== 'fulfilled') return
    const idx = sources.value.indexOf(targets[i])
    for (const b of r.value) if (b.name) list.push({ ...b, srcIndex: idx })
  })

  // 翻过头了：结果留着，只是不再给下一页
  if (!list.length && page > 1) {
    searchHasNext.value = false
    searching.value = false
    return
  }

  results.value = list
  searchPage.value = page
  searchHasNext.value = list.length > 0
  err.value = list.length ? '' : '这些书源都没搜到相关内容'
  searching.value = false
}

function gotoSearchPage(page: number) {
  search(page)
  searchSection.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

/**
 * 分类浏览：地址用分类里给的，解析规则走那个书源的 ruleExplore。
 * 当前源被源站拦了、或者规则解析不出东西时，顺着备选源往下试——
 * 不少书站对服务器 IP 有挑战页，只试一个源的话整块分类就永远是空的。
 * 翻页时认准当前这个源，不再换。
 */
async function loadCategory(cat: ExploreCategory, page = 1) {
  if (loadingCat.value || !catSources.value.length) return
  curCat.value = cat.name
  loadingCat.value = true
  if (page === 1) catItems.value = []

  const primary = catSource.value
  const order =
    page === 1
      ? [
          ...catSources.value.filter((c) => c.src === primary),
          ...catSources.value.filter((c) => c.src !== primary),
        ]
      : catSources.value.filter((c) => c.src === primary)

  try {
    for (const { src, cats } of order) {
      const target = src === primary ? cat : cats[0]
      try {
        const list = await exploreCategory(src, target.url, page)
        const items = list.filter((b) => b.name)
        if (!items.length) continue

        catSource.value = src
        categories.value = cats
        curCat.value = target.name
        catItems.value = items.map((b) => ({ ...b, srcIndex: sources.value.indexOf(src) }))
        catPage.value = page
        catHasNext.value = true
        return
      } catch {
        /* 这个源不行，换下一个 */
      }
    }

    // 翻过头了：内容留着，只是不再给下一页
    if (page > 1) {
      catHasNext.value = false
      return
    }
    toast('这些书源的分类都没内容，可能被源站拦了', 'err')
  } finally {
    loadingCat.value = false
  }
}

/** 翻页后把这一块滚回视野顶部，不然人还停在上一页的位置 */
function gotoCatPage(page: number) {
  if (!curCat.value) return
  const cat = categories.value.find((c) => c.name === curCat.value)
  if (cat) loadCategory(cat, page)
  catSection.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

async function openBook(idx: number, bookUrl: string, title: string) {
  stage.value = 'detail'
  book.value = { url: bookUrl, name: title }
  chapters.value = []
  err.value = ''
  srcIndex.value = idx
  const src = sources.value[idx]
  if (!src) return
  try {
    chapters.value = await loadToc(src, bookUrl)
  } catch (e) {
    err.value = e instanceof Error ? e.message : '目录加载失败'
  }
}

async function read(chapter: Chapter) {
  const src = curSource.value
  const b = book.value
  if (!src || !b || loadingChapter.value) return
  loadingChapter.value = true
  stage.value = 'reader'
  html.value = ''
  curChapter.value = chapter
  try {
    html.value = await content(src, chapter.url)
    saveProgress(b.url, { srcIndex: srcIndex.value, bookUrl: b.url, title: b.name, chapter: chapter.name })
  } catch (e) {
    err.value = e instanceof Error ? e.message : '正文加载失败'
  } finally {
    loadingChapter.value = false
  }
}

/** 按目录里的位置走上下章；curChapter 就是 chapters 里的那个对象，indexOf 够用 */
const chIndex = computed(() => (curChapter.value ? chapters.value.indexOf(curChapter.value) : -1))

function stepChapter(delta: number) {
  const i = chIndex.value + delta
  if (i < 0 || i >= chapters.value.length) return
  window.scrollTo({ top: 0, behavior: 'smooth' })
  read(chapters.value[i])
}

function backHome() {
  stage.value = 'home'
  book.value = null
  chapters.value = []
  html.value = ''
  err.value = ''
}

watch(srcIndex, pickCatSource)

onMounted(() => {
  loadPrefs()
  loadRecent()
  boot()
})
</script>

<template>
  <!-- ===== 首页 ===== -->
  <div v-if="stage === 'home'" class="space-y-5">
    <section class="card p-4 sm:p-6">
      <div class="mb-3 sm:mb-4">
        <h1 class="text-[19px] font-extrabold sm:text-[21px]">小说</h1>
        <p class="mt-1 hidden text-[13.5px] text-dim sm:block">
          书源规则在浏览器里解析，服务器只做网络转发。正文提取后只保留白名单标签。
        </p>
      </div>

      <div v-if="booting" class="flex items-center gap-2 text-[14px] text-faint">
        <Loader2 class="size-4 animate-spin" />加载书源…
      </div>
      <div v-else-if="!sources.length" class="empty">
        {{ err || '还没有添加书源。在后台「书源」里导入「阅读」App 格式的书源 JSON。' }}
      </div>

      <form v-else class="flex flex-wrap gap-2" @submit.prevent="search(1)">
        <input v-model="q" class="inp min-w-[200px] flex-1" placeholder="搜索小说…" maxlength="40" />
        <SelectMenu v-model="srcIndex" :options="sourceOptions" />
        <button class="btn" type="submit" :disabled="searching || !q.trim()">
          <Loader2 v-if="searching" class="size-4 animate-spin" />
          <Search v-else class="size-4" />
          搜索
        </button>
      </form>

      <div v-if="sources.length" class="mt-3.5 flex flex-wrap items-center gap-1.5">
        <span class="text-[12.5px] text-faint">已加载书源：</span>
        <span v-for="(s, i) in sources" :key="i" class="chip">{{ s.bookSourceName || s.name || `书源 ${i + 1}` }}</span>
      </div>
    </section>

    <section v-if="recent.length" class="card p-6">
      <div class="mb-4 flex items-center justify-between gap-2">
        <h2 class="h-sec">继续阅读</h2>
        <button class="btn btn-ghost btn-sm text-err" @click="clearRecent">
          <Trash2 class="size-3.5" />清除
        </button>
      </div>
      <div class="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <button
          v-for="r in recent"
          :key="r.bookUrl"
          class="flex items-center gap-3 rounded-md border border-line p-3 text-left transition-all hover:border-primary-line hover:bg-primary-soft"
          @click="openBook(r.srcIndex, r.bookUrl, r.title)"
        >
          <span class="grid size-10 shrink-0 place-items-center rounded-[var(--r-s)] bg-primary-soft text-primary-deep">
            <BookOpen class="size-4" />
          </span>
          <div class="min-w-0">
            <div class="truncate text-[14px] font-bold">{{ r.title }}</div>
            <div class="truncate text-[12.5px] text-faint">{{ r.chapter || '继续' }}</div>
          </div>
        </button>
      </div>
    </section>

    <!-- 分类浏览：用第一个配了 exploreUrl 的书源 -->
    <section v-if="categories.length" ref="catSection" class="card scroll-mt-24 p-6">
      <div class="mb-4 flex flex-wrap items-center gap-2">
        <h2 class="h-sec">分类</h2>
        <span v-if="catSource" class="chip">{{ catSource.bookSourceName || catSource.name }}</span>
      </div>
      <div class="flex flex-wrap gap-1.5">
        <button
          v-for="c in shownCats"
          :key="c.name"
          class="chip"
          :class="{ on: curCat === c.name }"
          @click="loadCategory(c)"
        >
          {{ c.name }}
        </button>
        <button
          v-if="!showAllCats && categories.length > CAT_LIMIT"
          class="chip"
          @click="showAllCats = true"
        >
          展开全部 {{ categories.length }} 个
        </button>
      </div>

      <div v-if="loadingCat" class="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-6">
        <div v-for="i in 6" :key="i" class="skel aspect-[2/3]"></div>
      </div>
      <div
        v-else-if="catItems.length"
        class="stagger mt-5 grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-4 lg:grid-cols-6"
      >
        <MediaCard
          v-for="(b, i) in catItems"
          :key="i"
          :title="b.name"
          :cover="b.cover"
          :sub="b.author"
          @click="openBook(b.srcIndex, b.url, b.name)"
        />
      </div>
      <div v-else-if="curCat" class="empty !py-8">这个分类没有内容</div>

      <PageNav
        v-if="!loadingCat && catItems.length"
        :page="catPage"
        :pages="0"
        :has-next="catHasNext"
        @change="gotoCatPage"
      />
    </section>

    <section v-if="searched" ref="searchSection" class="card scroll-mt-24 p-6">
      <h2 class="h-sec mb-4">搜索结果</h2>
      <div v-if="searching" class="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-6">
        <div v-for="i in 6" :key="i" class="skel aspect-[2/3]"></div>
      </div>
      <div v-else-if="err" class="empty">{{ err }}</div>
      <div v-else-if="!results.length" class="empty">这个书源没有找到相关内容</div>
      <div v-else class="stagger grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-4 lg:grid-cols-6">
        <MediaCard
          v-for="(b, i) in results"
          :key="i"
          :title="b.name"
          :cover="b.cover"
          :sub="b.author"
          @click="openBook(b.srcIndex, b.url, b.name)"
        />
      </div>

      <PageNav
        v-if="!searching && results.length"
        :page="searchPage"
        :pages="0"
        :has-next="searchHasNext"
        @change="gotoSearchPage"
      />
    </section>
  </div>

  <!-- ===== 目录 ===== -->
  <div v-else-if="stage === 'detail'" class="space-y-5">
    <button class="btn btn-ghost btn-sm" @click="backHome"><ArrowLeft class="size-4" />返回</button>

    <section class="card p-6">
      <h1 class="text-[20px] font-extrabold">{{ book?.name }}</h1>
      <p class="mt-1 text-[13px] text-faint">
        {{ curSource?.bookSourceName || curSource?.name }} · 共 {{ chapters.length }} 章
      </p>
    </section>

    <section class="card p-6">
      <h2 class="h-sec mb-4">目录</h2>
      <div v-if="err" class="empty">{{ err }}</div>
      <div v-else-if="!chapters.length" class="skel h-40"></div>
      <div v-else class="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
        <button
          v-for="(c, i) in chapters"
          :key="i"
          class="truncate rounded-[var(--r-s)] border border-line px-3 py-2.5 text-left text-[13.5px] font-medium transition-all hover:border-primary-line hover:bg-primary-soft hover:text-primary-deep"
          :title="c.name"
          @click="read(c)"
        >
          {{ c.name }}
        </button>
      </div>
    </section>
  </div>

  <!-- ===== 阅读器 ===== -->
  <div v-else class="space-y-4">
    <div class="fixed left-1/2 top-3 z-[95] flex max-w-[92vw] -translate-x-1/2 items-center gap-2 rounded-full bg-surface/85 px-3.5 py-1.5 shadow-2 backdrop-blur-md">
      <button class="flex shrink-0 items-center gap-1 text-[13px] font-bold text-dim transition-colors hover:text-primary" @click="stage = 'detail'">
        <ArrowLeft class="size-4" />目录
      </button>
      <span class="truncate text-[12.5px] text-faint">{{ book?.name }}<template v-if="curChapter?.name"> · {{ curChapter.name }}</template></span>
      <button class="ico shrink-0" title="阅读设置" :class="{ 'text-primary bg-primary-soft': showSet }" @click="showSet = !showSet">
        <Settings2 class="size-[17px]" />
      </button>
    </div>

    <!-- 阅读设置 -->
    <Transition name="pop">
      <div v-if="showSet" class="card p-5">
        <div class="mb-3 flex items-center justify-between">
          <h3 class="text-[14.5px] font-extrabold">阅读设置</h3>
          <button class="ico !size-8" @click="showSet = false"><X class="size-4" /></button>
        </div>

        <div class="space-y-3">
          <div class="flex items-center gap-3">
            <span class="w-12 text-[13px] text-dim">字号</span>
            <div class="flex flex-wrap gap-1.5">
              <button
                v-for="s in R_SIZES"
                :key="s"
                class="h-8 min-w-11 rounded-[var(--r-s)] border px-2 text-[13px] font-semibold transition-all"
                :class="rprefs.size === s ? 'border-primary bg-primary text-on-primary' : 'border-line text-dim hover:border-line-2'"
                @click="rprefs.size = s; savePrefs()"
              >
                {{ s }}
              </button>
            </div>
          </div>

          <div class="flex items-center gap-3">
            <span class="w-12 text-[13px] text-dim">行距</span>
            <div class="flex flex-wrap gap-1.5">
              <button
                v-for="l in R_LHS"
                :key="l"
                class="h-8 min-w-11 rounded-[var(--r-s)] border px-2 text-[13px] font-semibold transition-all"
                :class="rprefs.lh === l ? 'border-primary bg-primary text-on-primary' : 'border-line text-dim hover:border-line-2'"
                @click="rprefs.lh = l; savePrefs()"
              >
                {{ l }}
              </button>
            </div>
          </div>

          <div class="flex items-center gap-3">
            <span class="w-12 text-[13px] text-dim">背景</span>
            <div class="flex flex-wrap gap-2">
              <button
                v-for="b in R_BGS"
                :key="b.id"
                class="h-8 rounded-[var(--r-s)] border px-3 text-[12.5px] font-semibold transition-all"
                :class="rprefs.bg === b.id ? 'border-primary ring-2 ring-primary/30' : 'border-line'"
                :style="{ background: b.color, color: b.id === 'night' ? '#b9bec7' : '#3a3328' }"
                @click="rprefs.bg = b.id; savePrefs()"
              >
                {{ b.name }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </Transition>

    <div v-if="loadingChapter" class="flex items-center justify-center gap-2 py-16 text-faint">
      <Loader2 class="size-5 animate-spin" />加载正文…
    </div>
    <div v-else-if="err" class="card empty">{{ err }}</div>

    <!-- 正文来自源站，已经过白名单过滤 -->
    <div v-else class="breader card" :data-bg="rprefs.bg">
      <div
        class="prose"
        :style="{ fontSize: rprefs.size + 'px', lineHeight: String(rprefs.lh) }"
        v-html="html"
      ></div>
    </div>

    <div v-if="html" class="mt-6 flex items-center justify-between gap-2">
      <button class="btn btn-ghost btn-sm" :disabled="chIndex <= 0" @click="stepChapter(-1)">
        <ChevronLeft class="size-4" />上一章
      </button>
      <button class="btn btn-ghost btn-sm" @click="stage = 'detail'">目录</button>
      <button class="btn btn-ghost btn-sm" :disabled="chIndex < 0 || chIndex >= chapters.length - 1" @click="stepChapter(1)">
        下一章<ChevronRight class="size-4" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.breader {
  padding: 28px 26px;
  transition: background 0.25s ease, color 0.25s ease;
}
.breader :deep(.prose) {
  margin-top: 0;
  max-width: 46em;
  margin-inline: auto;
}
.breader :deep(.prose p) {
  text-indent: 2em;
}
.breader :deep(.prose img) {
  margin-inline: auto;
}

.breader[data-bg='paper'] {
  background: #f6f1e4;
  color: #3a3328;
}
.breader[data-bg='green'] {
  background: #dfeadb;
  color: #2c3a2a;
}
.breader[data-bg='gray'] {
  background: #d9dde2;
  color: #2b3038;
}
.breader[data-bg='night'] {
  background: #1a1c20;
  color: #b9bec7;
}
.breader[data-bg='night'] :deep(.prose a) {
  color: #8ea2ff;
}
</style>
