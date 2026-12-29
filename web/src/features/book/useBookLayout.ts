import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { bounded, canPrepareNext, pageLeft, pageMetrics } from './bookPaging'
import { paragraphAt, goToParagraph } from './paragraphPosition'
import { useBookPlayback } from './useBookPlayback'
import type { ChapterStream } from './useChapterStream'
import { type Chapter } from './source'
import { swipeStep } from '@/features/reader/swipeStep'
import { tapZone } from '@/features/reader/readerTap'
import type { BookNavigation } from './useBookNavigation'
import type { BookReaderState } from './useBookReaderState'
import type { BookLibrary } from './useBookLibrary'
import type { BookDetail } from './useBookDetail'
import type { BookPreferences } from './useBookPreferences'

// 阅读位置、分栏、点击滑动和键盘事件。计时器和观察器随页面实例释放。
export function useBookLayout(
  nav: BookNavigation,
  session: BookReaderState,
  library: BookLibrary,
  detail: BookDetail,
  prefs: BookPreferences,
  stepChapter: (delta: number, fromEnd?: boolean) => boolean,
  prefetchNext: (chapter: Chapter) => void,
  stream: ChapterStream,
  cancelTurn: () => void,
) {
  const { stage, showSet, showToc, switching, chromeVisible } = nav
  const { pageBox, curChapter, html, imagePages, activeKey, imagePositions } = session
  const { shelf, posKey, ownerProgress } = library
  const { chapterKind } = detail
  const { rprefs } = prefs

  const isImageReader=computed(()=>stage.value==='reader'&&chapterKind(curChapter.value??undefined)==='image')
  const readerPaged=computed(()=>rprefs.pages&&!isImageReader.value)

  let scrollTimer:number|undefined

  const pageNumber = ref(1)
  const pageTotal = ref(1)
  const readRatio = ref(0)
  const showTop = ref(false)
  let prepared = ''
  let lastScroll = 0
  let lastParagraph: number | undefined
  const paragraphKey = (key:string) => JSON.stringify([...JSON.parse(key), 'paragraph'])
  const savedParagraph = (key:string) => shelf.positions.value[paragraphKey(key)]

  function position(box: HTMLElement, paged: boolean) {
    return paged ? pageMetrics(box).ratio : stream.enabled.value ? stream.ratio()
      : bounded(scrollY / Math.max(1, document.documentElement.scrollHeight - innerHeight))
  }

  function recordPosition() {
    if (switching.value) return
    const box = pageBox.value
    if(!box||stage.value!=='reader'||curChapter.value?.isVolume)return
    if(isImageReader.value&&imagePages.value.length&&curChapter.value){
      const ratio=position(box,false)
      readRatio.value=ratio;showTop.value=scrollY>innerHeight
      const key=curChapter.value.url
      if(!imagePositions.has(key)&&imagePositions.size>=64)imagePositions.delete(imagePositions.keys().next().value!)
      imagePositions.set(key,ratio)
      if (!ownerProgress.active.value && detail.book.value) {
        const visit = library.guestImages.value.get(posKey(detail.book.value.url))
        if (visit?.chapterUrl === key) visit.offset = ratio
      }
      if(ownerProgress.active.value && shelf.positions.value[posKey(key)]!==ratio) shelf.remember(posKey(key),ratio)
      return
    }
    if (!activeKey.value || !html.value) return
    stream.syncVisible()
    const ratio = position(box, readerPaged.value)
    readRatio.value = ratio
    if (readerPaged.value) {
      const { index, total } = pageMetrics(box)
      pageNumber.value = index + 1
      pageTotal.value = total
    } else {
      showTop.value = scrollY > innerHeight
    }
    const body=stream.content()
    lastParagraph=body ? paragraphAt(body,readerPaged.value) : undefined
    if (lastParagraph!==undefined && lastParagraph<=1_000_000) {
      const key=paragraphKey(activeKey.value)
      const point=Math.round(lastParagraph*1_000_000)/1_000_000
      if (shelf.positions.value[key]!==point) shelf.remember(key,point)
    }
    if (shelf.positions.value[activeKey.value] !== ratio) shelf.remember(activeKey.value, ratio)
  }

  function updateReading() {
    if (switching.value) return
    recordPosition()
    if(isImageReader.value || nav.annotating.value)return
    const box = pageBox.value
    if (prepared===activeKey.value || !box || !curChapter.value || !activeKey.value || stage.value !== 'reader') return
    const screens = readerPaged.value ? pageTotal.value : document.documentElement.scrollHeight / Math.max(1, innerHeight)
    const { connection } = navigator as Navigator & { connection?: { saveData?: boolean } }
    if (canPrepareNext(position(box, readerPaged.value), screens, document.hidden, !!connection?.saveData)) {
      prepared = activeKey.value
      prefetchNext(curChapter.value)
    }
  }

  function restorePosition(ratio: number, paragraph?: number) {
    const box = pageBox.value
    if (!box) return
    readRatio.value = bounded(ratio)
    const top = readerPaged.value ? 0 : bounded(ratio) * Math.max(0, document.documentElement.scrollHeight - innerHeight)
    if (stream.enabled.value) stream.seek(ratio)
    else window.scrollTo({ top, behavior: 'instant' })
    box.scrollTo({ left: readerPaged.value ? pageLeft(ratio, box) : 0, behavior: 'instant' })
    const body=stream.content()
    if (paragraph!==undefined && ratio>0 && ratio<1 && body && goToParagraph(body,paragraph,readerPaged.value)) {
      // An earlier edition or an old client may have left a stale companion position.
      if (Math.abs(position(box,readerPaged.value)-ratio)>.3) restorePosition(ratio)
    }
  }

  function queuePosition() {
    if (scrollTimer!==undefined) return
    scrollTimer = window.setTimeout(() => {
      scrollTimer=undefined
      const box = pageBox.value
      if (box && readerPaged.value) {
        const { index, width } = pageMetrics(box)
        if (Math.abs(index * width - box.scrollLeft) > 1)
          box.scrollTo({ left: index * width, behavior: 'instant' })
      }
      updateReading()
    }, 180)
  }

  function jumpPage(page: number, animate=false) {
    cancelTurn()
    const box = pageBox.value
    if (!box) return
    if (scrollY > 0) window.scrollTo({ top: 0, behavior: 'instant' })
    if (animate && rprefs.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches)
      box.animate([{opacity:.55},{opacity:1}],{duration:160})
    box.scrollTo({ left: (page - 1) * box.clientWidth, behavior: 'instant' })
    updateReading()
  }

  let touch: {x:number; y:number; at:number} | null = null
  let ignoreClickUntil = 0
  function bookTap(event: MouseEvent) {
    if (showSet.value || showToc.value || event.timeStamp < ignoreClickUntil) return
    const zone = tapZone(event, readerPaged.value && rprefs.zones==='vertical')
    if (zone === null) return
    if (readerPaged.value && rprefs.zones==='toolbar') { chromeVisible.value=!chromeVisible.value; return }
    if (readerPaged.value && zone) {
      turnPage(zone)
      return
    }
    if (zone === 0) chromeVisible.value = !chromeVisible.value
  }
  function beginSwipe(event: TouchEvent) {
    touch = null
    if (showSet.value || showToc.value || event.touches.length !== 1 ||
        (window.visualViewport?.scale ?? 1) > 1 ||
        (event.target as Element).closest('a,button,input,select,textarea,[role="button"]')) return
    const t = event.touches[0]
    if (t.clientX >= 24 && t.clientX <= innerWidth - 24)
      touch = {x:t.clientX, y:t.clientY, at:event.timeStamp}
  }
  function finishSwipe(event: TouchEvent) {
    const start = touch
    touch = null
    if (!start || event.touches.length || !event.changedTouches.length) return
    const t = event.changedTouches[0]
    const dx = t.clientX - start.x
    const dy = t.clientY - start.y
    if (Math.hypot(dx, dy) > 12) ignoreClickUntil = event.timeStamp + 400
    if (!readerPaged.value || showSet.value || showToc.value ||
        (window.visualViewport?.scale ?? 1) > 1 || window.getSelection()?.isCollapsed === false) return
    const step = swipeStep(dx, dy, event.timeStamp - start.at, innerWidth, false)
    if (step) {
      if (event.cancelable) event.preventDefault()
      else ignoreClickUntil = event.timeStamp + 350
      turnPage(step)
    }
  }

  function turnPage(dir: number) {
    if (!pageBox.value || !html.value) return false
    const { index, total } = pageMetrics(pageBox.value)
    if (index + dir < 0 || index + dir >= total) return stepChapter(dir, dir < 0)
    jumpPage(index + dir + 1,true)
    return true
  }

  function readerKey(event: KeyboardEvent) {
    if (switching.value || nav.cleaning.value || nav.annotating.value) return
    if (stage.value !== 'reader' || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    if (event.key === 'Escape') {
      if (showSet.value || showToc.value) {
        event.preventDefault()
        showSet.value = false
        showToc.value = false
      }
      return
    }
    if (showSet.value || showToc.value || !readerPaged.value || !html.value || (event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable]'))) return
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      turnPage(event.key === 'ArrowLeft' ? -1 : 1)
    }
  }

  // 横竖屏切换、设置面板锁定滚动条都会改变分栏宽度。
  watch(pageBox, (box, _, cleanup) => {
    if (!box || typeof ResizeObserver === 'undefined') return
    let width = box.clientWidth
    let height = box.clientHeight
    const observer = new ResizeObserver(() => {
      if (width === box.clientWidth && height === box.clientHeight) return
      width = box.clientWidth
      height = box.clientHeight
      if (pageBox.value !== box || !activeKey.value || !width || switching.value) return
      // Mobile font/layout settling can change the height after a chapter
      // has been restored. Keep the ratio instead of retaining stale pixels.
      if (!readerPaged.value) {
        if (!stream.enabled.value && readRatio.value > 0) restorePosition(readRatio.value,lastParagraph)
        return
      }
      const ratio = (pageNumber.value - 1) / Math.max(1, pageTotal.value - 1)
      restorePosition(ratio,lastParagraph)
      updateReading()
    })
    observer.observe(box)
    cleanup(() => observer.disconnect())
  })

  function visibilityChanged() {
    if (document.hidden) recordPosition()
    else updateReading()
  }

  onMounted(() => {
    window.addEventListener('pagehide', recordPosition, true)
    document.addEventListener('visibilitychange', visibilityChanged, true)
    window.addEventListener('keydown', readerKey)
  })
  onBeforeUnmount(() => {
    clearTimeout(scrollTimer)
    recordPosition()
    window.removeEventListener('pagehide', recordPosition, true)
    document.removeEventListener('visibilitychange', visibilityChanged, true)
    window.removeEventListener('keydown', readerKey)
  })

  watch(() => [rprefs.pages, rprefs.size, rprefs.serif, rprefs.lh, rprefs.spacing, rprefs.margin, rprefs.indent, rprefs.continuous] as const, async (_, [wasPaged]) => {
    const box=pageBox.value
    const chapter=curChapter.value
    if (!box || stage.value!=='reader' || !html.value) return
    const oldSection=stream.section()
    const oldBody=oldSection?.querySelector<HTMLElement>('.prose') || box
    const ratio=oldSection ? stream.ratio() : wasPaged ? pageMetrics(box).ratio :
      bounded(scrollY/Math.max(1,document.documentElement.scrollHeight-innerHeight))
    const point=paragraphAt(oldBody,wasPaged)
    await nextTick()
    if (stage.value!=='reader' || curChapter.value!==chapter) return
    restorePosition(ratio)
    const body=stream.content()
    if (ratio>0 && ratio<1 && body && point!==undefined) goToParagraph(body,point,readerPaged.value)
    updateReading()
    stream.nearEdge(false)
  })

  function onScroll() {
    if (stage.value !== 'reader' || readerPaged.value || switching.value) return
    const up=scrollY<lastScroll
    lastScroll=scrollY
    stream.syncVisible()
    stream.nearEdge(up)
    queuePosition()
    if (pageBox.value) readRatio.value=position(pageBox.value,false)
    showTop.value=scrollY>innerHeight
  }

  const progressPct = computed(() => {
    if (readerPaged.value) return pageTotal.value > 0 ? Math.min(100, (pageNumber.value / pageTotal.value) * 100) : 0
    return Math.min(100, Math.max(0, readRatio.value * 100))
  })

  /** 模板里不能直接写 scrollTo：Vue 3 会编译成 _ctx.scrollTo，组件上没有就抛错 */
  function scrollTop() {
    if (stream.enabled.value) stream.seek(0)
    else window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function capturePosition() {
    const box = pageBox.value
    return box ? position(box,readerPaged.value) : 0
  }

  function resetPosition() {
    clearTimeout(scrollTimer)
    scrollTimer=undefined
    lastParagraph=undefined
    prepared = ''
    recordPosition()
    activeKey.value = ''
    readRatio.value = 0
  }

  function cancelSwipe() {
    touch = null
  }

  onMounted(() => addEventListener('scroll', onScroll, { passive: true }))
  onBeforeUnmount(() => removeEventListener('scroll', onScroll))

  const playback=useBookPlayback(nav,prefs,session,readerPaged,()=>turnPage(1),
    ()=>!stream.enabled.value || stream.nextFailed.value || (!stream.next.value && !stream.loading.value))
  watch(stage,(value)=>{
    if (value!=='reader') { clearTimeout(scrollTimer); scrollTimer=undefined; touch=null }
  })
  return {
    playback, savedParagraph, seek: (pct:number)=>{cancelTurn();restorePosition(bounded(pct/100));updateReading()}, readRatio,
    isImageReader, readerPaged, pageNumber, pageTotal, showTop, progressPct, recordPosition,
    restorePosition, updateReading, queuePosition, jumpPage, bookTap, beginSwipe, finishSwipe,
    cancelSwipe, scrollTop, resetPosition, capturePosition,
  }
}

export type BookLayout = ReturnType<typeof useBookLayout>
