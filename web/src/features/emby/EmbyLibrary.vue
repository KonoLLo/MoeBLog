<script setup lang="ts">
import { computed, h, nextTick, onActivated, onBeforeUnmount, onDeactivated, ref, shallowReactive, watch } from 'vue'
import { ArrowLeft, Film, Play, X } from 'lucide-vue-next'
import MediaCard from '@/components/MediaCard.vue'
import MediaGrid from '@/components/MediaGrid.vue'
import MediaRow from '@/components/MediaRow.vue'
import PageNav from '@/components/PageNav.vue'
import SearchBar from '@/components/SearchBar.vue'
import SelectMenu from '@/components/SelectMenu.vue'
import { RequestScope } from '@/lib/abort'
import type { EmbyClient } from './client'
import { browse, episodes, itemDetail, libraries, resumeItems, seasons, timeLabel, type EmbyItem } from './catalog'

const props = defineProps<{ client: EmbyClient }>()
const emit = defineEmits<{ play: [item: EmbyItem] }>()

// 每块内容独立取消、重试。即便请求已经完成，切换后的旧结果也不能覆盖新状态。
function resource<T>() {
  const scope = new RequestScope()
  const state = shallowReactive({
    data: undefined as T | undefined,
    pending: false,
    failed: false,
    reset() {
      scope.abort()
      state.pending = state.failed = false
      state.data = undefined
    },
    async load(fetchData: (signal: AbortSignal) => Promise<T>, refresh = false) {
      if (!refresh) state.data = undefined
      state.failed = false
      const signal = scope.next()
      state.pending = true
      try {
        const data = await fetchData(signal)
        if (signal.aborted) return
        state.data = data
        return data
      } catch {
        if (!signal.aborted) {
          state.data = undefined
          state.failed = true
        }
      } finally {
        if (!signal.aborted) state.pending = false
      }
    },
  })
  onBeforeUnmount(() => scope.abort())
  onDeactivated(() => scope.abort())
  return state
}

const views = resource<EmbyItem[]>()
const recent = resource<EmbyItem[]>()
const results = resource<Awaited<ReturnType<typeof browse>>>()
const detail = resource<EmbyItem>()
const seasonList = resource<EmbyItem[]>()
const episodeList = resource<Awaited<ReturnType<typeof episodes>>>()
const library = ref('')
const input = ref('')
const term = ref('')
const page = ref(1)
const selected = ref('')
const season = ref('')
const episodePage = ref(1)
const libraryOptions = computed(() => [
  { label: '全部媒体库', value: '' },
  ...(views.data || []).map(item => ({ label: item.Name, value: item.Id })),
])
const seasonOptions = computed(() => (seasonList.data || []).map(item => ({ label: item.Name, value: item.Id })))

function loadViews() {
  void views.load(signal => libraries(props.client, signal))
}
function loadRecent() {
  void recent.load(signal => resumeItems(props.client, signal), true)
}
function loadPage(n = 1) {
  page.value = n
  void results.load(signal => browse(props.client, library.value, term.value, n, signal))
}
function search(value: string) {
  input.value = term.value = value.trim()
  loadPage()
}
function pickLibrary(value: string | number) {
  library.value = String(value)
  loadPage()
}
function loadEpisodes(n = 1, refresh = false) {
  episodePage.value = n
  void episodeList.load(signal => episodes(props.client, selected.value, season.value, n, signal), refresh)
}
function pickSeason(value: string | number) {
  season.value = String(value)
  loadEpisodes()
}
async function loadSeasons() {
  const list = await seasonList.load(signal => seasons(props.client, selected.value, signal))
  const first = list?.find(item => item.IndexNumber !== 0) ?? list?.[0]
  if (first) pickSeason(first.Id)
}
async function loadDetail() {
  const item = await detail.load(signal => itemDetail(props.client, selected.value, signal), true)
  if (item?.Type === 'Series') void loadSeasons()
}

let scrollTop = 0
function open(item: EmbyItem) {
  scrollTop = window.scrollY
  selected.value = item.Id
  window.scrollTo({ top: 0, behavior: 'instant' })
  void loadDetail()
}
function clearDetail() {
  detail.reset()
  seasonList.reset()
  episodeList.reset()
  selected.value = season.value = ''
}
function back() {
  clearDetail()
  void nextTick(() => window.scrollTo({ top: scrollTop, behavior: 'instant' }))
}

let inactive = false
watch(() => props.client, () => {
  clearDetail()
  views.reset()
  recent.reset()
  results.reset()
  library.value = input.value = term.value = ''
  page.value = 1
  if (!inactive) {
    loadViews()
    loadRecent()
    loadPage()
  }
}, { immediate: true })
onDeactivated(() => { inactive = true })
onActivated(() => {
  if (!inactive) return
  inactive = false
  loadRecent()
  if (!views.data) loadViews()
  if (!results.data) loadPage(page.value)
  if (season.value) loadEpisodes(episodePage.value, true)
  else if (selected.value) void loadDetail()
})

// 私人封面不经过站点的图片代理。加载失败时显示下层占位图标。
function Poster({ item }: { item: EmbyItem }) {
  const tag = item.ImageTags?.Primary
  return h('span', { class: 'absolute inset-0 grid place-items-center bg-surface-strong', 'aria-hidden': true }, [
    h(Film, { class: 'size-8 text-faint' }),
    typeof tag === 'string' && tag ? h('img', {
      src: props.client.image(item.Id, tag, 360), alt: '', class: 'absolute inset-0 size-full object-cover',
      loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer',
      onError: (event: Event) => { (event.currentTarget as HTMLImageElement).hidden = true },
    }) : null,
  ])
}

function kind(item: EmbyItem) {
  return item.Type === 'Movie' ? '电影' : item.Type === 'Series' ? '剧集' : '视频'
}
function position(item: EmbyItem) {
  return timeLabel(item.UserData?.PlaybackPositionTicks)
}
function episodeLabel(item: EmbyItem) {
  const s = item.ParentIndexNumber
  const e = item.IndexNumber
  return [s != null ? `第 ${s} 季` : '', e != null ? `第 ${e} 集` : '', item.Name].filter(Boolean).join(' · ')
}
function episodeStatus(item: EmbyItem) {
  const number = item.IndexNumber != null ? `第 ${item.IndexNumber} 集` : ''
  const status = position(item) ? '续播 ' + position(item) : item.UserData?.Played ? '已看完' : timeLabel(item.RunTimeTicks)
  return [number, status].filter(Boolean).join(' · ')
}
function description(item: EmbyItem) {
  const genres = Array.isArray(item.Genres) ? item.Genres : []
  return [kind(item), item.ProductionYear, timeLabel(item.RunTimeTicks), ...genres].filter(Boolean).join(' · ')
}
</script>

<template>
  <div class="emby-library">
    <div v-show="!selected" class="space-y-7">
      <SearchBar v-model="input" placeholder="搜索电影、剧集或视频" @submit="search(input)">
        <div class="col-span-full min-w-0 sm:w-56">
          <SelectMenu :model-value="library" :options="libraryOptions" sr-label="媒体库" block @update:model-value="pickLibrary" />
        </div>
      </SearchBar>
      <p v-if="views.failed" role="alert" class="text-sm text-dim">
        媒体库选项加载失败。<button class="btn btn-ghost btn-sm" @click="loadViews">重试</button>
      </p>

      <template v-if="!term && !library">
        <p v-if="recent.failed" role="alert" class="text-sm text-dim">
          继续观看加载失败。<button class="btn btn-ghost btn-sm" @click="loadRecent">重试</button>
        </p>
        <MediaRow v-else-if="recent.data?.length" title="继续观看" class="resume">
          <MediaCard v-for="item in recent.data" :key="item.Id"
            :title="item.SeriesName || item.Name" :sub="item.Type === 'Episode' ? episodeLabel(item) : kind(item)"
            :tag="position(item)" action="继续播放" :disabled="recent.pending" @click="emit('play', item)">
            <template #cover><Poster :item="item" /></template>
          </MediaCard>
        </MediaRow>
      </template>

      <section ref="grid" class="scroll-mt-24">
        <div class="mb-4 flex items-center justify-between gap-2">
          <h2 class="h-sec min-w-0"><span class="truncate">{{ term ? `“${term}” 的搜索结果` : '浏览影片' }}</span></h2>
          <button v-if="term" class="btn btn-ghost btn-sm shrink-0" @click="search('')"><X class="size-4" />清除搜索</button>
        </div>
        <div v-if="results.failed" class="empty" role="alert">
          影片加载失败。<button class="btn btn-soft" @click="loadPage(page)">重试</button>
        </div>
        <MediaGrid v-else :loading="results.pending" :empty="results.data?.items.length ? '' : term ? '没有匹配的影片' : '暂无影片'">
          <MediaCard v-for="item in results.data?.items" :key="item.Id" :title="item.Name"
            :sub="[kind(item), item.ProductionYear].filter(Boolean).join(' · ')" :score="item.CommunityRating"
            :action="item.Type === 'Series' ? '选集' : '查看详情'" @click="open(item)">
            <template #cover><Poster :item="item" /></template>
          </MediaCard>
        </MediaGrid>
        <PageNav v-if="results.data" :page="page" :pages="results.data.pages" :has-next="results.data.hasNext" jumpable
          @change="loadPage($event); ($refs.grid as HTMLElement).scrollIntoView()" />
      </section>
    </div>

    <section v-if="selected" class="space-y-5">
      <button class="btn btn-ghost" @click="back"><ArrowLeft class="size-4" />返回{{ term ? '搜索结果' : '影库' }}</button>
      <div v-if="detail.pending && !detail.data" class="skel h-60" aria-busy="true" />
      <div v-else-if="detail.failed" class="empty" role="alert">
        影片详情加载失败。<button class="btn btn-soft" @click="loadDetail">重试</button>
      </div>
      <article v-else-if="detail.data" class="detail card grid items-start gap-4 p-4 sm:gap-6 sm:p-6">
        <div class="relative aspect-[2/3] overflow-hidden rounded-xl"><Poster :item="detail.data" /></div>
        <div class="min-w-0 space-y-3">
          <h2 class="text-xl font-bold sm:text-2xl">{{ detail.data.Name }}</h2>
          <p class="text-sm text-dim">{{ description(detail.data) }}</p>
          <button v-if="detail.data.Type !== 'Series'" class="btn" :disabled="detail.pending" @click="emit('play', detail.data)">
            <Play class="size-4" />{{ position(detail.data) ? '续播 ' + position(detail.data) : '播放' }}
          </button>
        </div>
        <p v-if="detail.data.Overview" class="col-span-full whitespace-pre-line text-sm leading-7 text-dim sm:col-start-2">{{ detail.data.Overview }}</p>
      </article>

      <section v-if="detail.data?.Type === 'Series'" ref="episodeGrid" class="scroll-mt-24">
        <div class="mb-4 flex items-center justify-between gap-3">
          <h3 class="h-sec shrink-0">选集</h3>
          <div v-if="seasonOptions.length" class="min-w-0 max-w-60">
            <SelectMenu :options="seasonOptions" :model-value="season" sr-label="季" block @update:model-value="pickSeason" />
          </div>
        </div>
        <div v-if="seasonList.pending || (episodeList.pending && !episodeList.data)" class="skel h-32" aria-busy="true" />
        <div v-else-if="seasonList.failed || episodeList.failed" class="empty" role="alert">
          选集加载失败。<button class="btn btn-soft" @click="seasonList.failed ? loadSeasons() : loadEpisodes(episodePage)">重试</button>
        </div>
        <p v-else-if="!episodeList.data?.items.length" class="empty">暂无可播放的集数</p>
        <div v-else class="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          <button v-for="episode in episodeList.data.items" :key="episode.Id" class="episode card flex min-w-0 items-center gap-3 p-3 text-left" :disabled="episodeList.pending" @click="emit('play', episode)">
            <Play class="size-4 shrink-0 text-primary" />
            <span class="min-w-0">
              <span class="line-clamp-2 font-semibold">{{ episode.Name }}</span>
              <span class="text-sm text-dim">{{ episodeStatus(episode) }}</span>
            </span>
          </button>
        </div>
        <PageNav v-if="episodeList.data" :page="episodePage" :pages="episodeList.data.pages" :has-next="episodeList.data.hasNext" jumpable
          @change="loadEpisodes($event); ($refs.episodeGrid as HTMLElement).scrollIntoView()" />
      </section>
    </section>
  </div>
</template>

<style scoped>
.emby-library { min-width: 0; overflow-wrap: anywhere; }
.emby-library :deep(.mcard > div) { width: 100%; }
.emby-library .resume :deep(.row-scroll > .mcard) { flex-basis: min(64vw, 256px); }
.emby-library .resume :deep(.mcard .mcover) { aspect-ratio: 16 / 9; }
.detail { grid-template-columns: min(25vw, 160px) minmax(0, 1fr); }
.episode:hover, .episode:focus-visible { border-color: var(--primary); background: var(--primary-soft); }
@media (min-width: 640px) {
  .detail { grid-template-rows: auto 1fr; }
  .detail > div:first-child { grid-row: span 2; }
}
</style>
