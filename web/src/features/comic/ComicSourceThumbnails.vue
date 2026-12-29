<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { sniffImageMime } from '@shared/image/sniffImageMime'
import ReaderImage from '@/features/reader/ReaderImage.vue'
import { RequestScope, throwIfAborted } from '@/lib/abort'
import { ComicPageCache } from './comicPageCache'
import {
  decodePreview, LOW_PREVIEW_PIXELS, MAX_PREVIEW_ITEMS, MAX_PREVIEW_PIXELS,
  PREVIEW_LOW_PAGE_SIZE, PREVIEW_PAGE_SIZE, previewEntries, renderPreview, type PreviewEntry,
} from './comicPreview'
import { callSource, loadImage } from './comicWorker'
import { acquireImageSlot } from '@/lib/imageQueue'
import { fetchPublicBookImage, MAX_PUBLIC_IMAGE_BYTES } from '@/features/reader/publicBookImage'

const props = defineProps<{ sourceKey: string; comicId: string; worker: boolean }>()

type Cursor = string | number
interface SourcePage { thumbnails: string[]; next?: Cursor | null; truncated?: boolean }
interface ThumbnailBatch { entries: PreviewEntry[]; skipped: number; truncated: boolean }
interface Tile { url?: string; error?: boolean }

const device = navigator as Navigator & { connection?: { saveData?: boolean }; deviceMemory?: number }
const lowMemory = !!device.connection?.saveData || (device.deviceMemory ?? 4) <= 2
const pageSize = lowMemory ? PREVIEW_LOW_PAGE_SIZE : PREVIEW_PAGE_SIZE
const opened = ref(false)
const loading = ref(false)
const failed = ref(false)
const repeatedCursor = ref(false)
const batches = shallowRef<ThumbnailBatch[]>([])
const pageIndex = ref(0)
const displayed = computed(() => batches.value[pageIndex.value])
const nextCursor = ref<Cursor | null>(null)
const seenCursors = new Set<Cursor>()
const hasLoadedNext = computed(() => pageIndex.value + 1 < batches.value.length)
const hasNext = computed(() => hasLoadedNext.value || nextCursor.value !== null)
const showFailure = computed(() => failed.value && !hasLoadedNext.value)
const listScope = new RequestScope()
const imageScope = new RequestScope()
const tiles = ref<Record<number, Tile>>({})
const cache = new ComicPageCache(true)

function clearImages() {
  imageScope.abort()
  for (const tile of Object.values(tiles.value)) {
    if (tile.url) URL.revokeObjectURL(tile.url)
  }
  tiles.value = {}
}

function close() {
  opened.value = false
  listScope.abort()
  clearImages()
  cache.clear()
  batches.value = []
  pageIndex.value = 0
  nextCursor.value = null
  seenCursors.clear()
  loading.value = failed.value = repeatedCursor.value = false
}

function toggle() {
  if (opened.value) {
    close()
    return
  }
  opened.value = true
  void requestNext()
}

function nextBatch() {
  if (loading.value) return
  if (hasLoadedNext.value) pageIndex.value++
  else if (hasNext.value || failed.value) void requestNext()
}

async function requestNext() {
  if (!opened.value || loading.value) return
  const signal = listScope.next()
  const cursor = nextCursor.value
  loading.value = true
  failed.value = false
  try {
    const result = await callSource<SourcePage>(props.sourceKey, '__loadThumbnails', [props.comicId, cursor], undefined, signal)
    if (signal.aborted) return
    if (!Array.isArray(result?.thumbnails)) throw new Error('书源缩略图列表无效')

    // Opaque source keys only go to the existing, explicitly configured Worker pipeline.
    const parsed = previewEntries(result.thumbnails, props.worker ? address => address : undefined)
    parsed.truncated ||= result.truncated === true
    const additions: ThumbnailBatch[] = []
    for (let i = 0; i < parsed.entries.length; i += pageSize) {
      additions.push({ ...parsed, entries: parsed.entries.slice(i, i + pageSize) })
    }
    if (!additions.length) additions.push(parsed)

    if (cursor !== null) seenCursors.add(cursor)
    const next = result.next
    const validNext = typeof next === 'string' || (typeof next === 'number' && Number.isFinite(next)) ? next : null
    repeatedCursor.value = validNext !== null && seenCursors.has(validNext)
    nextCursor.value = repeatedCursor.value ? null : validNext
    const index = batches.value.length
    batches.value = [...batches.value, ...additions]
    pageIndex.value = index
  } catch {
    if (!signal.aborted) failed.value = true
  } finally {
    if (!signal.aborted) loading.value = false
  }
}

function usesComicImage(entry: PreviewEntry) {
  return props.worker && !entry.x && !entry.y
}

async function fetchSheet(url: string, signal: AbortSignal, retry: boolean) {
  if (!props.worker) return fetchPublicBookImage(url, signal)
  const bytes = await loadImage(props.sourceKey, url, props.comicId, null, true, signal, retry)
  throwIfAborted(signal)
  if (!bytes.byteLength || bytes.byteLength > MAX_PUBLIC_IMAGE_BYTES) throw new Error('缩略图大小超限')
  return new Blob([bytes], { type: sniffImageMime(bytes) ?? '' })
}

async function loadSheet(entries: PreviewEntry[], signal: AbortSignal, retry = false) {
  const url = entries[0].url
  let release: (() => void) | undefined
  let bitmap: ImageBitmap | undefined
  try {
    release = await acquireImageSlot(1, signal)
    throwIfAborted(signal)
    const blob = (!retry && !props.worker ? cache.get(url) : undefined) ?? await fetchSheet(url, signal, retry)
    bitmap = await decodePreview(blob, signal, lowMemory ? LOW_PREVIEW_PIXELS : MAX_PREVIEW_PIXELS)
    throwIfAborted(signal)
    if (!props.worker) cache.put(url, blob)
    for (const entry of entries) {
      try {
        const output = await renderPreview(bitmap, entry, signal)
        if (signal.aborted) return
        tiles.value[entry.index] = { url: URL.createObjectURL(output) }
      } catch {
        if (signal.aborted) return
        tiles.value[entry.index] = { error: true }
      }
    }
  } catch {
    if (signal.aborted) return
    cache.take(url)
    for (const entry of entries) tiles.value[entry.index] = { error: true }
  } finally {
    bitmap?.close()
    release?.()
  }
}

async function loadImages() {
  clearImages()
  if (!opened.value || !displayed.value) return
  const signal = imageScope.next()
  const groups = new Map<string, PreviewEntry[]>()
  for (const entry of displayed.value.entries) {
    if (usesComicImage(entry)) continue
    const group = groups.get(entry.url) ?? []
    group.push(entry)
    groups.set(entry.url, group)
  }
  const pending = groups.values()
  async function lane() {
    for (const group of pending) {
      if (signal.aborted) return
      await loadSheet(group, signal)
    }
  }
  await Promise.all(Array.from({ length: lowMemory ? 1 : 2 }, lane))
}

function retrySheet(url: string) {
  const signal = imageScope.signal
  if (!signal || !displayed.value) return
  const failedEntries = displayed.value.entries.filter(entry => entry.url === url && tiles.value[entry.index]?.error)
  if (!failedEntries.length) return
  for (const entry of failedEntries) delete tiles.value[entry.index]
  void loadSheet(failedEntries, signal, true)
}

watch(displayed, loadImages)
watch(() => [props.sourceKey, props.comicId, props.worker], close)
onBeforeUnmount(close)
</script>

<template>
  <section class="card source-thumbnails" aria-label="书源缩略图">
    <div class="thumbnail-controls">
      <h2 class="h-sec">书源缩略图</h2>
      <button type="button" class="btn btn-soft btn-sm" :aria-expanded="opened" @click="toggle">
        {{ opened ? '收起缩略图' : '展开缩略图' }}
      </button>
    </div>
    <template v-if="opened">
      <p v-if="displayed?.skipped || displayed?.truncated" class="text-xs text-faint" role="status">
        {{ displayed.skipped ? `已跳过 ${displayed.skipped} 项不支持的缩略图。` : '' }}
        {{ displayed.truncated ? `本批只展示前 ${MAX_PREVIEW_ITEMS} 项。` : '' }}
      </p>
      <div v-if="displayed?.entries.length" class="thumbnail-grid">
        <template v-for="entry in displayed.entries" :key="`${pageIndex}:${entry.index}`">
          <ReaderImage v-if="usesComicImage(entry)" :src="entry.url" worker thumb
            :source-key="sourceKey" :comic-id="comicId" :ep-id="null" :alt="`缩略图 ${entry.index + 1}`"
            wrap-class="thumbnail" img-class="thumbnail-image" />
          <img v-else-if="tiles[entry.index]?.url" class="thumbnail thumbnail-image" :src="tiles[entry.index].url"
            :alt="`缩略图 ${entry.index + 1}`" decoding="async" />
          <button v-else-if="tiles[entry.index]?.error" type="button" class="thumbnail thumbnail-placeholder"
            @click="retrySheet(entry.url)">缩略图加载失败，重试</button>
          <span v-else class="thumbnail thumbnail-placeholder" role="status">正在加载…</span>
        </template>
      </div>
      <p v-else-if="displayed" class="empty">这批没有可显示的缩略图</p>
      <p v-if="loading" class="text-sm text-faint" role="status">正在读取书源缩略图…</p>
      <p v-if="showFailure" class="text-sm text-faint" role="status">书源缩略图列表读取失败</p>
      <p v-if="repeatedCursor && !hasNext" class="text-sm text-faint" role="status">书源重复返回同一分页游标，已停止翻页。</p>
      <div v-if="pageIndex || hasNext || showFailure" class="thumbnail-controls">
        <button v-if="batches.length" type="button" class="btn btn-soft btn-sm" :disabled="!pageIndex || loading"
          @click="pageIndex--">上一批缩略图</button>
        <span v-if="batches.length" class="text-sm" role="status">第 {{ pageIndex + 1 }} 批</span>
        <button v-if="hasNext || showFailure" type="button" class="btn btn-soft btn-sm" :disabled="loading"
          @click="nextBatch">{{ showFailure ? '重试读取缩略图' : '下一批缩略图' }}</button>
      </div>
    </template>
  </section>
</template>

<style scoped>
.source-thumbnails{padding:16px;display:flex;flex-direction:column;gap:12px}
.thumbnail-controls{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.thumbnail-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(112px,1fr));gap:12px}
.thumbnail{min-width:0;display:block;width:100%;aspect-ratio:3/4;border-radius:8px;overflow:hidden;background:var(--surface)}
.thumbnail-image{object-fit:contain}
.thumbnail :deep(.thumbnail-image){display:block;width:100%;height:100%;object-fit:contain}
.thumbnail-placeholder{display:grid;place-items:center;color:var(--text-faint);font-size:12px;text-align:center;padding:4px}
</style>
