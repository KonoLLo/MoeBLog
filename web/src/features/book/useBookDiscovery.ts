import { discoveryRows } from '@/lib/discoveryRows'
import { loadSiteConfig } from '@/lib/siteConfig'
import { measure, within } from '@/lib/mediaRuntime'
import { runSources } from '@/lib/mediaTasks'
import { bookLoadFailure, bookLoadMessage, type BookLoadState } from '@/lib/bookLoadStatus'
import { computed, ref } from 'vue'
import { isAbortError } from '@/lib/abort'
import { explore as exploreCategory, parseExploreUrl, type BookItem, type ExploreCategory } from '@/lib/bookSource'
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

  async function pickCatSource(fresh = false) {
    const signal = pickScope.next()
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
        try {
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
          if (selected !== -1) categories.value = filters

          const publish = discoveryRows<BookCategory, BookSection>(filters)
          let previewCovers = 0
          await runSources(filters, signal, async category => {
            try {
              return await measure('小说', src.sourceId ?? 0, '发现',
                () => within(signal, 9500, active => exploreCategory(src, category.url, 1, { signal: active, fresh })),
                items => items.length > 0)
            } catch (error) {
              const state = bookLoadFailure(error)
              if (!signal.aborted && state) states.push(state)
              throw error
            }
          }, (list, category) => {
            const items: BookSection['items'] = []
            appendListedBooks(items, new Set(), list, index)
            if (!items.length) {
              states.push('empty')
              return
            }
            categories.value = filters
            sections.value = publish(category, {
              key: category.key, ranked: category.ranked, srcIndex: index, sourceName: sourceName(index),
              title: category.name, category, items: items.slice(0, 6),
            })
            if (previewCovers++ < 2) {
              const row = sections.value.find(row => row.key === category.key)
              if (row) void fillMissingCovers(row.items, signal)
            }
          })
          if (signal.aborted) return
          if (sections.value.length) {
            try { localStorage.setItem('moe.explore.last', String(src.sourceId)) } catch {}
            return
          }
        } catch (error) {
          if (signal.aborted) return
          const state = bookLoadFailure(error)
          if (state) states.push(state)
        }
      }
      sectionsErr.value = (candidates.length ? bookLoadMessage('精选', states) : '当前书源未启用或未配置发现') + '，可切换书源或使用搜索'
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

  onSourceChange(pickCatSource)

  return {
    booting, boot, sections, loadingSections, sectionsErr, openBrowse, onMore, bookRows,
    invalidateLists: invalidateCategory,
  }
}

export type BookDiscovery = ReturnType<typeof useBookDiscovery>
