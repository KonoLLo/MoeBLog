import { computed, ref } from 'vue'
import { type Chapter } from '@/lib/bookSource'

// 详情切换和阅读器共用的当前章节、正文与图片位置。
export function useBookReaderState() {
  const curChapter = ref<Chapter | null>(null)
  const chapterTitle = ref('')
  const shownChapterTitle=computed(()=>chapterTitle.value||curChapter.value?.name||'')
  const html = ref('')
  const imagePages=ref<string[]>([])
  const imageRecent=ref<Chapter|null>(null)
  const imagePositions=new Map<string,number>()
  const loadingChapter = ref(false)

  const activeKey=ref('')
  const pageBox=ref<HTMLElement>()

  return {
    curChapter, chapterTitle, shownChapterTitle, html, imagePages, imageRecent, imagePositions,
    loadingChapter, activeKey, pageBox,
  }
}

export type BookReaderState = ReturnType<typeof useBookReaderState>
