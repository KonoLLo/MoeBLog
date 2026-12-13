<script setup lang="ts">
import { confirmDialog } from '@/lib/confirm'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ArrowLeft, BookOpen, ChevronLeft, ChevronRight, Loader2, Search, Trash2 } from 'lucide-vue-next'
import { api } from '@/lib/api'
import { toast } from '@/lib/toast'
import { immersive } from '@/lib/immersive'
import { callSource, loadSources, type Chapter, type Comic, type LoadedSource } from '@/lib/comicWorker'
import MediaCard from '@/components/MediaCard.vue'
import MediaRow from '@/components/MediaRow.vue'
import ComicImage from '@/components/ComicImage.vue'
import SelectMenu from '@/components/SelectMenu.vue'
import PageNav from '@/components/PageNav.vue'

interface SourceRow {
  source_key: string
  script: string
  account?: string | null
  password?: string | null
}
interface ProgressItem {
  title: string
  sourceKey: string
  comicId: string
  ep: string
  at: number
}

const PROG_KEY = 'moehub_comic_progress'

type Stage = 'home' | 'detail' | 'reader'
const stage = ref<Stage>('home')

const sources = ref<LoadedSource[]>([])
/** 空字符串表示不限定书源，全部一起搜 */
const srcKey = ref('')
const q = ref('')

const booting = ref(true)
const searching = ref(false)
const err = ref('')

const results = ref<(Comic & { sourceKey: string })[]>([])
const searched = ref(false)

const detail = ref<Comic | null>(null)
const episodes = ref<Chapter[]>([])
const curComic = ref<{ sourceKey: string; comicId: string } | null>(null)

const images = ref<string[]>([])
const curEp = ref<Chapter | null>(null)
const loadingEp = ref(false)

const recent = ref<ProgressItem[]>([])

const curSourceName = computed(() => sources.value.find((s) => s.key === srcKey.value)?.name || '')

const sourceOptions = computed(() => [
  { value: '', label: '全部书源' },
  ...sources.value.map((s) => ({ value: s.key, label: s.name || s.key })),
])

function readProgress(): Record<string, ProgressItem> {
  try {
    return JSON.parse(localStorage.getItem(PROG_KEY) || '{}')
  } catch {
    return {}
  }
}

function saveProgress(comicId: string, data: Partial<ProgressItem>) {
  const all = readProgress()
  all[comicId] = { ...(all[comicId] || {}), ...data, at: Date.now() } as ProgressItem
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

const explore = ref<(Comic & { sourceKey: string })[]>([])
const ranking = ref<(Comic & { sourceKey: string })[]>([])
const loadingHome = ref(false)
const homePage = ref(1)
const homeHasNext = ref(false)
/** 两排各自上一页的首本 id，用来识别翻页后还是同一批内容 */
const prevHomeFirst = ref<[string, string]>(['', ''])
const homeSection = ref<HTMLElement | null>(null)

/** 书源自己定义的分类。explore 只有两三排，category 才是完整的分类树 */
interface CategoryItem {
  label: string
  category: string
  param: string | null
}
interface CategoryPart {
  name: string
  items: CategoryItem[]
}

const catParts = ref<CategoryPart[]>([])
const catSource = ref<LoadedSource | null>(null)
const curCat = ref<CategoryItem | null>(null)
const catItems = ref<(Comic & { sourceKey: string })[]>([])
const loadingCat = ref(false)
const catSection = ref<HTMLElement | null>(null)
const catPage = ref(1)
const catMaxPage = ref(0)
const catHasNext = ref(false)
/** 上一页的首本 id，用来识别源站翻页后还是同一批内容 */
const prevCatFirst = ref('')
const searchPage = ref(1)
const searchMaxPage = ref(0)
const searchHasNext = ref(false)
const searchSection = ref<HTMLElement | null>(null)

/**
 * 首页的「最近更新」和「热门榜单」。
 *
 * Venera 书源的 explore 是数组属性（每项有 title、type 和 load），不是方法，
 * 所以先列出分类，再加载每个源的前两个分类——第一个通常是最近更新或推荐，
 * 第二个常见是榜单。没配 explore 的书源直接跳过。
 */
async function loadHome(page = 1) {
  if (!sources.value.length || loadingHome.value) return
  loadingHome.value = true
  try {
    // 选了具体源就只看那个源，选「全部书源」才并发拉前 8 个
    const targets = srcKey.value ? sources.value.filter((s) => s.key === srcKey.value) : sources.value.slice(0, 8)
    const pages = await Promise.allSettled(
      targets.map((s) =>
        callSource<{ index: number; title: string; type: string }[]>(s.key, '__explorePages', []),
      ),
    )

    const jobs: { src: LoadedSource; index: number; slot: 0 | 1 }[] = []
    pages.forEach((p, i) => {
      if (p.status !== 'fulfilled' || !p.value?.length) return
      const src = targets[i]
      jobs.push({ src, index: p.value[0].index, slot: 0 })
      if (p.value[1]) jobs.push({ src, index: p.value[1].index, slot: 1 })
    })

    const settled = await Promise.allSettled(
      jobs.map((j) =>
        callSource<{ comics?: Comic[]; parts?: { comics?: Comic[] }[] }>(j.src.key, '__loadExplore', [
          j.index,
          page,
        ]),
      ),
    )

    const buckets: (Comic & { sourceKey: string })[][] = [[], []]
    settled.forEach((r, i) => {
      if (r.status !== 'fulfilled') return
      // page 类型直接给 comics；multiPartPage 类型是 parts，每部分各有标题和一批漫画
      const list = r.value?.comics ?? (r.value?.parts ?? []).flatMap((x) => x.comics ?? [])
      for (const c of list) {
        if (c.id) buckets[jobs[i].slot].push({ ...c, sourceKey: jobs[i].src.key })
      }
    })

    // 两排各拿首本跟上一页比，翻页后还是同一批就说明到底了
    const first: [string, string] = [String(buckets[0][0]?.id ?? ''), String(buckets[1][0]?.id ?? '')]
    const fresh0 = buckets[0].length > 0 && (page === 1 || first[0] !== prevHomeFirst.value[0])
    const fresh1 = buckets[1].length > 0 && (page === 1 || first[1] !== prevHomeFirst.value[1])

    if (page > 1 && !fresh0 && !fresh1) {
      homeHasNext.value = false
      return
    }

    explore.value = buckets[0].slice(0, 24)
    ranking.value = buckets[1].slice(0, 24)
    homePage.value = page
    homeHasNext.value = page < 50 && (fresh0 || fresh1)
    prevHomeFirst.value = first
  } finally {
    loadingHome.value = false
  }
}

function gotoHomePage(page: number) {
  loadHome(page)
  homeSection.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

/** 分类跟着下拉框选的源走；选「全部书源」时用第一个配了分类的 */
async function loadCategories() {
  catParts.value = []
  catItems.value = []
  curCat.value = null
  catSource.value = null
  catPage.value = 1
  catMaxPage.value = 0
  catHasNext.value = false
  if (!sources.value.length) return

  const targets = srcKey.value ? sources.value.filter((s) => s.key === srcKey.value) : sources.value
  const settled = await Promise.allSettled(
    targets.map((s) => callSource<{ parts?: CategoryPart[] }>(s.key, '__categoryParts', [])),
  )
  for (let i = 0; i < settled.length; i++) {
    const r = settled[i]
    if (r.status === 'fulfilled' && r.value?.parts?.length) {
      catSource.value = targets[i]
      catParts.value = r.value.parts
      return
    }
  }
}

async function loadCategory(item: CategoryItem, page = 1) {
  const src = catSource.value
  if (!src || loadingCat.value) return
  curCat.value = item
  loadingCat.value = true
  catItems.value = []
  if (page === 1) prevCatFirst.value = ''
  try {
    const r = await callSource<{ comics?: Comic[]; maxPage?: number | null }>(src.key, '__categoryComics', [
      item.category,
      item.param,
      page,
    ])
    const list = (r?.comics ?? []).filter((c) => c.id)
    catItems.value = list.map((c) => ({ ...c, sourceKey: src.key }))
    catPage.value = page

    // 源站给的总页数不统一：给数字就是最后一页，给 null 表示后面还有。
    // 有的榜单只有一页内容，翻页后给的还是同一批，这种情况别让人一直翻。
    const mp = r?.maxPage
    const firstId = String(list[0]?.id ?? '')
    const repeated = page > 1 && firstId !== '' && firstId === prevCatFirst.value
    prevCatFirst.value = firstId

    catMaxPage.value = typeof mp === 'number' && mp > 0 ? mp : 0
    catHasNext.value = list.length > 0 && page < 50 && !repeated && (mp == null || page < mp)
  } catch (e) {
    toast(e instanceof Error ? e.message : '这个分类加载失败', 'err')
  } finally {
    loadingCat.value = false
  }
}

/** 翻页后把分类区滚回视野，不然人还停在上一页的位置 */
function gotoCatPage(page: number) {
  if (!curCat.value) return
  loadCategory(curCat.value, page)
  catSection.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

async function boot() {
  booting.value = true
  err.value = ''
  try {
    const d = await api<{ sources: SourceRow[] }>('/api/comic/sources')
    const rows = d.sources || []
    if (!rows.length) {
      err.value = '还没有添加漫画源。在后台「漫画源」里导入 Venera 的 .js 书源文件。'
      return
    }
    const res = await loadSources(
      rows.map((s) => ({ key: s.source_key, script: s.script, account: s.account, password: s.password })),
    )
    sources.value = res.loaded || []
    if (res.failed?.length) console.warn('部分书源加载失败', res.failed)
    if (res.loginErrors?.length) {
      const names = res.loginErrors.map((e) => `${e.key}：${e.error}`).join('；')
      toast(`书源登录失败，${names}`, 'err')
    }

  } catch (e) {
    err.value = e instanceof Error ? e.message : '书源加载失败'
  } finally {
    booting.value = false
  }
}

/**
 * 搜索。默认所有书源一起搜——不少书源压根没实现 search，
 * 只试一个源的话经常什么都搜不到。分批并发，失败或没结果的源直接跳过。
 * 翻页时每个源各取自己的第 N 页。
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

  const targets = srcKey.value ? sources.value.filter((s) => s.key === srcKey.value) : sources.value

  type SearchOut = { comics?: Comic[]; maxPage?: number | null }
  const settled: PromiseSettledResult<SearchOut>[] = []
  for (let i = 0; i < targets.length; i += 6) {
    const batch = targets.slice(i, i + 6)
    settled.push(...(await Promise.allSettled(batch.map((s) => callSource<SearchOut>(s.key, 'search', [kw, [], page])))))
  }

  const list: (Comic & { sourceKey: string })[] = []
  let maxPage = 0
  let anyMore = false
  settled.forEach((r, i) => {
    if (r.status !== 'fulfilled') return
    const got = (r.value?.comics ?? []).filter((c) => c.id)
    for (const c of got) list.push({ ...c, sourceKey: targets[i].key })

    // 每个源的总页数不一样，取最大的那个给页码导航
    const mp = r.value?.maxPage
    if (typeof mp === 'number' && mp > maxPage) maxPage = mp
    if (got.length && (mp == null || page < mp)) anyMore = true
  })

  // 翻过头了：结果留着，只是不再给下一页
  if (!list.length && page > 1) {
    searchHasNext.value = false
    searching.value = false
    return
  }

  results.value = list
  searchPage.value = page
  searchMaxPage.value = maxPage
  searchHasNext.value = page < 50 && anyMore
  err.value = list.length ? '' : '这些书源都没搜到相关内容'
  searching.value = false
}

function gotoSearchPage(page: number) {
  search(page)
  searchSection.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

async function openComic(sourceKey: string, comicId: string) {
  stage.value = 'detail'
  detail.value = null
  episodes.value = []
  err.value = ''
  curComic.value = { sourceKey, comicId }
  try {
    const [d, eps] = await Promise.all([
      callSource<Comic>(sourceKey, 'loadComicDetails', [comicId]),
      callSource<{ episodes: Chapter[] }>(sourceKey, 'loadEpisodes', [comicId]),
    ])
    detail.value = d
    episodes.value = eps?.episodes ?? []
  } catch (e) {
    err.value = e instanceof Error ? e.message : '加载详情失败'
  }
}

async function openReader(ep: Chapter) {
  const ctx = curComic.value
  if (!ctx || loadingEp.value) return
  loadingEp.value = true
  stage.value = 'reader'
  images.value = []
  curEp.value = ep
  try {
    const r = await callSource<{ images: string[] }>(ctx.sourceKey, 'loadImages', [
      ctx.comicId,
      ep.id ?? ep.url ?? ep.title,
    ])
    images.value = r?.images ?? []
    saveProgress(ctx.comicId, {
      title: detail.value?.title || ctx.comicId,
      sourceKey: ctx.sourceKey,
      comicId: ctx.comicId,
      ep: ep.title || '',
    })
  } catch (e) {
    err.value = e instanceof Error ? e.message : '加载图片失败'
  } finally {
    loadingEp.value = false
  }
}

function backHome() {
  stage.value = 'home'
  detail.value = null
  episodes.value = []
  images.value = []
  err.value = ''
}

// 正文页收起站点导航和头图，换全屏阅读；退出阅读态就恢复
watch(stage, (s) => (immersive.value = s === 'reader'))
onBeforeUnmount(() => (immersive.value = false))

/** 上下话按目录位置走；curEp 就是 episodes 里的那个对象 */
const epIndex = computed(() => (curEp.value ? episodes.value.indexOf(curEp.value) : -1))

function stepEpisode(delta: number) {
  const i = epIndex.value + delta
  if (i < 0 || i >= episodes.value.length) return
  window.scrollTo({ top: 0, behavior: 'smooth' })
  openReader(episodes.value[i])
}

function backDetail() {
  stage.value = 'detail'
  images.value = []
}

// 换源后首页两排和分类都跟着换，页码也回到第一页
watch(srcKey, () => {
  explore.value = []
  ranking.value = []
  homePage.value = 1
  homeHasNext.value = false
  prevHomeFirst.value = ['', '']
  loadHome()
  loadCategories()
})

onMounted(async () => {
  loadRecent()
  await boot()
  loadHome()
  loadCategories()
})
</script>

<template>
  <!-- ===== 首页 ===== -->
  <div v-if="stage === 'home'" class="space-y-5">
    <section class="card p-4 sm:p-6">
      <div class="mb-3 sm:mb-4">
        <h1 class="text-[19px] font-extrabold sm:text-[21px]">漫画</h1>
        <p class="mt-1 hidden text-[13.5px] text-dim sm:block">
          书源脚本在浏览器里执行，服务器只做网络转发。图片优先直连，被拦才走代理。
        </p>
      </div>

      <div v-if="booting" class="flex items-center gap-2 text-[14px] text-faint">
        <Loader2 class="size-4 animate-spin" />加载书源…
      </div>

      <div v-else-if="!sources.length" class="empty">{{ err || '还没有可用的漫画源' }}</div>

      <form v-else class="flex flex-wrap gap-2" @submit.prevent="search(1)">
        <input v-model="q" class="inp min-w-[200px] flex-1" placeholder="搜索漫画…" maxlength="40" />
        <SelectMenu v-model="srcKey" :options="sourceOptions" />
        <button class="btn" type="submit" :disabled="searching || !q.trim()">
          <Loader2 v-if="searching" class="size-4 animate-spin" />
          <Search v-else class="size-4" />
          搜索
        </button>
      </form>

      <div v-if="sources.length" class="mt-3.5 flex flex-wrap items-center gap-1.5">
        <span class="text-[12.5px] text-faint">已加载书源：</span>
        <span v-for="s in sources" :key="s.key" class="chip">{{ s.name || s.key }}</span>
      </div>
    </section>

    <!-- 继续阅读 -->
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
          :key="r.comicId"
          class="flex items-center gap-3 rounded-md border border-line p-3 text-left transition-all hover:border-primary-line hover:bg-primary-soft"
          @click="openComic(r.sourceKey, r.comicId)"
        >
          <span class="grid size-10 shrink-0 place-items-center rounded-[var(--r-s)] bg-primary-soft text-primary-deep">
            <BookOpen class="size-4" />
          </span>
          <div class="min-w-0">
            <div class="truncate text-[14px] font-bold">{{ r.title }}</div>
            <div class="truncate text-[12.5px] text-faint">{{ r.ep || '继续' }}</div>
          </div>
        </button>
      </div>
    </section>

    <!-- 分类：书源自己定义的完整分类树 -->
    <section v-if="catParts.length" ref="catSection" class="card scroll-mt-24 p-6">
      <div class="mb-4 flex flex-wrap items-center gap-2">
        <h2 class="h-sec">分类</h2>
        <span v-if="catSource" class="chip">{{ catSource.name }}</span>
      </div>

      <div v-for="p in catParts" :key="p.name" class="mb-3 last:mb-0">
        <div v-if="p.name" class="mb-1.5 text-[13px] text-faint">{{ p.name }}</div>
        <div class="flex flex-wrap gap-1.5">
          <button
            v-for="it in p.items"
            :key="it.label + '-' + it.param"
            class="chip"
            :class="{ on: curCat?.label === it.label && curCat?.param === it.param }"
            @click="loadCategory(it)"
          >
            {{ it.label }}
          </button>
        </div>
      </div>

      <div v-if="loadingCat" class="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-6">
        <div v-for="i in 6" :key="i" class="skel aspect-[2/3]"></div>
      </div>
      <div
        v-else-if="catItems.length"
        class="stagger mt-5 grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-4 lg:grid-cols-6"
      >
        <MediaCard
          v-for="(c, i) in catItems"
          :key="i"
          :title="c.title || c.id"
          :cover="c.cover"
          :sub="c.subTitle"
          @click="openComic(c.sourceKey, c.id)"
        />
      </div>
      <div v-else-if="curCat" class="empty !py-8">这个分类没有内容</div>

      <PageNav
        v-if="!loadingCat && catItems.length"
        :page="catPage"
        :pages="catMaxPage"
        :has-next="catHasNext"
        @change="gotoCatPage"
      />
    </section>

    <!-- 最近更新 / 榜单：各书源的 explore 和 loadRanking -->
    <div ref="homeSection" class="scroll-mt-24">
      <div v-if="loadingHome" class="space-y-4">
        <div class="skel h-8 w-40"></div>
        <div class="grid grid-cols-3 gap-4 sm:grid-cols-6">
          <div v-for="i in 6" :key="i" class="skel aspect-[2/3]"></div>
        </div>
      </div>

      <MediaRow v-if="explore.length" title="最近更新">
        <MediaCard
          v-for="c in explore"
          :key="c.sourceKey + '-' + c.id"
          :title="c.title || c.id"
          :cover="c.cover"
          :sub="c.subTitle"
          @click="openComic(c.sourceKey, c.id)"
        />
      </MediaRow>

      <MediaRow v-if="ranking.length" title="热门榜单">
        <MediaCard
          v-for="c in ranking"
          :key="c.sourceKey + '-' + c.id"
          :title="c.title || c.id"
          :cover="c.cover"
          :sub="c.subTitle"
          @click="openComic(c.sourceKey, c.id)"
        />
      </MediaRow>

      <PageNav
        v-if="!loadingHome && (explore.length || ranking.length)"
        :page="homePage"
        :pages="0"
        :has-next="homeHasNext"
        @change="gotoHomePage"
      />
    </div>

    <!-- 搜索结果 -->
    <section v-if="searched" ref="searchSection" class="card scroll-mt-24 p-6">
      <h2 class="h-sec mb-4">搜索结果</h2>
      <div v-if="searching" class="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-6">
        <div v-for="i in 6" :key="i" class="skel aspect-[2/3]"></div>
      </div>
      <div v-else-if="err" class="empty">{{ err }}</div>
      <div v-else-if="!results.length" class="empty">这个书源没有找到相关内容</div>
      <div v-else class="stagger grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-4 lg:grid-cols-6">
        <MediaCard
          v-for="c in results"
          :key="c.id"
          :title="c.title || c.id"
          :cover="c.cover"
          :sub="c.subTitle"
          @click="openComic(c.sourceKey, c.id)"
        />
      </div>

      <PageNav
        v-if="!searching && results.length"
        :page="searchPage"
        :pages="searchMaxPage"
        :has-next="searchHasNext"
        @change="gotoSearchPage"
      />
    </section>
  </div>

  <!-- ===== 详情 ===== -->
  <div v-else-if="stage === 'detail'" class="space-y-5">
    <button class="btn btn-ghost btn-sm" @click="backHome"><ArrowLeft class="size-4" />返回</button>

    <div v-if="err" class="card empty">{{ err }}</div>

    <section v-else-if="detail" class="card p-6 sm:p-8">
      <div class="flex flex-col gap-6 sm:flex-row">
        <img
          v-if="detail.cover"
          :src="detail.cover"
          :alt="detail.title"
          referrerpolicy="no-referrer"
          class="w-36 shrink-0 self-start rounded-md object-cover shadow-2"
        />
        <div class="min-w-0 flex-1">
          <h1 class="text-[22px] font-extrabold leading-snug">{{ detail.title }}</h1>
          <p v-if="detail.subTitle" class="mt-1 text-[13.5px] text-faint">{{ detail.subTitle }}</p>
          <div v-if="detail.tags?.length" class="mt-3 flex flex-wrap gap-1.5">
            <span v-for="t in detail.tags" :key="t" class="chip">{{ t }}</span>
          </div>
          <p v-if="detail.description" class="mt-4 line-clamp-5 text-[14px] leading-relaxed text-dim">
            {{ detail.description }}
          </p>
        </div>
      </div>
    </section>
    <div v-else class="skel h-56"></div>

    <section v-if="detail" class="card p-6">
      <h2 class="h-sec mb-4">章节<span class="ml-2 text-[13px] font-semibold text-faint">{{ episodes.length }} 话</span></h2>
      <div v-if="episodes.length" class="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        <button
          v-for="(e, i) in episodes"
          :key="i"
          class="truncate rounded-[var(--r-s)] border border-line px-3 py-2.5 text-left text-[13.5px] font-medium transition-all hover:border-primary-line hover:bg-primary-soft hover:text-primary-deep"
          :title="e.title"
          @click="openReader(e)"
        >
          {{ e.title || `第 ${i + 1} 话` }}
        </button>
      </div>
      <div v-else class="empty !py-8">这个书源没有返回章节</div>
    </section>
  </div>

  <!-- ===== 阅读器 ===== -->
  <div v-else class="space-y-4">
    <div class="fixed left-1/2 top-3 z-[95] flex max-w-[92vw] -translate-x-1/2 items-center gap-2 rounded-full bg-surface/85 px-3.5 py-1.5 shadow-2 backdrop-blur-md">
      <button class="flex shrink-0 items-center gap-1 text-[13px] font-bold text-dim transition-colors hover:text-primary" @click="backDetail">
        <ArrowLeft class="size-4" />章节
      </button>
      <span class="truncate text-[12.5px] text-faint">{{ detail?.title }}<template v-if="curEp?.title"> · {{ curEp.title }}</template></span>
    </div>

    <div v-if="loadingEp" class="flex items-center justify-center gap-2 py-16 text-faint">
      <Loader2 class="size-5 animate-spin" />加载图片…
    </div>
    <div v-else-if="err" class="card empty">{{ err }}</div>
    <div v-else-if="!images.length" class="card empty">这一话没有图片</div>

    <div v-else class="space-y-1">
      <ComicImage v-for="(u, i) in images" :key="i" :src="u" />
      <div class="mt-6 flex items-center justify-between gap-2">
        <button class="btn btn-ghost btn-sm" :disabled="epIndex <= 0" @click="stepEpisode(-1)">
          <ChevronLeft class="size-4" />上一话
        </button>
        <button class="btn btn-ghost btn-sm" @click="backDetail">章节</button>
        <button class="btn btn-ghost btn-sm" :disabled="epIndex < 0 || epIndex >= episodes.length - 1" @click="stepEpisode(1)">
          下一话<ChevronRight class="size-4" />
        </button>
      </div>
    </div>
  </div>
</template>
