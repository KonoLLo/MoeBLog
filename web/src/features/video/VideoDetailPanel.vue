<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Bookmark, BookmarkCheck, ChevronLeft, ChevronRight, Film, Layers, Play, Star } from 'lucide-vue-next'
import BrowseBar from '@/components/BrowseBar.vue'
import LazyImage from '@/components/LazyImage.vue'
import MediaCard from '@/components/MediaCard.vue'
import MediaRow from '@/components/MediaRow.vue'
import SelectMenu from '@/components/SelectMenu.vue'
import { fmtDuration } from '@/lib/format'
import { episodePageSize, episodeWindow, relatedVideos } from './videoDetail'
import { videoPoster, type ProgressItem } from './videoHistory'
import { matchEpisode } from './videoQuality'
import type { VideoDetail } from './useVideoPlayer'
import type { GroupedVideo } from './videoResults'

const props = withDefaults(defineProps<{
  detail: VideoDetail
  saved: boolean
  canSave?: boolean
  resume?: ProgressItem
  similar: GroupedVideo[]
  loading?: boolean
}>(), { canSave: true })
const emit = defineEmits<{ play: [i: number]; save: []; source: []; open: [item: GroupedVideo]; back: [] }>()

const broken = ref(false)
const expanded = ref(false)
const page = ref(0)
const cover = computed(() => videoPoster(props.detail.pic))
const related = computed(() => relatedVideos(props.detail, props.similar))
const meta = computed(() => {
  const d = props.detail
  return [...new Set([d.year, d.area, d.category, d.language].filter(Boolean))].join(' · ')
})
const intro = computed(() => props.detail.content?.trim() || '')
const longIntro = computed(() => intro.value.length > 160)
const last = computed(() => props.resume ? matchEpisode(props.detail.episodes, props.resume.episode) : -1)
const windowed = computed(() => episodeWindow(props.detail.episodes, page.value))
const longNames = computed(() => windowed.value.rows.some(e => e.label.length > 4))
watch(cover, () => { broken.value = false })
watch(() => props.detail, () => { expanded.value = false })
watch([() => props.detail, last], () => {
  page.value = Math.floor(Math.max(last.value, 0) / episodePageSize)
}, { immediate: true })
</script>

<template>
  <div class="video-detail">
    <BrowseBar @back="emit('back')">
      <span v-if="loading" role="status" class="text-sm text-faint">正在查找线路…</span>
    </BrowseBar>

    <article class="card feature">
      <div class="poster">
        <LazyImage v-if="cover && !broken" :src="cover" alt="" :priority="0" @error="broken = true" />
        <Film v-else aria-hidden="true" class="size-10" />
      </div>
      <header class="identity">
        <h1>{{ detail.name }}</h1>
        <div class="facts">
          <span v-if="detail.score && detail.score > 0 && detail.score <= 10" class="rating">
            <Star aria-hidden="true" class="size-4 fill-current" /><span class="sr-only">评分</span>{{ detail.score }}
          </span>
          <span v-if="meta">{{ meta }}</span>
        </div>
        <p v-if="detail.remarks" class="release">{{ detail.remarks }}</p>
      </header>
      <div class="description">
        <dl v-if="detail.director || detail.actors">
          <template v-if="detail.director"><dt>导演</dt><dd>{{ detail.director }}</dd></template>
          <template v-if="detail.actors"><dt>主演</dt><dd>{{ detail.actors }}</dd></template>
        </dl>
        <p v-if="intro" class="summary">
          {{ longIntro && !expanded ? intro.slice(0, 160) + '…' : intro }}
          <button v-if="longIntro" type="button" :aria-expanded="expanded" @click="expanded = !expanded">
            {{ expanded ? '收起简介' : '展开简介' }}
          </button>
        </p>
      </div>
      <div class="controls">
        <p v-if="resume" class="progress-note">
          上次看到 <span v-if="detail.episodes.length > 1">{{ resume.episode }} · </span>{{ fmtDuration(resume.position_sec) }}
          <template v-if="resume.duration_sec > 0"> / {{ fmtDuration(resume.duration_sec) }}</template>
        </p>
        <div class="actions">
          <button class="btn start" type="button" :disabled="!detail.episodes.length" @click="emit('play', resume ? -1 : 0)">
            <Play class="size-4 fill-current" aria-hidden="true" />{{ resume ? '继续观看' : '立即播放' }}
          </button>
          <button v-if="canSave !== false" class="btn" :class="saved ? 'btn-soft' : 'btn-ghost'"
            type="button" :aria-pressed="saved" @click="emit('save')">
            <BookmarkCheck v-if="saved" class="size-4" aria-hidden="true" />
            <Bookmark v-else class="size-4" aria-hidden="true" />
            {{ saved ? '已收藏' : '收藏' }}
          </button>
        </div>
      </div>
    </article>

    <section class="card episodes">
      <div class="episode-head">
        <h2 class="h-sec">选集</h2>
        <span class="count">共 {{ detail.episodes.length }} 集</span>
        <span class="line-name">{{ [detail.siteName, detail.srcName].filter(Boolean).join(' · ') }}</span>
        <button type="button" class="btn btn-ghost btn-sm" @click="emit('source')">
          <Layers class="size-4" aria-hidden="true" />查看线路
        </button>
      </div>
      <div v-if="windowed.options.length > 1" class="pages">
        <button type="button" class="ico" aria-label="上一组选集" :disabled="!page" @click="page--">
          <ChevronLeft class="size-5" />
        </button>
        <SelectMenu :model-value="windowed.current" :options="windowed.options" sr-label="选集范围"
          @update:model-value="page = Number($event)" />
        <button type="button" class="ico" aria-label="下一组选集" :disabled="page + 1 >= windowed.options.length" @click="page++">
          <ChevronRight class="size-5" />
        </button>
      </div>
      <div v-if="windowed.rows.length" class="episode-grid" :class="{ named: longNames }">
        <button v-for="ep in windowed.rows" :key="ep.i" type="button" :title="ep.name" :aria-label="'播放 ' + ep.name"
          :aria-current="ep.i === last ? 'true' : undefined" @click="emit('play', ep.i)">
          <Play v-if="ep.i === last" class="size-3 shrink-0 fill-current" aria-hidden="true" />
          <span>{{ ep.label }}</span>
        </button>
      </div>
      <p v-else class="text-sm text-dim">当前线路没有可播放的剧集</p>
    </section>

    <MediaRow v-if="related.length" title="相关推荐">
      <MediaCard v-for="it in related" :key="JSON.stringify([it.name, it.year])"
        :title="it.name" :cover="videoPoster(it.pic)" :sub="[it.year, it.category].filter(Boolean).join(' · ')"
        @click="emit('open', it)" />
    </MediaRow>
  </div>
</template>

<style scoped>
.video-detail {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 20px;
}
.feature, .episodes {
  padding: clamp(18px, 2.3vw, 32px);
  overflow-wrap: anywhere;
}
.feature {
  display: grid;
  grid-template-columns: clamp(180px, 20vw, 240px) minmax(0, 1fr);
  grid-template-rows: auto auto auto;
  align-content: center;
  gap: 18px clamp(22px, 3vw, 42px);
}
.poster {
  position: relative;
  grid-row: 1 / 4;
  align-self: start;
  display: grid;
  place-items: center;
  width: 100%;
  aspect-ratio: 2 / 3;
  border-radius: var(--radius-image);
  background: var(--surface-2);
  color: var(--faint);
  overflow: hidden;
  box-shadow: var(--sh-1);
}
.poster img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover }
.identity { align-self: end }
h1 { font-size: clamp(24px, 2.6vw, 36px); line-height: 1.25; font-weight: 750; text-wrap: balance }
.facts, .rating, .actions, .episode-head, .pages {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
.facts { margin-top: 12px; font-size: 14px; color: var(--dim) }
.rating { gap: 5px; color: var(--warn); font-size: 16px; font-weight: 700 }
.release { margin-top: 8px; color: var(--primary-deep); font-size: 14px; font-weight: 600 }
.description { font-size: 14px; color: var(--dim); line-height: 1.8; align-self: center }
dl { display: grid; grid-template-columns: 2.5em 1fr; gap: 4px 10px }
dt, .progress-note, .count, .line-name { color: var(--faint) }
dl + .summary { margin-top: 12px }
.summary { max-width: 74em; white-space: pre-line }
.summary button { color: var(--primary); font-weight: 600 }
.progress-note { margin-bottom: 8px; font-size: 13px; font-variant-numeric: tabular-nums }
.start { min-width: 144px }
.episodes { display: grid; gap: 16px }
.count, .line-name { font-size: 13px }
.line-name { flex: 1; text-align: right; overflow: hidden; white-space: nowrap; text-overflow: ellipsis }
.pages { gap: 4px }
.pages button:disabled { opacity: .4 }
.episode-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(72px, 1fr)); gap: 8px }
.episode-grid.named { grid-template-columns: repeat(auto-fill, minmax(min(145px, 100%), 1fr)) }
.episode-grid button {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-width: 0;
  min-height: var(--touch-target);
  padding: 6px;
  background: var(--surface-2);
  border-radius: var(--radius-control);
  font-size: 14px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.episode-grid button:hover { color: var(--primary-deep); background: var(--primary-soft) }
.episode-grid [aria-current] { background: var(--primary); color: var(--on-primary) }
@media (max-width: 680px) {
  .video-detail { gap: 14px }
  .feature, .episodes { padding: 15px }
  .feature { grid-template-columns: clamp(88px, 29vw, 148px) minmax(0, 1fr); gap: 16px }
  .poster { grid-row: 1 }
  .identity { align-self: center }
  h1 { font-size: 21px }
  .facts { margin-top: 8px; font-size: 13px; gap: 6px }
  .description, .controls { grid-column: 1 / -1 }
  .description { grid-row: 3 }
  .controls { grid-row: 2 }
  .start { min-width: 0; flex: 1 }
  .line-name { order: 1; flex-basis: 100%; text-align: left; white-space: normal }
  .episode-head .btn { margin-left: auto; min-height: var(--touch-target) }
  .episode-grid { grid-template-columns: repeat(auto-fill, minmax(56px, 1fr)) }
}
</style>
