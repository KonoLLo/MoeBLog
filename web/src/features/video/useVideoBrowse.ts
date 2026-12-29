import { computed, ref } from 'vue'
import { isAbortError, RequestScope } from '@/lib/abort'
import { api } from '@/lib/api'
import { mediaPages } from '@/lib/mediaPages'
import { toast } from '@/lib/toast'

interface VideoItem {
  siteId: number
  siteName: string
  vodId: string
  name: string
  pic: string
  remarks?: string
  year?: string
  category?: string
}

export const BROWSE_SORTS = [
  { value: 'default', label: '默认排序' },
  { value: 'name', label: '按片名' },
]

export function useVideoBrowse(mountSignal: AbortSignal, enterBrowse: () => void) {
  const browseScope = new RequestScope()

  /** 按站点浏览：'all' 聚合全部站，数字为单个采集站 */
  const browseSite = ref<'all' | number>('all')
  let upstreamPage = 1, upstreamOffset = 0
  const browsePool = mediaPages<VideoItem>(x => JSON.stringify([x.siteId, x.vodId]), true)
  const browseItems = ref<VideoItem[]>([])
  const browsePage = ref(1)
  const browseHasNext = ref(false)
  const browseLoading = ref(false)
  const browseErr = ref('')

  /** 浏览页筛选：排序和年份都在当前页结果里做，不额外压源站 */
  const browseSort = ref<'default' | 'name'>('default')
  const browseYear = ref('')
  const browseCategory = ref('')
  const categoryRows = ref<{ site: number; name: string }[]>([])
  const catalogLoading = ref(false)
  const catalogNames = computed(() => [...new Set(categoryRows.value
    .filter(row => browseSite.value === 'all' || row.site === browseSite.value)
    .map(row => row.name))])

  function pageTags(item: VideoItem) {
    return (item.category || '').split(/[,，、/|]+/).map(s => s.trim()).filter(Boolean)
  }

  const commonCategories = ['电影', '电影片', '电视剧', '连续剧', '国产剧', '动漫', '动漫片', '综艺', '综艺片', '短剧', '纪录片', '动作片', '喜剧片', '爱情片', '科幻片']
  const categoryNames = computed(() => {
    const names = new Set(catalogNames.value.length ? catalogNames.value : browseItems.value.flatMap(pageTags))
    const popular = commonCategories.filter(name => names.delete(name))
    return [...popular, ...names]
  })

  async function loadCategories() {
    if (catalogLoading.value || categoryRows.value.length) return
    catalogLoading.value = true
    try {
      const data = await api<{ categories: { site: number; name: string }[] }>('/api/video/categories', { signal: mountSignal })
      categoryRows.value = data.categories || []
    } catch {
      // 目录不可用时仍能按本页标签筛选。
    } finally {
      catalogLoading.value = false
    }
  }

  function pickCategory(name: string) {
    if (browseCategory.value === name && !browseErr.value) return
    browseCategory.value = name
    browseYear.value = ''
    if (catalogNames.value.length) openBrowse(browseSite.value, 1)
  }

  const browseYears = computed(() => {
    const ys = new Set<string>()
    for (const it of browseItems.value) {
      const y = (it.year || '').match(/\d{4}/)?.[0]
      if (y) ys.add(y)
    }
    return [...ys].sort((a, b) => Number(b) - Number(a))
  })
  const browseYearOptions = computed(() => [
    { value: '', label: '全部年份' },
    ...browseYears.value.map((y) => ({ value: y, label: y })),
    ...(browseYear.value && !browseYears.value.includes(browseYear.value)
      ? [{ value: browseYear.value, label: browseYear.value }]
      : []),
  ])

  const filteredBrowseItems = computed(() => {
    let list = browseItems.value
    if (browseCategory.value && !catalogNames.value.length) {
      list = list.filter(it => pageTags(it).includes(browseCategory.value))
    }
    if (browseYear.value) list = list.filter((it) => (it.year || '').includes(browseYear.value))
    return browseSort.value === 'name' ? [...list].sort((a, b) => a.name.localeCompare(b.name, 'zh')) : list
  })
  const browseEmpty = computed(() => {
    if (browseCategory.value && !browseItems.value.length) return '该分类本页暂无内容，请切换分类或返回上一页'
    if (!browseItems.value.length) return '这个站点暂时没有可浏览的内容'
    if (!filteredBrowseItems.value.length) return '当前筛选下没有内容'
    return ''
  })

  /** 不搜索也能找片：按采集站翻最新列表，按展示页缓存各批次的剩余条目 */
  let browseSeq = 0

  async function openBrowse(site: 'all' | number = 'all', page = 1, reset = true) {
    const seq = ++browseSeq
    const signal = browseScope.next()
    enterBrowse()
    browseSite.value = site
    browseLoading.value = true
    browseErr.value = ''
    if (reset) {
      browsePage.value = 1
      browseItems.value = []
      browseHasNext.value = false
    }
    try {
      const batch = await browsePool(page, signal, async n => {
        if (n === 1) {
          upstreamPage = 1
          upstreamOffset = 0
        }
        const qs = 'page=' + upstreamPage + '&offset=' + upstreamOffset + (site === 'all' ? '' : '&site=' + site)
          + (browseCategory.value && catalogNames.value.length ? '&category=' + encodeURIComponent(browseCategory.value) : '')
        const r = await api<{ items: VideoItem[]; nextOffset?: number; hasNext: boolean }>('/api/video/browse?' + qs, { signal })
        if (signal.aborted || seq !== browseSeq) throw new DOMException('Cancelled', 'AbortError')
        upstreamOffset = r.nextOffset || 0
        if (!upstreamOffset) upstreamPage++
        return { items: r.items || [], more: !!r.hasNext }
      }, reset)
      if (seq !== browseSeq || signal.aborted) return
      if (page > 1 && !batch.items.length) {
        browseHasNext.value = false
        return
      }
      browsePage.value = page
      browseItems.value = batch.items
      browseHasNext.value = batch.more
    } catch (e) {
      if (isAbortError(e) || signal.aborted || seq !== browseSeq) return
      const message = e instanceof Error ? e.message : '加载失败'
      if (browseItems.value.length) toast(message, 'err')
      else browseErr.value = message
      return
    } finally {
      if (seq === browseSeq && !signal.aborted) browseLoading.value = false
    }
    if (seq === browseSeq && !signal.aborted) window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function gotoBrowsePage(page: number) {
    if (!catalogNames.value.length) browseCategory.value = ''
    openBrowse(browseSite.value, page, false)
  }

  /** 切站点时把筛选归位，避免带着上一站的年份看空列表 */
  function pickBrowseSite(site: 'all' | number) {
    browseCategory.value = ''
    void loadCategories()
    browseSort.value = 'default'
    browseYear.value = ''
    openBrowse(site, 1)
  }

  function clearBrowseFilters() {
    browseSort.value = 'default'
    browseYear.value = ''
    if (browseCategory.value) pickCategory('')
  }

  function abortBrowse() {
    browseScope.abort()
  }

  return {
    browseSite, browseItems, browsePage, browseHasNext, browseLoading, browseErr,
    browseSort, browseYear, browseYearOptions, browseCategory, catalogLoading, catalogNames,
    categoryNames, filteredBrowseItems, browseEmpty, pickCategory, pickBrowseSite,
    gotoBrowsePage, clearBrowseFilters, abortBrowse,
  }
}
