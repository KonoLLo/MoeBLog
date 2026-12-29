import { featuredOrder, loadFeatured } from '@/features/reader/discoveryRows'
import { loadSiteConfig } from '@/lib/siteConfig'
import { measure, within } from '@/lib/mediaRuntime'
import { bookLoadFailure, bookLoadMessage, doNotRetryBookLoad, type BookLoadState } from './bookLoadStatus'
import { computed, ref, watch } from 'vue'
import { isAbortError, onAbort } from '@/lib/abort'
import { TTL } from '@/lib/sessionCache'
import { explore as exploreCategory, parseExploreUrl, type BookItem, type BookSource, type ExploreCategory } from './source'
import { levelMap } from '@/lib/sourceSearch'
import type { BookNavigation } from './useBookNavigation'
import type { BookSources } from './useBookSources'
import { appendListedBooks, type BookCategories, type BookCategory } from './useBookCategories'
import type { BookSearch } from './useBookSearch'

interface BookSection {
  key: string
  ranked: boolean
  srcIndex: number
  sourceName: string
  title: string
  category: BookCategory
  items: (BookItem & { srcIndex: number })[]
}

export function useBookDiscovery(
  nav: BookNavigation,
  registry: BookSources,
  catalog: BookCategories,
  query: BookSearch,
) {
  const { err, bootScope, pickScope, searchScope } = nav
  const { sources, srcIndex, levels, sourceName, selectSource, onSourceChange, fillMissingCovers, loadSourceList } = registry
  const { categories, openCategory, invalidateCategory, resetCategory } = catalog
  const { invalidateSearch } = query
  const sections = ref<BookSection[]>([])
  const loadingSections = ref(false)
  const sectionsErr = ref('')
  const booting = ref(true)

  // 只在本页复用已成功的预览。重新导入或重排后，不能用旧的书源下标打开作品。
  const previews = new WeakMap<BookSource, {
    expires: number; index: number; filters: BookCategory[]; rows: BookSection[]
  }>()
  let paused = false
  const describeCategory = (cat: BookCategory) => ({ title: cat.name, ranked: cat.ranked })

  async function pickCatSource(fresh = false, switching = false) {
    const signal = pickScope.next()
    const view = nav.stage.value === 'browse' || nav.stage.value === 'section' ? nav.stage.value : null
    // 分类换源只取当前分类。等用户切回精选时，才补齐其他栏目的预览。
    paused = !!view
    searchScope.abort()
    invalidateSearch()
    resetCategory()
    err.value = ''
    categories.value = []
    sections.value = []
    sectionsErr.value = ''
    loadingSections.value = true

    const selected = srcIndex.value
    const candidates = sources.value.map((src, index) => ({ src, index })).filter(({ src, index }) =>
      (selected === -1 || selected === index) && src.enabledExplore !== false && !!src.ruleExplore?.bookList)
    if (selected === -1) {
      let preferred = ''
      try { preferred = localStorage.getItem('moe.explore.last') || '' } catch {}
      const previous = candidates.findIndex(({ src }) => String(src.sourceId) === preferred)
      if (previous > 0) candidates.unshift(...candidates.splice(previous, 1))
    }

    const states: BookLoadState[] = []
    try {
      for (const { src, index } of candidates) {
        if (signal.aborted) return
        const saved = previews.get(src)
        if (!fresh && saved && saved.index === index && saved.expires > Date.now()) {
          categories.value = saved.filters
          sections.value = saved.rows
          paused = false
          if (view) openCategory(saved.rows[0].category, view)
          else void fillMissingCovers(saved.rows.flatMap(row => row.items), signal)
          return
        }
        try {
          // 快速连续切源时仅最后一次发出请求。已有缓存和初次打开不等待。
          if (switching) {
            switching = false
            await new Promise<void>(resolve => {
              const timer = setTimeout(() => { off(); resolve() }, 100)
              const off = onAbort(signal, () => { clearTimeout(timer); resolve() })
            })
            if (signal.aborted) return
          }
          const declared = await measure('小说', src.sourceId ?? 0, '分类定义',
            () => within(signal, 9500, active => parseExploreUrl(src, { signal: active, fresh })),
            items => items.length > 0)
          if (signal.aborted) return
          // 旧书源可以仅用发现列表规则读取其首页。存在声明时只采用声明中的有效栏目。
          const entries: ExploreCategory[] = declared.length || src.exploreUrl?.trim() ? declared : [{ name: '书源首页', url: '' }]
          const filters: BookCategory[] = entries.map((category, order) => ({
            ...category,
            key: `${index}-${order}`,
            srcIndex: index,
            ranked: category.ranked === true,
          }))
          if (!filters.length) continue
          categories.value = filters
          if (view) {
            const { regular, charts } = featuredOrder(filters, describeCategory)
            openCategory((regular[0] ?? charts[0]).entry, view)
            return
          }
          let blocked = false

          await loadFeatured(filters, signal, describeCategory, async category => {
            if (blocked) return null
            let list: BookItem[]
            try {
              list = await measure('小说', src.sourceId ?? 0, '发现',
                () => within(signal, 9500, active => exploreCategory(src, category.url, 1, { signal: active, fresh })),
                items => items.length > 0)
            } catch (error) {
              const state = bookLoadFailure(error)
              if (doNotRetryBookLoad(state)) blocked = true
              if (!signal.aborted && state) states.push(state)
              throw error
            }
            const items: BookSection['items'] = []
            appendListedBooks(items, new Set(), list, index)
            if (!items.length) {
              states.push('empty')
              return null
            }
            return {
              key: category.key, ranked: category.ranked, srcIndex: index, sourceName: sourceName(index),
              title: category.name, category, items: items.slice(0, 6),
            }
          }, row => JSON.stringify(row.items.map(x => x.url)), (rows, added) => {
            categories.value = filters
            sections.value = rows
            const row = sections.value.find(row => row.key === added.key)
            if (row) void fillMissingCovers(row.items, signal)
          })
          if (signal.aborted) return
          if (sections.value.length) {
            previews.set(src, { index, filters, rows: sections.value, expires: Date.now() + TTL.explore })
            try { localStorage.setItem('moe.explore.last', String(src.sourceId)) } catch {}
            return
          }
        } catch (error) {
          if (signal.aborted) return
          const state = bookLoadFailure(error)
          if (state) states.push(state)
        }
      }
      sectionsErr.value = (candidates.length ? bookLoadMessage(view ? '分类' : '精选', states) : '当前书源未启用或未配置发现') + '，可切换书源或使用搜索'
    } finally {
      if (!signal.aborted) loadingSections.value = false
    }
  }

  function openBrowse() {
    const category = sections.value[0]?.category ?? categories.value[0]
    if (category) openCategory(category)
  }

  function onMore(section: BookSection) {
    openCategory(section.category, 'section')
  }

  async function boot(fresh = false) {
    booting.value = true
    err.value = ''
    const signal = bootScope.next()
    try {
      const [list, cfg] = await Promise.all([loadSourceList(signal), loadSiteConfig().catch(() => null)])
      if (signal.aborted) return
      sources.value = list
      levels.value = levelMap(list.map(s => ({ id: s.sourceId!, is_special: s.isSpecial })))
      const index = list.length ? Math.max(0, list.findIndex(s => String(s.sourceId) === cfg?.book_default)) : -1
      if (!fresh) selectSource(index)
      if (!list.length) {
        err.value = '还没有添加小说源。请在后台「小说源」中导入 JSON 书源。'
        return
      }
      void pickCatSource(fresh)
    } catch (error) {
      if (isAbortError(error) || signal.aborted) return
      err.value = error instanceof Error ? error.message : '书源加载失败'
    } finally {
      if (!signal.aborted) booting.value = false
    }
  }

  const bookRows = computed(() => sections.value.map(row => ({
    ...row, items: row.items.map(book => ({ ...book, id: book.url, title: book.name, sourceKey: book.srcIndex, subTitle: book.author })),
  })))

  onSourceChange(() => { void pickCatSource(false, true) })

  // 离开精选时停止探测新栏目和补封面。返回时只恢复中途离开的空页。
  watch(nav.stage, (stage, previous) => {
    if (stage === 'results' && (previous === 'browse' || previous === 'section')) invalidateCategory()
    if (stage === 'home') {
      if (paused) void pickCatSource()
      else if (sections.value.length) {
        void fillMissingCovers(sections.value.flatMap(row => row.items), pickScope.next())
      }
    } else if (pickScope.signal) {
      paused ||= loadingSections.value && !sections.value.length
      pickScope.abort()
      loadingSections.value = false
    }
  })

  function retryHome() {
    if (sources.value.length) void pickCatSource(true)
    else void boot(true)
  }

  return {
    booting, boot, retryHome, sections, loadingSections, sectionsErr, openBrowse, onMore, bookRows,
    invalidateLists: invalidateCategory,
  }
}

export type BookDiscovery = ReturnType<typeof useBookDiscovery>
