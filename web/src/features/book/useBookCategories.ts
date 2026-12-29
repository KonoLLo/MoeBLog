import { PAGE_SIZE } from '@/lib/mediaPages'
import { measure, within } from '@/lib/mediaRuntime'
import { bookLoadFailure, bookLoadMessage } from './bookLoadStatus'
import { computed, ref, shallowRef } from 'vue'
import { isAbortError, throwIfAborted } from '@/lib/abort'
import { explore as exploreCategory, type BookItem, type ExploreCategory } from './source'
import { hasExplorePagination } from './source/explore'
import type { BookNavigation } from './useBookNavigation'
import type { BookSources } from './useBookSources'

export interface BookCategory extends ExploreCategory {
  key: string
  srcIndex: number
  ranked: boolean
}

type ListedBook = BookItem & { srcIndex: number }

export function appendListedBooks(target: ListedBook[], seen: Set<string>, list: BookItem[], srcIndex: number) {
  for (const book of list) {
    if (!book.name || !book.url || seen.has(book.url)) continue
    seen.add(book.url)
    target.push({ ...book, srcIndex })
  }
}

// 分类和「查看全部」共用同一套浏览和分页逻辑。
export function useBookCategories(nav: BookNavigation, registry: BookSources) {
  const { stage, categoryScope } = nav
  const { sources, fillMissingCovers } = registry
  const categories = ref<BookCategory[]>([])
  const activeCategory = shallowRef<BookCategory | null>(null)
  const catItems = ref<ListedBook[]>([])
  const catPage = ref(1)
  const catHasNext = ref(false)
  const loadingCat = ref(false)
  const categoryMessage = ref('')
  const retryPage = ref<number | null>(null)
  const browseSort = ref<'default' | 'name'>('default')
  const browseShown = computed(() =>
    browseSort.value === 'name' && !activeCategory.value?.ranked
      ? [...catItems.value].sort((a, b) => a.name.localeCompare(b.name, 'zh'))
      : catItems.value,
  )

  function newPagePool() {
    return { items: [] as ListedBook[], seen: new Set<string>(), next: 1, repeated: 0, done: false }
  }
  let pool = newPagePool()

  async function loadPage(page: number) {
    const cat = activeCategory.value
    const src = cat && sources.value[cat.srcIndex]
    if (!cat || !src) return
    const signal = categoryScope.next()
    const session = pool
    const start = (page - 1) * PAGE_SIZE
    const end = start + PAGE_SIZE
    const paged = hasExplorePagination(src, cat.url)
    const fetchPage = (upstream: number, fresh = false) => measure('小说', src.sourceId ?? 0, '分类书目',
      () => within(signal, 9500, active => exploreCategory(src, cat.url, upstream, { signal: active, fresh })),
      items => items.length > 0)
    // 只有手动重试才绕开缓存，且只重取上次失败的上游页。
    const retry = retryPage.value === page ? session.next : null
    loadingCat.value = true
    categoryMessage.value = ''
    retryPage.value = null
    try {
      // 多取一本来判断下一页，保留上游溢出的书和下一个上游页码。
      while (session.items.length <= end && !session.done) {
        const upstream = session.next
        const list = await fetchPage(upstream, upstream === retry)
        throwIfAborted(signal)
        if (upstream === 1 && !list.length) {
          categoryMessage.value = bookLoadMessage('分类', ['empty'])
          retryPage.value = page
          return
        }

        const count = session.items.length
        appendListedBooks(session.items, session.seen, list, cat.srcIndex)
        session.repeated = session.items.length === count ? session.repeated + 1 : 0
        // 容许一整页重复后继续出现新书，也防止忽略页码的源无限循环。
        session.done = !paged || !list.length || session.repeated >= 2
        session.next += 1
        // 不让补齐一页、探测下一页的慢请求遮住已经可打开的条目。
        if (!session.done && session.items.length > start && session.items.length <= end) {
          catItems.value = session.items.slice(start, end)
          catPage.value = page
        }
      }
      showPage(session.items, page, signal)
    } catch (error) {
      if (signal.aborted || isAbortError(error)) return
      if (session.items.length > start) showPage(session.items, page, signal)
      categoryMessage.value = bookLoadMessage('分类', [bookLoadFailure(error) || 'failed'])
      retryPage.value = page
    } finally {
      if (!signal.aborted) loadingCat.value = false
    }
  }

  function showPage(items: ListedBook[], page: number, signal: AbortSignal) {
    const start = (page - 1) * PAGE_SIZE
    const slice = items.slice(start, start + PAGE_SIZE)
    catHasNext.value = items.length > start + PAGE_SIZE
    if (!slice.length && page > 1) return
    catItems.value = slice
    catPage.value = page
    void fillMissingCovers(catItems.value, signal)
  }

  function resetPage() {
    invalidateCategory()
    pool = newPagePool()
    catItems.value = []
    catPage.value = 1
    catHasNext.value = false
    categoryMessage.value = ''
    retryPage.value = null
    browseSort.value = 'default'
  }

  function openCategory(category: BookCategory, view: 'browse' | 'section' = 'browse') {
    resetPage()
    activeCategory.value = category
    stage.value = view
    gotoCatPage(1)
  }

  function selectCategory(category: BookCategory) {
    if (category.key !== activeCategory.value?.key) openCategory(category, stage.value === 'section' ? 'section' : 'browse')
  }

  function gotoCatPage(page: number) {
    void loadPage(page)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function retryCategory() {
    if (retryPage.value !== null) gotoCatPage(retryPage.value)
  }

  function invalidateCategory() {
    categoryScope.abort()
    loadingCat.value = false
  }

  function resetCategory() {
    resetPage()
    activeCategory.value = null
  }

  return {
    categories, activeCategory, catItems, loadingCat, categoryMessage, catPage, catHasNext,
    browseSort, browseShown, openCategory, selectCategory, gotoCatPage, retryCategory,
    invalidateCategory, resetCategory,
  }
}

export type BookCategories = ReturnType<typeof useBookCategories>
