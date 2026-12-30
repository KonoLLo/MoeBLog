<script setup lang="ts">
import { computed, onActivated, onDeactivated, ref, watch } from 'vue'
import { Play } from 'lucide-vue-next'
import PageNav from '@/components/PageNav.vue'
import SelectMenu from '@/components/SelectMenu.vue'
import { episodes, itemDetail, kind, seasons, timeLabel, type EmbyItem } from './catalog'
import type { EmbyClient } from './client'
import EmbyFollow from './EmbyFollow.vue'
import EmbyPoster from './EmbyPoster.vue'
import type { EmbyFollows } from './follows'
import { useEmbyResource } from './useEmbyResource'

const props = defineProps<{ client: EmbyClient; follows: EmbyFollows; itemId: string; knownSeasons?: EmbyItem[]; grouped?: boolean }>()
const emit = defineEmits<{ play: [item: EmbyItem] }>()

const detail = useEmbyResource<EmbyItem>()
const seasonList = useEmbyResource<EmbyItem[]>()
const episodeList = useEmbyResource<Awaited<ReturnType<typeof episodes>>>()
const season = ref('')
const episodePage = ref(1)
const seasonOptions = computed(() => (seasonList.data || []).map(item => ({ label: item.Name, value: item.Id })))

function loadEpisodes(n = 1, refresh = false) {
  episodePage.value = n
  void episodeList.load(signal => episodes(props.client, props.itemId, season.value, n, signal), refresh)
}
function pickSeason(value: string | number) {
  season.value = String(value)
  loadEpisodes()
}
function loadSeasons() {
  if (props.knownSeasons?.length) seasonList.data = props.knownSeasons
  else void seasonList.load(signal => seasons(props.client, props.itemId, signal))
}
function loadDetail() {
  void detail.load(signal => itemDetail(props.client, props.itemId, signal), true)
}

let inactive = false
watch([() => props.client, () => props.itemId], () => {
  detail.reset()
  seasonList.reset()
  episodeList.reset()
  season.value = ''
  episodePage.value = 1
  if (!inactive) loadDetail()
}, { immediate: true })
watch(() => detail.data, item => {
  if (!inactive && item?.Type === 'Series') loadSeasons()
})
watch(() => seasonList.data, list => {
  const first = list?.find(item => item.IndexNumber !== 0) ?? list?.[0]
  if (!inactive && first) pickSeason(first.Id)
})
onDeactivated(() => { inactive = true })
onActivated(() => {
  if (!inactive) return
  inactive = false
  // 播放返回时保留当前季、页码和已有内容，原位刷新观看进度。
  if (season.value) loadEpisodes(episodePage.value, true)
  else loadDetail()
})

function resumeLabel(item: EmbyItem) {
  const position = timeLabel(item.UserData?.PlaybackPositionTicks)
  return position ? '续播 ' + position : ''
}
function episodeStatus(item: EmbyItem) {
  const number = item.IndexNumber != null ? `第 ${item.IndexNumber} 集` : ''
  const status = resumeLabel(item) || (item.UserData?.Played ? '已看完' : timeLabel(item.RunTimeTicks))
  return [number, status].filter(Boolean).join(' · ')
}
function description(item: EmbyItem) {
  const genres = Array.isArray(item.Genres) ? item.Genres : []
  return [kind(item), item.ProductionYear, timeLabel(item.RunTimeTicks), ...genres].filter(Boolean).join(' · ')
}
</script>

<template>
  <section class="space-y-5 min-w-0 [overflow-wrap:anywhere]">
    <div v-if="detail.pending && !detail.data" class="skel h-60" aria-busy="true" />
    <div v-else-if="detail.failed" class="empty" role="alert">
      影片详情加载失败。<button class="btn btn-soft" @click="loadDetail">重试</button>
    </div>
    <article v-else-if="detail.data" class="detail card grid items-start gap-4 p-4 sm:gap-6 sm:p-6">
      <div class="relative aspect-[2/3] overflow-hidden rounded-xl"><EmbyPoster :client="client" :item="detail.data" /></div>
      <div class="min-w-0 space-y-3">
        <h2 class="text-xl font-bold sm:text-2xl">{{ detail.data.Name }}</h2>
        <p class="text-sm text-dim">{{ description(detail.data) }}</p>
        <EmbyFollow v-if="detail.data.Type === 'Series'" :follows="follows" :item="detail.data" />
        <button v-else class="btn" :disabled="detail.pending" @click="emit('play', detail.data)">
          <Play class="size-4" />{{ resumeLabel(detail.data) || '播放' }}
        </button>
      </div>
      <p v-if="detail.data.Overview" class="col-span-full whitespace-pre-line text-sm leading-7 text-dim sm:col-start-2">{{ detail.data.Overview }}</p>
    </article>

    <section v-if="detail.data?.Type === 'Series'" ref="episodeGrid" class="scroll-mt-24">
      <div class="mb-4 flex items-center justify-between gap-3">
        <h3 class="h-sec shrink-0">选集</h3>
        <div v-if="seasonOptions.length > (grouped ? 1 : 0)" class="min-w-0 max-w-60">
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
</template>

<style scoped>
.detail { grid-template-columns: min(25vw, 160px) minmax(0, 1fr); }
.episode:hover, .episode:focus-visible { border-color: var(--primary); background: var(--primary-soft); }
@media (min-width: 640px) {
  .detail { grid-template-rows: auto 1fr; }
  .detail > div:first-child { grid-row: span 2; }
}
</style>
