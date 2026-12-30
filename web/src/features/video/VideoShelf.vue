<script setup lang="ts">
import { computed, onDeactivated, ref, watch } from 'vue'
import { Check, History, Pencil, RefreshCw, Trash2, Tv } from 'lucide-vue-next'
import LazyImage from '@/components/LazyImage.vue'
import PageNav from '@/components/PageNav.vue'
import { fmtDuration } from '@/lib/format'
import { videoShelfStatuses as statuses, type VideoShelfItem, type VideoShelfStatus } from '@shared/media/videoShelf'
import { videoShelfPageSize as size } from './videoShelfCheck'
import type { VideoShelf } from './useVideoShelf'
import { mixVideoRows } from './mixVideoRows'
import { selectedSeason } from './seasonGroups'
import VideoSeasonTabs from './VideoSeasonTabs.vue'
import type { VideoEmby } from '../emby/useVideoEmby'
import EmbyPoster from '../emby/EmbyPoster.vue'

const props = defineProps<{ shelf: VideoShelf; emby: VideoEmby; sitesReady: boolean }>()
const emit = defineEmits<{ open: [item: VideoShelfItem] }>()
const { displayItems: items, key, busy, report, failures, mode, canSave, check, cancel, progress, remove } = props.shelf
const page = ref(1)
const status = ref<VideoShelfStatus | ''>('')
const broken = ref(new Set<string>())
const editing = ref('')
const draftStatus = ref<VideoShelfStatus>('want')
const combined = computed(() => mixVideoRows(items.value, props.emby.shelf.value))
const filtered = computed(() => status.value ? combined.value.filter(item => item.status === status.value) : combined.value)
const visible = computed(() => filtered.value.slice((page.value - 1) * size, page.value * size))
const selected = ref(new Map<string, string>())
const cards = computed(() => visible.value.map(group => {
  if ('emby' in group) {
    const options = group.seasons?.map(part => ({ label: part.label, id: part.item.emby.Id }))
    const groupKey = group.seasons?.[0].item.key ?? group.key
    const item = group.seasons?.find(part => part.item.emby.Id === selected.value.get(groupKey))?.item ?? group
    const summary = [!options && item.year, 'Emby', group.summary].filter(Boolean).join(' · ')
    return { item, groupKey, group, options, summary, active: item.emby.Id, id: item.key,
      resume: item.resume, pct: item.pct, available: true }
  }
  const options = group.seasons?.map(part => ({ label: part.label, id: part.item.vodId }))
  const groupKey = key(group.seasons?.[0].item ?? group)
  const item = selectedSeason(group, selected.value.get(groupKey))
  const last = progress(item)
  const pct = last?.duration_sec ? Math.min(100, Math.round(100 * last.position_sec / last.duration_sec)) : 0
  const resume = last && [last.episode, fmtDuration(last.position_sec), last.duration_sec ? pct + '%' : ''].filter(Boolean).join(' · ')
  const summary = [options ? options.length + ' 季' : item.year, group.episodeCount + ' 集', group.siteName].filter(Boolean).join(' · ')
  return { item, groupKey, group, options, summary, active: item.vodId, resume, pct, id: key(item), available: canSave(item) }
}))
// 每张卡只检查当前选择的一季，沿用单页请求上限。
const publicItems = computed(() => cards.value.flatMap(({ item, available }) => 'emby' in item || !available ? [] : [item]))
const refreshing = ref(false)

async function checkPage() {
  if (refreshing.value) return
  refreshing.value = true
  try {
    await Promise.all([check(publicItems.value), !props.emby.loading.value && props.emby.refreshShelf()])
  } finally { refreshing.value = false }
}

function selectSeason(groupKey: string, id: string) {
  editing.value = ''
  selected.value.set(groupKey, id)
}

function reset() {
  status.value = editing.value = ''
  page.value = 1
  broken.value.clear()
  selected.value.clear()
}
watch(mode, reset)
watch(status, () => { page.value = 1; editing.value = '' })
watch(filtered, rows => { page.value = Math.min(page.value, Math.max(1, Math.ceil(rows.length / size))) })
watch(page, () => { editing.value = '' })
onDeactivated(cancel)

async function loadMore() {
  const count = filtered.value.length
  const current = page.value
  const filter = status.value
  await props.emby.loadMore()
  if (current === page.value && filter === status.value && filtered.value.length > count) {
    page.value = Math.floor(count / size) + 1
  }
}

function edit(item: VideoShelfItem) {
  if (editing.value === key(item)) { editing.value = ''; return }
  draftStatus.value = item.status
  editing.value = key(item)
}

function save(item: VideoShelfItem) {
  if (props.shelf.edit(item, { status: draftStatus.value })) editing.value = ''
}
</script>

<template>
  <section class="card video-shelf" aria-label="我的追剧">
    <header>
      <div class="shelf-title">
        <h2 class="h-sec">我的追剧</h2>
        <span class="note" v-if="mode !== 'checking'">{{ items.length + emby.total.value }} 部 · {{ mode === 'owner' ? '管理员云端' : '仅本机' }}</span>
      </div>
      <button v-if="busy" class="btn btn-soft btn-sm check" @click="cancel">停止检查</button>
      <button v-else-if="publicItems.length || emby.client.value" type="button" class="btn btn-soft btn-sm check"
        :disabled="refreshing || (!publicItems.length && emby.loading.value)" @click="checkPage">
        <RefreshCw :size="15" :class="{ 'animate-spin': refreshing }" />{{ refreshing ? '正在检查…' : '检查本页更新' }}
      </button>
    </header>
    <p v-if="mode === 'checking' || (!combined.length && emby.loading.value)" class="note" role="status">正在读取追剧列表…</p>
    <p v-else-if="!combined.length" class="note">在影片详情中点「收藏」{{ emby.client.value ? '，或在 Emby 剧集详情中点「追剧」' : '' }}，就能在这里找到它。</p>
    <template v-else>
      <div class="states" role="group" aria-label="按观看状态筛选">
        <button :aria-pressed="!status" @click="status = ''">全部</button>
        <button v-for="(label, name) in statuses" :key="name" :aria-pressed="status === name" @click="status = name">{{ label }}</button>
      </div>
      <p v-if="report" class="note" role="status">{{ report }}</p>
      <div v-if="!cards.length" class="note">没有匹配的影片。<button class="btn btn-ghost btn-sm" @click="reset">清除筛选</button></div>
      <div v-else class="cards">
        <article v-for="{ item, id, groupKey, group, options, summary, active, resume, pct, available } in cards" :key="groupKey">
          <div class="row">
            <div class="content">
              <button class="open" :class="{ grouped: options }" type="button" :disabled="!('emby' in item) && !shelf.canDisplay(item)"
                @click="'emby' in item ? emby.openSeries(item.emby) : emit('open', item)">
                <span class="poster">
                  <EmbyPoster v-if="'emby' in item && emby.client.value" :item="item.emby" :client="emby.client.value" thumbnail />
                  <LazyImage v-else-if="'pic' in item && item.pic && !broken.has(item.pic)" :src="item.pic" alt="" @error="broken.add(item.pic)" />
                  <Tv v-else :size="23" />
                </span>
                <span class="heading">
                  <b :class="options && resume ? 'truncate' : 'line-clamp-2'" :title="item.name">{{ group.name }}</b>
                  <span class="status" :data-status="group.status">{{ statuses[group.status] }}</span>
                </span>
                <span class="meta note">
                  <span class="truncate" :title="summary">{{ summary }}</span>
                  <strong v-if="'newEpisodes' in group && group.newEpisodes" class="truncate">新增 {{ group.newEpisodes }} 集</strong>
                </span>
                <span v-if="sitesReady && !available && !('emby' in item)" class="note">
                  {{ shelf.canDisplay(item) ? '原片源不可用 · 点击恢复片源' : '已设为特殊源，仅可浏览' }}
                </span>
                <span v-else-if="failures.has(id)" class="note text-err">检查失败，保留上次集数</span>
                <span v-if="resume" class="resume note" :title="'上次观看 · ' + resume">
                  <History :size="14" aria-hidden="true" /><span class="sr-only">上次观看 · </span><span class="truncate">{{ resume }}</span>
                </span>
                <span v-if="pct" class="track" :title="pct + '%'"><i :style="{ width: pct + '%' }" /></span>
              </button>
              <VideoSeasonTabs v-if="options" class="seasons" :options="options" :title="group.name" :active="active"
                @select="selectSeason(groupKey, $event)" />
            </div>
            <div v-if="!('emby' in item)" class="tools">
              <button type="button" class="btn btn-ghost btn-sm" :aria-label="'编辑追剧 ' + item.name"
                :aria-expanded="editing === id" :title="options ? '编辑本季' : '编辑追剧'" @click="edit(item)"><Pencil :size="16" /></button>
              <button type="button" class="btn btn-ghost btn-sm" :disabled="busy || !available" :aria-label="'检查更新 ' + item.name"
                :title="options ? '检查本季更新' : '检查这部影片'" @click="check([item])"><RefreshCw :size="15" /></button>
            </div>
          </div>
          <form v-if="!('emby' in item) && editing === id" class="editor" @submit.prevent="save(item)" @keydown.esc="editing = ''">
            <div v-if="available" class="states" role="group" aria-label="修改观看状态">
              <button v-for="(label, name) in statuses" :key="name" type="button"
                :aria-pressed="draftStatus === name" @click="draftStatus = name">{{ label }}</button>
            </div>
            <button type="button" class="btn btn-ghost btn-sm text-err" @click="remove(item)"><Trash2 :size="14" />{{ options ? '移出本季' : '移出追剧' }}</button>
            <button type="button" class="btn btn-ghost btn-sm" @click="editing = ''">取消</button>
            <button v-if="available" class="btn btn-soft btn-sm" type="submit"><Check :size="14" />保存</button>
          </form>
        </article>
      </div>
      <PageNav :page="page" :pages="Math.ceil(filtered.length / size)" @change="page = $event" />
      <button v-if="emby.more.value && page * size >= filtered.length" class="btn btn-ghost btn-sm"
        :disabled="emby.loading.value" @click="loadMore">{{ emby.loading.value ? '正在加载…' : '加载更多 Emby 追剧' }}</button>
    </template>
  </section>
</template>

<style scoped>
.video-shelf { display: grid; gap: 16px; padding: 20px 24px; min-width: 0; container-type: inline-size }
header, .shelf-title, .states, .row, .heading, .meta, .resume, .editor { display: flex; align-items: center; gap: 10px }
header, .editor { flex-wrap: wrap }
.note { color: var(--color-text-subtle); font-size: 13px }
.check { margin-left: auto }
.states { justify-self: start; gap: 2px; background: var(--surface-2); border-radius: var(--radius-input); padding: 3px }
.states button { border-radius: var(--radius-control); padding: 7px 12px; font-size: 14px; color: var(--dim) }
.states button[aria-pressed=true] { color: var(--primary-deep); background: var(--surface); box-shadow: var(--sh-1); font-weight: 600 }
.cards { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; align-items: start }
article { border: 1px solid var(--line); border-radius: var(--radius-panel); padding: 12px; min-width: 0 }
article:focus-within { border-color: var(--primary-line) }
/* 封面和文字共用打开按钮，选季独立操作。以封面高度为下限，异常提示可自然撑高。 */
.content {
  --poster-width: 84px;
  position: relative; flex: 1; min-width: 0; min-height: calc(var(--poster-width) * 1.5);
  padding-inline-start: calc(var(--poster-width) + 14px);
  display: grid; grid-template-columns: minmax(0, 1fr); align-content: center; gap: 8px;
}
.open {
  display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px;
  min-width: 0; text-align: left; line-height: 18px;
}
.open.grouped { gap: 6px }
.open .text-err { color: var(--err) }
.open:hover:not(:disabled) b { color: var(--primary-deep) }
.poster {
  position: absolute; inset-inline-start: 0; top: 50%; transform: translateY(-50%);
  display: grid; place-items: center; width: var(--poster-width); aspect-ratio: 2 / 3;
  overflow: hidden; border-radius: var(--radius-control); background: var(--surface-2); color: var(--faint);
}
.poster :deep(img) { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain }
.heading, .meta { gap: 8px }
.heading b { min-width: 0; overflow-wrap: anywhere; font-size: 16px; line-height: 22px; font-weight: 650 }
.status {
  flex: none; padding: 1px 7px; border-radius: var(--radius-tag);
  font-size: 12px; font-weight: 600; color: var(--dim); background: var(--surface-2);
}
.status[data-status=watching] { color: var(--primary-deep); background: var(--primary-soft) }
.status[data-status=finished] { color: var(--ok); background: var(--ok-soft) }
.meta strong { flex: none; max-width: 60%; color: var(--primary-deep); font-weight: 600 }
.resume { gap: 5px; color: var(--dim); font-variant-numeric: tabular-nums }
.resume svg { flex: none }
.track { height: 4px; border-radius: var(--r-full); background: var(--line); overflow: hidden }
.track i { display: block; height: 100%; border-radius: inherit; background: var(--primary) }
.content .seasons { scrollbar-width: none }
.seasons :deep(button) { padding: 4px 10px; line-height: 18px }
.seasons :deep(button:focus-visible) { outline-offset: -2px }
.tools { display: grid; gap: 6px }
.tools button { width: 36px; min-height: 36px; padding: 0; color: var(--dim) }
.tools button[aria-expanded=true] { color: var(--primary-deep); background: var(--primary-soft) }
.editor { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--line); gap: 6px }
.editor .states { flex: 0 0 100%; gap: 6px; padding-inline: 0 }
.editor button { flex: 1 1 0; min-width: 0; padding-inline: 2px; white-space: nowrap }
@container (max-width: 780px) {
  .cards { grid-template-columns: minmax(0, 1fr) }
}
@container (max-width: 490px) {
  .states { width: 100% }
  .states button { flex: 1; padding: 8px 2px; white-space: nowrap; font-size: 13px }
  .content { --poster-width: 76px; padding-inline-start: calc(var(--poster-width) + 10px); gap: 6px }
  .row, .heading, .meta, .open { gap: 6px }
  .open.grouped { gap: 4px }
  .heading b { font-size: 15px; line-height: 21px }
  .status { padding-inline: 5px }
  .note { font-size: 12px }
  .seasons :deep(button) { padding-inline: 8px; min-height: 32px; font-size: 12px }
  article { padding: 9px }
  .editor > .btn { gap: 4px }
}
@container (max-width: 380px) {
  .heading .status {
    position: absolute; inset-inline-start: 4px; bottom: calc(50% - var(--poster-width) * .75 + 4px);
    box-shadow: 0 1px 4px rgb(0 0 0 / 10%);
  }
  .shelf-title { flex-direction: column; align-items: flex-start; gap: 0 }
  .check { padding-inline: 8px }
}
@container (max-width: 280px) {
  .editor > .btn :deep(svg) { display: none }
}
@media (max-width: 639px) {
  .video-shelf { padding: 14px; gap: 12px }
}
</style>
