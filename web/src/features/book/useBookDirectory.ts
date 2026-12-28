import { isReadableChapter, reverseChapterGroups } from '@/lib/chapterChoice'
import { computed, nextTick, ref, watch } from 'vue'
import { type Chapter } from '@/lib/bookSource'
import { searchChapters } from '@/lib/chapterSearch'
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
  const tocPageSize = 120
  watch([tocQuery, tocDesc], () => { tocPage.value = 1 }, { flush: 'sync' })

  /**
   * 目录只改显示，不动 chapters 本身：上下章是按书的先后走的，
   * 不该跟着排序或过滤后的视图变（chIndex 认的是原数组里的位置）。
   */
  const shownChapters = computed(() => {
    const list = searchChapters(chapters.value, tocQuery.value)
    return tocDesc.value ? reverseChapterGroups(list) : list
  })
  const shownChapterCount=computed(()=>shownChapters.value.filter(isReadableChapter).length)
  const tocPages = computed(() => Math.ceil(shownChapters.value.length / tocPageSize))
  const tocRanges = computed(() => Array.from({ length: tocPages.value }, (_, i) => ({
    value: i + 1,
    label: `第 ${i * tocPageSize + 1}–${Math.min((i + 1) * tocPageSize, shownChapters.value.length)} 条`,
  })))
  const visibleChapters = computed(() => shownChapters.value.slice((tocPage.value - 1) * tocPageSize, tocPage.value * tocPageSize))
  async function goToTocPage(page: number) {
    tocPage.value = page
    await nextTick()
    if (showToc.value) tocDrawerList.value?.scrollTo({ top: 0 })
    else tocStart.value?.scrollIntoView({ block: 'start' })
  }

  return {
    chapters, chapterCount, trail, tocIssue, tocQuery, tocDesc, tocPage, tocStart, tocDrawerList,
    tocPageSize, shownChapters, shownChapterCount, tocPages, tocRanges, visibleChapters,
    goToTocPage,
  }
}

export type BookDirectory = ReturnType<typeof useBookDirectory>
