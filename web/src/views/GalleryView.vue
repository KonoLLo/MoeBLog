<script setup lang="ts">
import { originalOnPreviewError } from '@/lib/imageThumbnail'
import { imageVariantSrcset } from '@/lib/siteConfig'

import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { ChevronLeft, ChevronRight, Folder, Loader2, X } from 'lucide-vue-next'
import { api } from '@/lib/api'
import { RequestScope } from '@/lib/abort'
import { fmtDate, fmtSize } from '@/lib/format'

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
const preview = computed(() => (idx.value >= 0 ? (images.value[idx.value] ?? null) : null))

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
    const d = await api<{ more: boolean; images: AlbumImage[]; folders: FolderRow[] }>(
      '/api/extra/albums' + (name ? '?name=' + encodeURIComponent(name) : '') + (append ? (name ? '&' : '?') + 'before=' + images.value.at(-1)?.id : ''),
      { signal },
    )
    if (signal.aborted) return
    hasMore.value = d.more
    images.value = append ? images.value.concat(d.images) : d.images
    if (append) shown.value += PAGE
    folders.value = d.folders || []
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
  if (moreIO || !moreBox.value) return
  moreIO = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting) && shown.value < images.value.length) shown.value += PAGE
    },
    { rootMargin: '700px' },
  )
  moreIO.observe(moreBox.value)
}

function step(d: number) {
  const n = images.value.length
  if (!n) return
  idx.value = (idx.value + d + n) % n
}

function onKey(e: KeyboardEvent) {
  if (idx.value < 0) return
  if (e.key === 'Escape') idx.value = -1
  else if (e.key === 'ArrowLeft') step(-1)
  else if (e.key === 'ArrowRight') step(1)
}

onMounted(() => {
  load('')
  window.addEventListener('keydown', onKey)
})
onBeforeUnmount(() => {
  loadScope.abort()
  window.removeEventListener('keydown', onKey)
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
          :src="imageVariantSrcset(img.url) ? img.url : (img.thumb_url || img.url)"
          :srcset="imageVariantSrcset(img.url)"
          sizes="(max-width: 500px) 90vw, 300px"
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

    <!-- 大图预览：顶栏、中间图、底栏三段分开，图片永远不会被按钮和信息压住 -->
    <Transition name="pop">
      <div v-if="preview" class="fixed inset-0 z-[80] flex flex-col bg-black/88 backdrop-blur-sm">
        <div class="flex shrink-0 items-center gap-3 px-4 py-3 text-white sm:px-6">
          <b class="min-w-0 flex-1 truncate text-[14.5px]">{{ preview.name }}</b>
          <span class="num shrink-0 text-[12.5px] text-white/60">{{ idx + 1 }} / {{ images.length }}</span>
          <button class="lb-btn" @click="idx = -1"><X class="size-4" />关闭</button>
        </div>

        <div
          class="relative flex min-h-0 flex-1 items-center justify-center px-3 sm:px-16"
          @click.self="idx = -1"
        >
          <button
            class="lb-arrow left-4 hidden sm:grid"
            aria-label="上一张"
            @click="step(-1)"
          >
            <ChevronLeft class="size-5" />
          </button>
          <img
            :src="preview.url"
            :alt="preview.name"
            referrerpolicy="no-referrer"
            class="max-h-full max-w-full rounded-[var(--radius-image)] object-contain"
          />
          <button
            class="lb-arrow right-4 hidden sm:grid"
            aria-label="下一张"
            @click="step(1)"
          >
            <ChevronRight class="size-5" />
          </button>
        </div>

        <div class="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-[12.5px] text-white/70 sm:px-6">
          <span v-if="preview.name">{{ preview.name }}</span>
          <span v-if="preview.size">{{ fmtSize(preview.size) }}</span>
          <span v-if="preview.created_at">{{ fmtDate(preview.created_at) }}</span>
          <span class="ml-auto flex items-center gap-2 sm:hidden">
            <button class="lb-btn" aria-label="上一张" @click="step(-1)"><ChevronLeft class="size-4" /></button>
            <button class="lb-btn" aria-label="下一张" @click="step(1)"><ChevronRight class="size-4" /></button>
          </span>
        </div>
      </div>
    </Transition>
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

.lb-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding-inline: 12px;
  border-radius: var(--radius-control);
  border: 1px solid rgba(255, 255, 255, 0.22);
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  transition: background var(--dur-fast) var(--ease-out);
}
.lb-btn:hover {
  background: rgba(255, 255, 255, 0.22);
}

.lb-arrow {
  position: absolute;
  top: 50%;
  translate: 0 -50%;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: var(--r-full);
  border: 1px solid rgba(255, 255, 255, 0.22);
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
  transition: background var(--dur-fast) var(--ease-out);
}
.lb-arrow:hover {
  background: rgba(255, 255, 255, 0.24);
}
</style>
