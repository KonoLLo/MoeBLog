<script setup lang="ts">
import { originalOnPreviewError } from '@/features/gallery/imageThumbnail'

import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { Folder, Loader2 } from 'lucide-vue-next'
import { api } from '@/lib/api'
import { RequestScope } from '@/lib/abort'
import ImageLightbox from '@/components/ImageLightbox.vue'

interface AlbumImage {
  id: number
  name: string
  url: string
  thumb_url?:string|null
  mime: string
  size: number
  created_at: number
}
interface FolderRow {
  name: string
  n: number
}

const images = ref<AlbumImage[]>([])
const folders = ref<FolderRow[]>([])
const cur = ref('')
const loading = ref(true)
const err = ref('')
/** 预览用下标而不是对象：换文件夹后图片数组整个换掉，下标能保证永远指向当前列表里的图 */
const idx = ref(-1)

/** 一次挂上百张原图会把主线程压住：先渲染首屏这一批，快到底了再补 */
const PAGE = 36
const shown = ref(PAGE)
const visible = computed(() => images.value.slice(0, shown.value))
const moreBox = ref<HTMLElement>()
let moreIO: IntersectionObserver | undefined

const loadScope = new RequestScope()

const hasMore = ref(false)
async function load(name = cur.value, append = false) {
  const signal = loadScope.next()
  cur.value = name
  idx.value = -1
  if (!append) shown.value = PAGE
  if (!append) hasMore.value = false
  loading.value = true
  err.value = ''
  try {
    const params = new URLSearchParams()
    if (name) params.set('name', name)
    if (append) {
      params.set('before', String(images.value.at(-1)!.id))
      params.set('folders', '0')
    }
    const query = params.toString()
    const d = await api<{ more: boolean; images: AlbumImage[]; folders?: FolderRow[] }>(
      '/api/extra/albums' + (query ? '?' + query : ''),
      { signal },
    )
    if (signal.aborted) return
    hasMore.value = d.more
    images.value = append ? images.value.concat(d.images) : d.images
    if (append) shown.value += PAGE
    if (d.folders) folders.value = d.folders
    await nextTick()
    if (signal.aborted) return
    watchMore()
  } catch (e) {
    if (signal.aborted) return
    err.value = e instanceof Error ? e.message : '读取失败'
    if (!append) images.value = []
  } finally {
    if (!signal.aborted) loading.value = false
  }
}

/** 哨兵节点常驻不替换，观察器建一次就够；翻页只改 shown */
function watchMore() {
  if (typeof IntersectionObserver === 'undefined') {
    shown.value = images.value.length
    return
  }
  if (moreIO || !moreBox.value) return
  moreIO = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting) && shown.value < images.value.length) shown.value += PAGE
    },
    { rootMargin: '700px' },
  )
  moreIO.observe(moreBox.value)
}

onMounted(() => {
  load('')
})
onBeforeUnmount(() => {
  loadScope.abort()
  moreIO?.disconnect()
})
</script>

<template>
  <div class="space-y-5">
    <section class="card p-6">
      <h1 class="text-[length:var(--type-large-title)] font-bold leading-tight tracking-tight">相册</h1>
      <p class="mt-1 text-[13.5px] text-dim">图片存在图床后端，这里按文件夹展示。</p>

      <div class="mt-4 flex flex-wrap gap-1.5">
        <button class="chip" :class="{ on: cur === '' }" @click="load('')">全部</button>
        <button
          v-for="f in folders"
          :key="f.name"
          class="chip"
          :class="{ on: cur === f.name }"
          @click="load(f.name)"
        >
          <Folder class="size-3" />{{ f.name }} · {{ f.n }}
        </button>
      </div>
    </section>

    <div v-if="loading && !hasMore" class="flex items-center justify-center gap-2 py-16 text-faint">
      <Loader2 class="size-5 animate-spin" />读取中…
    </div>
    <div v-else-if="err && !hasMore" class="card empty">{{ err }}</div>
    <div v-else-if="!images.length" class="card empty">
      这个文件夹还没有图片
      <span class="text-[12.5px]">在后台「图床」页把图片归进相册后，这里就会有内容。</span>
    </div>

    <!-- 瀑布流：列数随宽度变，图片保持原始比例 -->
    <div v-else class="masonry">
      <button
        v-for="(img, i) in visible"
        :key="img.id"
        class="group relative block overflow-hidden rounded-[var(--radius-image)] bg-surface-2 transition-transform duration-300 hover:-translate-y-1"
        @click="idx = i"
      >
        <img
          :src="img.thumb_url || img.url"
          @error="originalOnPreviewError($event,img.url)"
          :alt="img.name"
          loading="lazy"
          decoding="async"
          referrerpolicy="no-referrer"
          class="w-full transition-transform duration-500 ease-out group-hover:scale-105"
        />
      </button>
    </div>

    <p v-if="err && hasMore" class="text-center">{{err}}</p>
    <button v-if="hasMore && shown>=images.length && !loading" class="btn btn-soft block mx-auto" @click="load(cur,true)">加载更多图片</button>
    <div ref="moreBox" class="g-sentinel" aria-hidden="true"></div>

    <ImageLightbox v-model="idx" :images="images" />
  </div>
</template>

<style scoped>
.masonry {
  column-width: 230px;
  column-gap: 16px;
}
.masonry > * {
  margin-bottom: 16px;
  break-inside: avoid;
}

/* 分批渲染的观察点：常驻不替换，滚到它附近就追加下一批 */
.g-sentinel {
  height: 1px;
}

</style>
