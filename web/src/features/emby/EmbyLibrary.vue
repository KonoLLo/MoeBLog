<script setup lang="ts">
import { computed, nextTick, onActivated, onDeactivated, ref, shallowRef, watch } from 'vue'
import { ArrowLeft, X } from 'lucide-vue-next'
import MediaCard from '@/components/MediaCard.vue'
import MediaGrid from '@/components/MediaGrid.vue'
import PageNav from '@/components/PageNav.vue'
import SearchBar from '@/components/SearchBar.vue'
import SelectMenu from '@/components/SelectMenu.vue'
import { browse, kind, libraries, type EmbyItem } from './catalog'
import type { EmbyClient } from './client'
import EmbyDetail from './EmbyDetail.vue'
import EmbyPoster from './EmbyPoster.vue'
import type { EmbyFollows } from './follows'
import { useEmbyResource } from './useEmbyResource'

const props = defineProps<{ client: EmbyClient; follows: EmbyFollows }>()
const emit = defineEmits<{ play: [item: EmbyItem] }>()

const views = useEmbyResource<EmbyItem[]>()
const results = useEmbyResource<Awaited<ReturnType<typeof browse>>>()
const library = ref('')
const input = ref('')
const term = ref('')
const page = ref(1)
const selected = shallowRef<EmbyItem>()
const seriesDetail = computed(() => selected.value?.Type === 'Series')
const emptyMessage = computed(() => {
  if (results.data?.items.length) return ''
  return term.value || library.value ? '没有匹配的影片' : '暂无影片'
})
const libraryOptions = computed(() => [
  { label: '全部媒体库', value: '' },
  ...(views.data || []).map(item => ({ label: item.Name, value: item.Id })),
])

function loadViews() {
  void views.load(signal => libraries(props.client, signal))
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

let scrollTop = 0
defineExpose({ seriesDetail, back })
function open(item: EmbyItem) {
  scrollTop = window.scrollY
  selected.value = item
  window.scrollTo({ top: 0, behavior: 'instant' })
}
function back() {
  selected.value = undefined
  void nextTick(() => window.scrollTo({ top: scrollTop, behavior: 'instant' }))
}

let inactive = false
watch(() => props.client, () => {
  selected.value = undefined
  views.reset()
  results.reset()
  library.value = input.value = term.value = ''
  page.value = 1
  if (!inactive) {
    loadViews()
    loadPage()
  }
}, { immediate: true })
onDeactivated(() => { inactive = true })
onActivated(() => {
  if (!inactive) return
  inactive = false
  if (!views.data) loadViews()
  if (!results.data) loadPage(page.value)
})
</script>

<template>
  <div class="emby-library">
    <div v-show="!selected" class="space-y-7">
      <SearchBar v-model="input" placeholder="搜索电影、剧集或视频" @submit="search(input)">
        <div class="col-span-full flex min-w-0 gap-2">
          <slot name="server" />
          <div class="min-w-0 flex-1 sm:w-56 sm:flex-auto">
            <SelectMenu :model-value="library" :options="libraryOptions" sr-label="媒体库" block @update:model-value="pickLibrary" />
          </div>
        </div>
      </SearchBar>
      <p v-if="views.failed" role="alert" class="text-sm text-dim">
        媒体库选项加载失败。<button class="btn btn-ghost btn-sm" @click="loadViews">重试</button>
      </p>

      <section ref="grid" class="scroll-mt-24">
        <div class="mb-4 flex items-center justify-between gap-2">
          <h2 class="h-sec min-w-0"><span class="truncate">{{ term ? `“${term}” 的搜索结果` : '浏览影片' }}</span></h2>
          <button v-if="term" class="btn btn-ghost btn-sm shrink-0" @click="search('')"><X class="size-4" />清除搜索</button>
        </div>
        <div v-if="results.failed" class="empty" role="alert">
          影片加载失败。<button class="btn btn-soft" @click="loadPage(page)">重试</button>
        </div>
        <MediaGrid v-else :loading="results.pending" :empty="emptyMessage">
          <MediaCard v-for="item in results.data?.items" :key="item.Id" :title="item.Name"
            :sub="[kind(item), item.ProductionYear].filter(Boolean).join(' · ')" :score="item.CommunityRating"
            :action="item.Type === 'Series' ? '选集' : '查看详情'" @click="open(item)">
            <template #cover><EmbyPoster :client="client" :item="item" /></template>
          </MediaCard>
        </MediaGrid>
        <PageNav v-if="results.data" :page="page" :pages="results.data.pages" :has-next="results.data.hasNext" jumpable
          @change="loadPage($event); ($refs.grid as HTMLElement).scrollIntoView()" />
      </section>
    </div>

    <div v-if="selected" class="space-y-5">
      <button v-if="!seriesDetail" class="btn btn-ghost" @click="back"><ArrowLeft class="size-4" />返回{{ term ? '搜索结果' : '影库' }}</button>
      <EmbyDetail :client="client" :follows="follows" :item-id="selected.Id" @play="emit('play', $event)" />
    </div>
  </div>
</template>

<style scoped>
.emby-library { min-width: 0; overflow-wrap: anywhere; }
.emby-library :deep(.mcard > div) { width: 100%; }
</style>
