<script setup lang="ts">
import { computed, onDeactivated, ref, useId, watch } from 'vue'
import { Check, Pencil, RefreshCw, Trash2, Tv } from 'lucide-vue-next'
import LazyImage from '@/components/LazyImage.vue'
import PageNav from '@/components/PageNav.vue'
import SelectMenu from '@/components/SelectMenu.vue'
import { fmtDuration } from '@/lib/format'
import { videoShelfStatuses as statuses, type VideoShelfItem, type VideoShelfStatus } from '@shared/media/videoShelf'
import { videoShelfPageSize as size } from './videoShelfCheck'
import type { VideoShelf } from './useVideoShelf'

const props = defineProps<{ shelf: VideoShelf }>()
const emit = defineEmits<{ open: [item: VideoShelfItem] }>()
const { items, key, busy, report, failures, mode, canSave, check, cancel, progress, remove } = props.shelf
const page = ref(1)
const status = ref<VideoShelfStatus | ''>('')
const group = ref<string | number>(0)
const query = ref('')
const newOnly = ref(false)
const broken = ref(new Set<string>())
const editing = ref('')
const draft = ref<{ status: VideoShelfStatus; group: string }>({ status: 'want', group: '' })
const listId = useId()
const labels = computed(() => [...new Set(items.value.map(item => item.group).filter(Boolean))])
const groups = computed(() => [{ value: 0, label: '全部分组' }, { value: 1, label: '未分组' },
  ...labels.value.map(label => ({ value: label, label }))])
const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  return items.value.filter(item => (!status.value || status.value === item.status) &&
    (!newOnly.value || item.newEpisodes > 0) &&
    (group.value === 0 || item.group === (group.value === 1 ? '' : group.value)) &&
    (!q || [item.name, item.siteName, item.year].some(field => field.toLowerCase().includes(q))))
})
const visible = computed(() => filtered.value.slice((page.value - 1) * size, page.value * size))
const cards = computed(() => visible.value.map(item => {
  const last = progress(item)
  const pct = last?.duration_sec ? Math.min(100, Math.round(100 * last.position_sec / last.duration_sec)) : 0
  const resume = last && [last.episode, fmtDuration(last.position_sec), last.duration_sec ? pct + '%' : ''].filter(Boolean).join(' · ')
  return { item, resume, pct, id: key(item), available: canSave(item) }
}))

function reset() {
  group.value = 0
  status.value = query.value = editing.value = ''
  newOnly.value = false
  page.value = 1
  broken.value.clear()
}
watch(mode, reset)
watch(labels, names => { if (typeof group.value === 'string' && !names.includes(group.value)) group.value = 0 })
watch([status, group, newOnly, query], () => { page.value = 1; editing.value = '' })
watch(filtered, rows => { page.value = Math.min(page.value, Math.max(1, Math.ceil(rows.length / size))) })
watch(page, () => { editing.value = '' })
onDeactivated(cancel)

function edit(item: VideoShelfItem) {
  if (editing.value === key(item)) { editing.value = ''; return }
  draft.value = { status: item.status, group: item.group }
  editing.value = key(item)
}

function save(item: VideoShelfItem) {
  if (props.shelf.edit(item, draft.value)) editing.value = ''
}
</script>

<template>
  <section class="card video-shelf" aria-label="我的追剧">
    <header>
      <h2 class="h-sec">我的追剧</h2>
      <span class="note" v-if="mode !== 'checking'">{{ items.length }} 部 · {{ mode === 'owner' ? '管理员云端' : '仅本机' }}</span>
      <button v-if="busy" class="btn btn-soft btn-sm check" @click="cancel">停止检查</button>
      <button v-else-if="visible.length" type="button" class="btn btn-soft btn-sm check" @click="check(visible)">
        <RefreshCw :size="15" />检查本页更新
      </button>
    </header>
    <p v-if="mode === 'checking'" class="note" role="status">正在读取追剧列表…</p>
    <p v-else-if="!items.length" class="note">在普通视频源的影片详情中点「收藏」，即可在这里分组、记录观看状态和检查新集。</p>
    <template v-else>
      <div class="filters">
        <div class="states" role="group" aria-label="按观看状态筛选">
          <button :aria-pressed="!status" @click="status = ''">全部</button>
          <button v-for="(label, name) in statuses" :key="name" :aria-pressed="status === name" @click="status = name">{{ label }}</button>
        </div>
        <SelectMenu v-model="group" class="group-filter" :options="groups" sr-label="追剧分组" />
        <label class="flex items-center gap-1.5 text-sm"><input v-model="newOnly" type="checkbox">有新集</label>
        <input v-model="query" class="inp search" type="search" aria-label="搜索追剧" placeholder="片名、年份或来源" />
      </div>
      <p v-if="report" class="note" role="status">{{ report }}</p>
      <div v-if="!cards.length" class="note">没有匹配的影片。<button class="btn btn-ghost btn-sm" @click="reset">清除筛选</button></div>
      <div v-else class="cards">
        <article v-for="{ item, id, resume, pct, available } in cards" :key="id">
          <div class="row">
            <button class="open" type="button" :disabled="!available" @click="emit('open', item)">
              <span class="poster">
                <LazyImage v-if="item.pic && !broken.has(item.pic)" :src="item.pic" alt="" @error="broken.add(item.pic)" />
                <Tv v-else :size="23" />
              </span>
              <span class="info">
                <b class="truncate" :title="item.name">{{ item.name }}</b>
                <span class="truncate note">{{ [item.year, item.siteName, item.episodeCount + ' 集'].filter(Boolean).join(' · ') }}</span>
                <span class="meta">
                  <span>{{ statuses[item.status] }}</span>
                  <span v-if="item.group" class="truncate" :title="item.group">{{ item.group }}</span>
                  <strong v-if="item.newEpisodes">新增 {{ item.newEpisodes }} 集</strong>
                </span>
                <span v-if="!available" class="note">来源不可用或已设为特殊源</span>
                <span v-else-if="failures.has(id)" class="note text-err">检查失败，保留上次集数</span>
                <span v-if="resume" class="truncate note">上次观看 · {{ resume }}</span>
                <span v-if="pct" class="track"><i :style="{ width: pct + '%' }" /></span>
              </span>
            </button>
            <div class="tools">
              <button type="button" class="btn btn-ghost btn-sm" :aria-label="'编辑追剧 ' + item.name"
                :aria-expanded="editing === id" title="状态和分组" @click="edit(item)"><Pencil :size="16" /></button>
              <button type="button" class="btn btn-ghost btn-sm" :disabled="busy" :aria-label="'检查更新 ' + item.name"
                title="检查这部影片" @click="check([item])"><RefreshCw :size="15" /></button>
            </div>
          </div>
          <form v-if="editing === id" class="editor" @submit.prevent="save(item)" @keydown.esc="editing = ''">
            <template v-if="available">
              <select v-model="draft.status" class="inp" aria-label="观看状态">
                <option v-for="(label, name) in statuses" :key="name" :value="name">{{ label }}</option>
              </select>
              <input v-model="draft.group" :list="listId" class="inp" maxlength="32" placeholder="输入或选择分组，留空取消" aria-label="追剧分组" />
            </template>
            <button type="button" class="btn btn-ghost btn-sm text-err" @click="remove(item)"><Trash2 :size="14" />移出追剧</button>
            <button type="button" class="btn btn-ghost btn-sm" @click="editing = ''">取消</button>
            <button v-if="available" class="btn btn-soft btn-sm" type="submit"><Check :size="14" />保存</button>
          </form>
        </article>
      </div>
      <datalist :id="listId"><option v-for="label in labels" :key="label" :value="label" /></datalist>
      <PageNav :page="page" :pages="Math.ceil(filtered.length / size)" @change="page = $event" />
    </template>
  </section>
</template>

<style scoped>
.video-shelf { display: grid; gap: 16px; padding: 20px 24px; min-width: 0; container-type: inline-size }
header, .filters, .states, .row, .open, .meta, .editor { display: flex; align-items: center; gap: 10px }
header, .filters, .editor { flex-wrap: wrap }
.note { color: var(--color-text-subtle); font-size: 13px }
.check, .search { margin-left: auto }
.group-filter { max-width: min(210px, 100%) }
.search { width: min(230px, 100%); min-width: 0 }
.states { gap: 2px; background: var(--surface-2); border-radius: var(--radius-input); padding: 3px }
.states button { border-radius: var(--radius-control); padding: 7px 12px; font-size: 14px; color: var(--dim) }
.states button[aria-pressed=true] { color: var(--primary-deep); background: var(--surface); box-shadow: var(--sh-1); font-weight: 600 }
.cards { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; align-items: start }
article { border: 1px solid var(--line); border-radius: var(--radius-panel); padding: 12px; min-width: 0 }
.open { min-width: 0; flex: 1; text-align: left; gap: 14px }
.open:hover:not(:disabled) b { color: var(--primary-deep) }
.poster { display: grid; place-items: center; flex: none; width: 76px; aspect-ratio: 2 / 3; overflow: hidden; border-radius: var(--radius-control); background: var(--primary-soft); color: var(--primary) }
.poster :deep(img) { width: 100%; height: 100%; object-fit: cover }
.info { display: grid; gap: 5px; flex: 1; min-width: 0; grid-template-columns: minmax(0, 1fr) }
.info b { font-size: 15px }
.meta { gap: 8px; color: var(--dim); font-size: 13px; flex-wrap: wrap }
.meta strong { color: var(--primary-deep) }
.track { height: 3px; border-radius: 2px; background: var(--line); overflow: hidden }
.track i { display: block; height: 100%; background: var(--primary) }
.tools { display: grid; gap: 6px }
.tools button { width: 36px; min-height: 36px; padding: 0; color: var(--dim) }
.editor { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--line); gap: 6px }
.editor .inp { font-size: 14px; width: auto; min-width: 0 }
.editor input.inp { flex: 1 1 170px }
.editor button:first-of-type { margin-right: auto }
@container (max-width: 780px) {
  .cards { grid-template-columns: minmax(0, 1fr) }
  .search { flex: 1 1 160px }
}
@container (max-width: 490px) {
  .states, .search { width: 100%; flex-basis: 100% }
  .states button { flex: 1; padding: 8px 2px; white-space: nowrap; font-size: 13px }
  .poster { width: 60px }
  .row, .open { gap: 8px }
  .info { gap: 4px }
  .note, .meta { font-size: 12px }
  article { padding: 9px }
  .editor input.inp { flex-basis: 100% }
}
@media (max-width: 639px) {
  .video-shelf { padding: 14px; gap: 12px }
}
</style>
