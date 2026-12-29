import { computed, nextTick, onUnmounted, ref, shallowRef, watch, type Ref } from 'vue'
import { imageBudget, setReaderImageLimit } from '@/lib/imageQueue'
import { nearChapterEnd, stripOffset } from './comicReading'
import { RequestScope } from '@/lib/abort'
import type { Chapter } from './comicWorker'
import type { ComicImagesModel } from './useComicImages'
import type { ComicPreferencesModel } from './useComicPreferences'
import type { ReaderContext } from './navigation'

interface Block {
  index: number
  ep: Chapter
  urls: string[]
}

export function useComicStrip(
  strip: Ref<HTMLElement | null>, media: ComicImagesModel, prefs: ComicPreferencesModel['rprefs'],
  ctx: Ref<ReaderContext | null>, chapters: Ref<Chapter[]>, index: Readonly<Ref<number>>,
  onVisible: (block: Block, offset: number, force: boolean) => void,
) {
  const previous = shallowRef<Block>()
  const following = shallowRef<Block>()
  const current = computed<Block>(() => ({ index: index.value, ep: chapters.value[index.value], urls: media.images.value }))
  const continuous = computed(() => !prefs.pages && prefs.continuous)
  const before = new RequestScope()
  const after = new RequestScope()
  const loadingPrevious = ref(false)
  const previousError = ref(false)
  const loadingNext = ref(false)
  const nextError = ref(false)
  const first = ref(0), last = ref(0), left = ref(0), right = ref(0)
  const rows = computed(() => {
    const blocks = [previous.value, current.value, following.value]
    return blocks.flatMap(block => block ? block.urls.map((url, i) => ({
      url, i, ep: block.ep, chapter: block.index, ahead: false,
    })) : [])
  })
  function rank(n: number) {
    if (n >= first.value && n <= last.value) return 4
    // 末页占位变成真图时会短暂改变可见范围。保留相邻首图，避免中断后重复下载。
    const row = rows.value[n]
    if (row.chapter > index.value && row.i === 0 && last.value >= n - 2 &&
        !(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return 1
    if (n < left.value || n > right.value) return 0
    // 还没有进入下一话时，最多只准备首图。
    return row.chapter > index.value && row.i > 0 ? 0 : 1
  }

  let frame = 0, idle: number | undefined
  let lastY = 0, lastTime = 0, direction = 1, speed = 0
  let adjusting = false
  let revision = 0
  function cancelLoading() {
    before.abort()
    after.abort()
    loadingPrevious.value = false
    previousError.value = false
    loadingNext.value = false
    nextError.value = false
  }
  function reset() {
    revision++
    cancelLoading()
    cancelAnimationFrame(frame)
    frame = 0
    clearTimeout(idle)
    adjusting = false
    previous.value = following.value = undefined
    lastY = lastTime = speed = 0
    direction = 1
    first.value = last.value = left.value = right.value = -1
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(() => {
      frame = 0
      measure()
    })
  }

  function onScroll() {
    if (adjusting || prefs.pages) return
    const now = performance.now()
    const dy = scrollY - lastY
    speed = Math.abs(dy) / Math.max(16, now - lastTime)
    if (dy) direction = Math.sign(dy)
    lastTime = now
    lastY = scrollY
    schedule()
    clearTimeout(idle)
    idle = window.setTimeout(() => { speed = 0; schedule() }, 160)
  }

  // 增删上方整话后保留同一个 DOM 节点在窗口中的坐标。
  function keepAnchor(node: Element, change: () => void) {
    const top = node.getBoundingClientRect().top
    const chapter = Number(node.getAttribute('data-chapter-index'))
    const oldStart = rows.value.findIndex(row => row.chapter === chapter)
    const token = ++revision
    adjusting = true
    change()
    // 同步移动加载窗口，避免前插或回收整话时先卸载当前可见的图片。
    const shift = rows.value.findIndex(row => row.chapter === chapter) - oldStart
    if (shift) {
      first.value += shift
      last.value += shift
      left.value += shift
      right.value += shift
    }
    void nextTick(() => {
      if (token !== revision) return
      if (node.isConnected) window.scrollBy({ top: node.getBoundingClientRect().top - top, behavior: 'instant' })
      lastY = scrollY
      adjusting = false
      schedule()
    })
  }

  async function prepare(delta: -1 | 1, manual = false) {
    const book = ctx.value
    const target = index.value + delta
    const ep = chapters.value[target]
    const scope = delta === 1 ? after : before
    const loading = delta === 1 ? loadingNext : loadingPrevious
    const failed = delta === 1 ? nextError : previousError
    if (!book || !ep || !continuous.value || document.hidden ||
        loading.value || (failed.value && !manual) || (delta === 1 ? following.value : previous.value)) return
    const signal = scope.next()
    loading.value = true
    failed.value = false
    try {
      const data = await media.fetchEpisode(book, ep, signal)
      if (!data?.images?.length) throw Error('empty')
      if (signal.aborted || !continuous.value || index.value + delta !== target) return
      const block = { index: target, ep, urls: data.images }
      if (delta === 1) {
        following.value = block
        schedule()
      } else {
        const anchor = strip.value?.firstElementChild
        if (anchor) keepAnchor(anchor, () => { previous.value = block })
      }
    } catch {
      if (!signal.aborted) failed.value = true
    } finally {
      if (!signal.aborted) loading.value = false
    }
  }

  function retryPrevious() {
    void prepare(-1, true)
  }

  function retryNext() {
    void prepare(1, true)
  }

  function readUp() {
    if (continuous.value && !previous.value && scrollY < innerHeight && index.value > 0) void prepare(-1)
  }

  function measure(force = false) {
    const root = strip.value
    if (!root || adjusting || prefs.pages || !media.images.value.length || !root.children.length) return
    const nodes = root.children
    if (nodes.length !== rows.value.length) return
    const offset = stripOffset(nodes)
    let start = Math.floor(offset)
    let end = start
    while (end + 1 < nodes.length && nodes[end + 1].getBoundingClientRect().top < innerHeight) end++
    const budget = imageBudget(speed, prefs.lowMemory)
    setReaderImageLimit(budget.slots)
    first.value = start
    last.value = end
    left.value = start - (direction < 0 ? budget.ahead : budget.behind)
    right.value = end + (direction < 0 ? budget.behind : budget.ahead)
    // 只在读者确实滚到文末时用末页作为锚点，避免一屏多图时末页永远无法到顶。
    if (scrollY > 0 && scrollY + innerHeight >= document.documentElement.scrollHeight - 2) start = end
    const row = rows.value[start]
    const anchor = nodes[start]
    const rect = anchor.getBoundingClientRect()
    const near = nearChapterEnd(row.i, current.value.urls.length, end - start + 1)
    if (row.chapter === index.value && !near && loadingNext.value) {
      after.abort()
      loadingNext.value = false
    }
    if (rect.bottom <= 0 || rect.top >= innerHeight || !anchor.querySelector('img[data-decoded]')) return
    const local = row.i + (start === first.value ? offset - start : 0)
    if (row.chapter !== index.value) {
      const ahead = row.chapter > index.value
      const selected = ahead ? following.value : previous.value
      if (!selected || selected.index !== row.chapter) return
      const old = current.value
      cancelLoading()
      keepAnchor(anchor, () => {
        previous.value = ahead ? old : undefined
        following.value = ahead ? undefined : old
        onVisible(selected, local, true)
      })
      return
    }
    onVisible(current.value, local, force)
    if (!continuous.value || document.hidden) return
    if (near) void prepare(1)
    if (direction < 0 && row.i <= 1 && !previous.value) void prepare(-1)
  }

  function element(i: number) {
    return strip.value?.children[(previous.value?.urls.length ?? 0) + i]
  }
  function adjacent(delta: number) {
    return delta > 0 ? following.value : previous.value
  }
  function collapse() {
    const anchor = element(0)
    if (!anchor || prefs.pages) return reset()
    cancelLoading()
    keepAnchor(anchor, () => { previous.value = following.value = undefined })
  }
  watch(continuous, collapse, { flush: 'sync' })
  watch(() => [prefs.lowMemory, prefs.pages, media.images.value.length] as const, () => {
    const compact = prefs.lowMemory || ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4) <= 2
    media.pageCache.configure(compact)
    setReaderImageLimit(!media.images.value.length ? 6 : compact ? 2 : 4)
    if (media.images.value.length && !prefs.pages) schedule()
  })
  watch(strip, (el, _, cleanup) => {
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(schedule)
    observer.observe(el)
    cleanup(() => observer.disconnect())
  })
  onUnmounted(() => { reset(); setReaderImageLimit(6) })
  return {
    rows, rank, continuous, previousError, loadingPrevious, retryPrevious, nextError, loadingNext, retryNext,
    readUp, reset, onScroll, measure, schedule, element, adjacent,
  }
}
