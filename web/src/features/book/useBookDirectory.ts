import { isReadableChapter, reverseChapterGroups } from '@/lib/chapterChoice'
import { computed, nextTick, ref, watch } from 'vue'
import { type Chapter } from '@/lib/bookSource'
import { searchChapters } from '@/lib/chapterSearch'
import { CHAPTER_PAGE_SIZE } from '@/lib/mediaPages'
import type { BookNavigation } from './useBookNavigation'
import { useEditionTrail } from './editionTrail'

// 详情目录与阅读器抽屉共用同一份章节、筛选词和排序状态。
export function useBookDirectory(nav: BookNavigation) {
  const { showToc } = nav
  const trail = useEditionTrail()

  const tocIssue=ref('')

  const chapters = ref<Chapter[]>([])
  const chapterCount=computed(()=>chapters.value.filter(isReadableChapter).length)

  const tocQuery = ref('')
  const tocDesc = ref(false)
  try { tocDesc.value=localStorage.getItem('book.toc.desc')==='1' } catch {}
  watch(tocDesc,v=>{try{localStorage.setItem('book.toc.desc',v?'1':'0')}catch{}})
  const tocPage = ref(1)
  const tocStart = ref<HTMLElement>()
  const tocDrawerList = ref<HTMLElement>()
  watch([tocQuery, tocDesc], () => {
    tocPage.value = 1
    if (tocDrawerList.value) tocDrawerList.value.scrollTop = 0
  }, { flush: 'sync' })

  /**
   * 目录只改显示，不动 chapters 本身：上下章是按书的先后走的，
   * 不该跟着排序或过滤后的视图变（chIndex 认的是原数组里的位置）。
   */
  const shownChapters = computed(() => {
    const list = searchChapters(chapters.value, tocQuery.value)
    return tocDesc.value ? reverseChapterGroups(list) : list
  })
  // 按可读章节计数。第 60 章后的分卷标题跟随下一章，避免单独占页。
  const pagination = computed(() => {
    const list = shownChapters.value
    const starts = list.length ? [0] : []
    let count = 0, previous = -1
    for (let i = 0; i < list.length; i++) {
      if (!isReadableChapter(list[i])) continue
      if (count && count % CHAPTER_PAGE_SIZE === 0) starts.push(previous + 1)
      previous = i
      count++
    }
    return { starts, count }
  })
  const shownChapterCount = computed(() => pagination.value.count)
  const tocPages = computed(() => pagination.value.starts.length)
  watch(tocPages, pages => { tocPage.value = Math.min(tocPage.value, Math.max(1, pages)) })
  const visibleChapters = computed(() => {
    const { starts } = pagination.value
    return shownChapters.value.slice(starts[tocPage.value - 1], starts[tocPage.value])
  })
  function locateChapter(url?: string) {
    const index = url ? shownChapters.value.findIndex(c => c.url === url && !c.isVolume) : -1
    const { starts } = pagination.value
    const end = starts.findIndex(start => start > index)
    tocPage.value = index < 0 ? 1 : end < 0 ? starts.length : end
    return index < 0 ? -1 : index - starts[tocPage.value - 1]
  }
  async function goToTocPage(page: number) {
    if (!Number.isSafeInteger(page) || page < 1 || page > tocPages.value) return
    tocPage.value = page
    await nextTick()
    if (showToc.value) tocDrawerList.value?.scrollTo({ top: 0 })
    else tocStart.value?.scrollIntoView({ block: 'start' })
  }

  return {
    chapters, chapterCount, trail, tocIssue, tocQuery, tocDesc, tocPage, tocStart, tocDrawerList,
    locateChapter, shownChapters, shownChapterCount, tocPages, visibleChapters,
    goToTocPage,
  }
}

export type BookDirectory = ReturnType<typeof useBookDirectory>
