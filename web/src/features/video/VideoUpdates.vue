<script setup lang="ts">
import { computed } from 'vue'
import { BookmarkPlus, ChevronRight, Film } from 'lucide-vue-next'
import { videoShelfStatuses } from '@shared/media/videoShelf'
import LazyImage from '@/components/LazyImage.vue'
import type { useVideoShelf, VideoShelfItem } from './useVideoShelf'
import { mixVideoRows } from './mixVideoRows'
import { selectedSeason, type PublicSeries } from './seasonGroups'
import EmbyPoster from '../emby/EmbyPoster.vue'
import type { VideoEmby } from '../emby/useVideoEmby'
import type { EmbyShelfRow } from '../emby/videoRows'

const props = defineProps<{ shelf: ReturnType<typeof useVideoShelf>; emby: VideoEmby; sitesReady: boolean }>()
const emit = defineEmits<{ open: [item: VideoShelfItem]; shelf: []; browse: [] }>()
const rows = computed(() => {
  const updates = props.shelf.updates.value
  const others = props.shelf.displayItems.value.filter(row => !row.newEpisodes && row.status !== 'finished' && props.shelf.canDisplay(row))
  others.sort((a,b) => Number(b.status === 'watching') - Number(a.status === 'watching'))
  const remote = props.emby.shelf.value.filter(item => item.status !== 'finished')
  remote.sort((a,b) => Number(b.status === 'watching') - Number(a.status === 'watching'))
  return [...updates, ...mixVideoRows(others, remote)].slice(0,3)
})
function updateSeason(item: PublicSeries) {
  const fresh = item.seasons?.filter(part => part.item.newEpisodes)
    .sort((a, b) => b.item.updatedAt - a.item.updatedAt)[0]
  return fresh?.item ?? selectedSeason(item)
}
function subtitle(item: PublicSeries | EmbyShelfRow) {
  if ('emby' in item) return 'Emby · ' + (item.summary || item.resume || videoShelfStatuses[item.status])
  const season = updateSeason(item)
  const recent = props.shelf.progress(season)
  const label = item.seasons?.find(part => part.item.vodId === season.vodId)?.label
  return [label, recent?.episode ? '上次看至 ' + recent.episode : videoShelfStatuses[item.status]].filter(Boolean).join(' · ')
}
</script>

<template>
  <section class="v-updates" aria-label="追剧更新">
    <div class="updates-head">
      <h2>追剧更新</h2>
      <button type="button" @click="emit('shelf')">我的追剧<ChevronRight :size="15" /></button>
    </div>
    <div v-if="rows.length" class="updates-list">
      <button v-for="item in rows" :key="'emby' in item ? item.key : shelf.key(item)" type="button" class="update"
        @click="'emby' in item ? emby.openSeries(item.emby) : emit('open',updateSeason(item))">
        <span class="update-poster">
          <EmbyPoster v-if="'emby' in item && emby.client.value" :item="item.emby" :client="emby.client.value" thumbnail eager />
          <LazyImage v-else-if="'pic' in item && item.pic" :src="item.pic" :priority="4" alt="" />
          <Film v-else :size="18" />
        </span>
        <span class="summary"><b>{{ item.name }}</b><small>{{ subtitle(item) }}</small></span>
        <span v-if="'emby' in item" class="count">{{ videoShelfStatuses[item.status] }}</span>
        <span v-else-if="sitesReady && !shelf.canSave(item)" class="count fresh">恢复片源</span>
        <span v-else class="count" :class="{ fresh:item.newEpisodes }">
          {{ item.newEpisodes ? '新增 ' + item.newEpisodes + ' 集' : item.episodeCount > 1 ? '共 ' + item.episodeCount + ' 集' : '正片' }}
        </span>
      </button>
    </div>
    <div v-else-if="shelf.mode.value === 'checking' || emby.loading.value" class="skel flex-1 min-h-28" aria-label="正在读取追剧" />
    <div v-else-if="emby.failed.value" class="empty-queue">
      <p>Emby 追剧暂时无法加载。</p>
      <button type="button" class="btn btn-soft btn-sm" @click="emby.retry">重试</button>
    </div>
    <div v-else class="empty-queue">
      <BookmarkPlus :size="26" />
      <div><b>还没有在追的影片</b><p>在影片详情里点「收藏」，就能在这里查看更新。</p></div>
      <button type="button" class="btn btn-soft btn-sm" @click="emit('browse')">去挑选</button>
    </div>
  </section>
</template>

<style scoped>
.v-updates { display:flex; flex-direction:column; min-width:0; }
.updates-head,.updates-head button,.update { display:flex; align-items:center; }
.updates-head { justify-content:space-between; margin-bottom:10px; }
.updates-head h2 { font-size:21px; font-weight:750; letter-spacing:-.02em; }
.updates-head button { gap:3px; min-height:38px; color:var(--color-text-muted); font-size:13px; }
.updates-head button:hover,.update:hover b,.fresh { color:var(--primary); }
.updates-list { display:grid; align-content:start; gap:clamp(9px,1vw,15px); }
.update { text-align:left; gap:clamp(10px,1.2vw,16px); min-width:0; }
.update-poster {
  position:relative; display:grid; place-items:center; flex:none; border-radius:10px;
  width:clamp(48px,4.5vw,66px); aspect-ratio:2 / 3; background:var(--color-surface-muted); overflow:hidden;
}
.update-poster :deep(img) { width:100%; height:100%; position:absolute; inset:0; object-fit:contain; }
.summary { min-width:0; display:grid; gap:4px; }
.summary b,.summary small { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.summary b { font-size:15px; font-weight:650; }
.summary small,.count,.empty-queue p { font-size:13px; color:var(--color-text-muted); }
.count { white-space:nowrap; margin-left:auto; }
.count.fresh { color:var(--primary); font-weight:650; }
.empty-queue {
  flex:1; display:flex; flex-direction:column; align-items:center; justify-content:center;
  gap:12px; border-radius:var(--radius-panel-lg); text-align:center; background:var(--color-surface-muted);
  padding:19px;
}
.empty-queue>svg { color:var(--primary); }
.empty-queue p { line-height:1.7; margin:6px 0 0; text-wrap:balance; }
@media(max-width:760px) {
  .updates-head h2 { font-size:18px; }
  .updates-head { margin-bottom:6px; }
  .empty-queue { flex-direction:row; text-align:left; padding:13px; }
  .empty-queue>svg { display:none; }
  .empty-queue p { font-size:12px; }
  .empty-queue .btn { margin-left:auto; flex-shrink:0; }
}
</style>
