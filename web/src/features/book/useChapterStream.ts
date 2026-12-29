import { computed, nextTick, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { bounded } from './bookPaging'
import { RequestScope } from '@/lib/abort'
import type { Chapter } from './source'
import type { BookNavigation } from './useBookNavigation'
import type { BookReaderState } from './useBookReaderState'
import type { BookPreferences } from './useBookPreferences'
import { readingLine } from './paragraphPosition'

export interface StreamChapter {
  chapter: Chapter
  html: string
  title: string
  sourceId?: number
  temporary?: string
}

export function useChapterStream(nav: BookNavigation, session: BookReaderState, prefs: BookPreferences,
  neighbor: (chapter: Chapter, dir: number) => Chapter | undefined,
  fetchBody: (chapter: Chapter, signal: AbortSignal, fresh?: boolean) => Promise<StreamChapter>,
  current: () => StreamChapter | undefined, focus: (item: StreamChapter) => void) {
  const enabled = computed(()=>nav.stage.value==='reader' && prefs.rprefs.continuous && !prefs.rprefs.pages && !!session.html.value)
  const rows = shallowRef<StreamChapter[]>([])
  const loading = ref(0)
  const previousFailure = ref<string>()
  const nextFailure = ref<string>()
  const scope = new RequestScope()
  let changing = false
  function reset() {
    scope.abort()
    rows.value = []
    previousFailure.value = nextFailure.value = undefined
    loading.value = 0
    changing = false
  }
  function start() {
    reset()
    const body = current()
    if (enabled.value && body) rows.value=[body]
  }
  watch(enabled,start,{flush:'sync'})
  onScopeDispose(reset)

  function sections() {
    return Array.from(session.pageBox.value?.querySelectorAll<HTMLElement>(':scope > .stream-chapter') || [])
  }
  function section() {
    return sections().find(el=>el.dataset.chapter===session.curChapter.value?.url)
  }
  function content() {
    return enabled.value ? section()?.querySelector<HTMLElement>('.prose') : session.pageBox.value
  }
  function syncVisible() {
    if (!enabled.value || changing || !session.activeKey.value) return
    const all = sections()
    const line = readingLine()+2
    const visible = all.find(el=>el.getBoundingClientRect().bottom>line) || all.at(-1)
    if (!visible || visible.dataset.chapter===session.curChapter.value?.url) return
    const item = rows.value.find(row=>row.chapter.url===visible.dataset.chapter)
    if (item) focus(item)
  }
  function distance(el: HTMLElement) {
    const top = Math.max(0,scrollY + el.getBoundingClientRect().top - readingLine()-1)
    const span = Math.max(1,Math.min(el.offsetHeight,document.documentElement.scrollHeight-innerHeight-top))
    return {top,span}
  }
  function ratio() {
    const el=section()
    if (!el) return 0
    const {top,span}=distance(el)
    return bounded((scrollY-top)/span)
  }
  function seek(value: number) {
    const el=section()
    if (!el) return
    const {top,span}=distance(el)
    // Stay inside this chapter when seeking its end.
    window.scrollTo({top:top+bounded(value)*Math.max(0,span-4),behavior:'instant'})
  }

  function edge(dir:number) {
    const from=dir<0 ? rows.value[0] : rows.value.at(-1)
    return from && neighbor(from.chapter,dir)
  }
  const previous=computed(()=>edge(-1))
  const next=computed(()=>edge(1))
  // 滚动窗口回收一端时，原失败记录不能跟到新的边界章节。
  const previousFailed=computed(()=>!!previous.value && previousFailure.value===previous.value.url)
  const nextFailed=computed(()=>!!next.value && nextFailure.value===next.value.url)
  async function extend(dir:number) {
    if (!enabled.value || loading.value || changing || nav.switching.value) return
    const ch=edge(dir)
    if (!ch || rows.value.some(row=>row.chapter.url===ch.url)) return
    const signal=scope.next()
    loading.value=dir
    const failure=dir<0 ? previousFailure : nextFailure
    const retry=failure.value===ch.url
    failure.value=undefined
    try {
      const body=await fetchBody(ch,signal,retry)
      if (signal.aborted || !enabled.value) return
      const old=section()
      const oldTop=old?.getBoundingClientRect().top
      const buffer=dir>0 ? [...rows.value,body] : [body,...rows.value]
      if (buffer.length>3) {
        const discard=dir>0 ? buffer[0] : buffer.at(-1)!
        if (discard.chapter.url===session.curChapter.value?.url) return
        if (dir>0) buffer.shift()
        else buffer.pop()
      }
      changing=true
      rows.value=buffer
      loading.value=0
      await nextTick()
      if (signal.aborted) return
      if (old?.isConnected && oldTop!==undefined)
        window.scrollBy({top:old.getBoundingClientRect().top-oldTop,behavior:'instant'})
    } catch {
      if (!signal.aborted) failure.value=ch.url
    } finally {
      if (!signal.aborted) { loading.value=0; changing=false }
    }
  }
  function nearEdge(up:boolean) {
    if (!enabled.value || loading.value || (up ? previousFailed.value : nextFailed.value) || changing || document.hidden || nav.showSet.value ||
        nav.showToc.value || nav.cleaning.value || nav.switching.value || nav.annotating.value) return
    const el=section()
    if (!el) return
    const rect=el.getBoundingClientRect()
    const all=sections()
    if (up && el===all[0] && rect.top > -innerHeight*.75) void extend(-1)
    else if (!up && el===all.at(-1) && rect.bottom < innerHeight*1.6) void extend(1)
  }
  return {enabled,rows,start,reset,syncVisible,nearEdge,extend,section,content,ratio,seek,previous,next,loading,previousFailed,nextFailed}
}
export type ChapterStream = ReturnType<typeof useChapterStream>
