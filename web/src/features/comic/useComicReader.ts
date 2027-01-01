import { CHAPTER_PAGE_SIZE } from '@/lib/mediaPages'
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { toast } from '@/lib/toast'
import { immersive } from '@/lib/immersive'
import { isAbortError } from '@/lib/abort'
import { type Chapter } from './comicWorker'
import { publicImageUrl } from '@/features/book/source/legadoAddress'
import { nearChapterEnd, spreadStart, spreadEnd, adjacentSpread, coverRetainedIndices, verticalPageFits } from './comicReading'
import { comicSpecificKey } from './comicSpecificPrefs'
import { chapterGroupPages, chapterGroupSlice, chapterLocation } from './comicChapterDirectory'
import { episodeKey, type ComicNavigation } from './navigation'
import type { ComicDetailModel } from './useComicDetail'
import type { ComicLibraryModel } from './useComicLibrary'
import type { ComicImagesModel } from './useComicImages'
import { useComicPreferences } from './useComicPreferences'
import { useComicStrip } from './useComicStrip'
import { useComicGestures } from './useComicGestures'

export function useComicReader(nav: ComicNavigation, book: ComicDetailModel, library: ComicLibraryModel, media: ComicImagesModel) {
  const { stage, err } = nav
  const { detail, episodes, curComic, directory, recentEp, chapterGroup, chapterPage, locateEpisode,
    canJumpPreview, specificEligible, detailPosition, restorePosition, pauseTags } = book
  const { ownerProgress, shelf, saveProgress } = library
  const { images, imageWorker, loadingEp, prefetchNextEp } = media
  const preferences = useComicPreferences(specificEligible)
  const { rprefs, singleCover, specificPrepared, specificKey, specificMode, applyReaderSpecific, savePrefs, immersivePageNumber } = preferences
  const curEp = ref<Chapter | null>(null)
  const chromeVisible = ref(true)
  const coverAnchor = ref<number | null>(null)
  const coverRetained = ref<number[]>([])
  function clearCoverTransition() {
    const hadTransition=coverAnchor.value !== null
    coverAnchor.value = null
    coverRetained.value = []
    // An explicit seek to the same default spread can end retention without
    // changing page.value. Reuse its real decoded readiness instead of waiting
    // for a second ready event from the very same mounted images.
    if(hadTransition && !singleCover.value && rprefs.pages===2) {
      readyPages.clear()
      for(let i=page.value;i<spreadEnd(page.value,images.value.length,2,false);i++)
        if(decodedReaderPages.has(i))readyPages.add(i)
    }
  }
  const decodedReaderPages = reactive(new Set<number>())
  const wide = reactive(new Set<number>())
  const secondHalf = ref(false)
  const split = computed(() => rprefs.pages === 1 && rprefs.splitWide && wide.has(page.value))
  const lastPage = computed(() => spreadEnd(page.value, images.value.length, rprefs.pages, singleCover.value) >= images.value.length &&
    (!split.value || secondHalf.value))
  function imageDecoded(index: number, valid: boolean, landscape: boolean, chapter: number) {
    if (chapter !== epIndex.value) return
    if (valid) {
      decodedReaderPages.add(index)
      if (landscape) wide.add(index)
      else wide.delete(index)
    } else decodedReaderPages.delete(index)
  }
  const tocOpen = ref(false)
  const tocList = ref<HTMLElement>()
  const tocGroup=ref(0)
  const tocPage=ref(1)
  const tocPages=computed(()=>chapterGroupPages(directory.value,tocGroup.value,CHAPTER_PAGE_SIZE))
  const tocIndices=computed(()=>chapterGroupSlice(directory.value,tocGroup.value,tocPage.value,CHAPTER_PAGE_SIZE))
  function selectTocGroup(group:number){
    if(group<0||group>=directory.value.groups.length||!Number.isSafeInteger(group))return
    tocGroup.value=group
    tocPage.value=1
    void nextTick(()=>{if(tocList.value)tocList.value.scrollTop=0})
  }
  function changeTocPage(page:number){
    if(!Number.isSafeInteger(page)||page<1||page>tocPages.value)return
    tocPage.value=page
    void nextTick(()=>{if(tocList.value)tocList.value.scrollTop=0})
  }
  let beforeReader = {top:0, query:'', group:0, page:1, chapters:0}
  let readerSeq = 0
  let failedStart: { fromEnd: boolean; savedPage?: number } | undefined
  function jumpPreview(index:number){
    if(!canJumpPreview.value||!Number.isSafeInteger(index)||index<0)return
    void openReader(episodes.value[0],false,false,index)
  }

  async function openReader(ep: Chapter, resume=false, fromEnd=false, previewIndex?:number, savedPage?:number,
    preparedImages?: Awaited<ReturnType<ComicImagesModel['loadImages']>>) {
    stopAuto()
    saveImagePosition()
    readingKey.value=''
    flow.reset()
    cancelResume()
    cancelSwipe()
    const ctx = curComic.value
    if (!ctx) return
    if(previewIndex!==undefined&&(!canJumpPreview.value||!Number.isSafeInteger(previewIndex)||previewIndex<0))return
    const entering = stage.value !== 'reader'||!specificPrepared.value
    if(entering)specificPrepared.value=false
    const seq = ++readerSeq
    failedStart = undefined
    const signal = media.beginEpisode()
    if (stage.value === 'detail') beforeReader = detailPosition()
    pauseTags()
    stage.value = 'reader'
    images.value = []
    curEp.value = ep
    setOpen.value = false
    tocOpen.value = false
    chromeVisible.value = true
    err.value = ''
    try {
      await ownerProgress.ready
      if(seq!==readerSeq||signal.aborted)return
      if (entering) {
        const key=await comicSpecificKey(ctx.sourceKey,ctx.comicId,specificEligible.value,specificEligible.value)
        if(seq!==readerSeq||signal.aborted)return
        applyReaderSpecific(specificEligible.value?key:null)
        specificPrepared.value=true
      }
      const [r, pipelineReady] = preparedImages ?? await media.loadImages(ctx, ep, signal)
      if (seq !== readerSeq || signal.aborted) return
      if (!r?.images?.length) throw new Error('书源未返回有效图片，请重试或切换章节。')
      if (savedPage!==undefined && (!Number.isSafeInteger(savedPage)||savedPage<0||savedPage>=r.images.length)) {
        stage.value='detail'
        restorePosition(beforeReader)
        toast('原图页码已失效，请从目录重新阅读','err')
        return
      }
      if(previewIndex!==undefined&&(pipelineReady||previewIndex>=r.images.length||!publicImageUrl(r.images[previewIndex]))){
        // Do not guess a page or trigger protected/opaque image handling from preview.
        loadingEp.value=false
        stage.value='detail'
        restorePosition(beforeReader)
        toast('此预览无法确认对应的公开正文页，请使用普通阅读入口','err')
        return
      }
      images.value = r.images
      imageWorker.value = pipelineReady
      const key=episodeKey(ctx,ep)
      const offset=savedPage ?? previewIndex ?? (resume ? shelf.positions.value[key]||0 : 0)
      page.value = spreadStart(fromEnd ? images.value.length - 1 : offset, images.value.length, rprefs.pages, singleCover.value)
      secondHalf.value = fromEnd || (resume && rprefs.pages === 1 && rprefs.splitWide && offset % 1 === 0.5)
      loadingEp.value=false
      await nextTick()
      if(seq!==readerSeq||signal.aborted)return
      const fraction = !rprefs.pages && Math.floor(offset) === page.value ? offset - page.value : 0
      readingKey.value=key
      prepared = false
      announced = ''
      positionReader(fraction)
      if (!rprefs.pages) flow.measure()
    } catch (e) {
      if (signal.aborted || seq !== readerSeq || stage.value !== 'reader') return
      if (previewIndex !== undefined) {
        loadingEp.value = false
        stage.value = 'detail'
        restorePosition(beforeReader)
        toast('无法确认此预览对应的公开正文页，请重试或使用普通阅读入口。','err')
        return
      }
      failedStart = { fromEnd, savedPage }
      err.value = !isAbortError(e) && e instanceof Error && e.message || '本话加载失败，请重试。'
    } finally {
      if (seq === readerSeq && !signal.aborted) loadingEp.value = false
    }
  }

  const originalReader = computed(() => {
    const comic = curComic.value
    const ep = String(curEp.value?.id ?? '')
    if (!comic || !/^\d+$/.test(comic.comicId) || !/^\d+$/.test(ep)) return ''
    if (comic.sourceKey === 'comicabc') return 'https://www.8comic.com/online/new-' + comic.comicId + '.html?ch=' + ep
    if (comic.sourceKey === 'bilimanga') return 'https://www.bilimanga.net/read/' + comic.comicId + '/' + ep + '.html'
    return ''
  })

  function retryEpisode() {
    if (!curEp.value || loadingEp.value || !failedStart) return
    media.discardPrefetch()
    void openReader(curEp.value, true, failedStart.fromEnd, undefined, failedStart.savedPage)
  }
  let prepared = false
  function maybePrepareNext() {
    if (flow.continuous.value || !curEp.value || document.hidden || !readingKey.value) return
    if (!nearChapterEnd(page.value, images.value.length, spreadEnd(page.value,images.value.length,rprefs.pages,singleCover.value)-page.value)) {
      if (prepared) media.discardPrefetch()
      prepared = false
      return
    }
    if (prepared) return
    if ((navigator as Navigator & {connection?:{saveData?:boolean}}).connection?.saveData) return
    prepared = true
    if (curComic.value) prefetchNextEp(curComic.value, curEp.value, episodes.value)
  }
  // 正文页收起站点导航和头图，换全屏阅读；退出阅读态就恢复
  watch(stage, (s) => {
    immersive.value = s === 'reader'
    if (s !== 'reader') {
      specificPrepared.value=false
      specificKey.value=null
      specificMode.value='global'
      flow.reset()
      media.pageCache.clear()
      media.cancelImages()
      setOpen.value = false
      tocOpen.value = false
      chromeVisible.value = true
    }
  })
  onBeforeUnmount(() => {
    immersive.value = false
    saveImagePosition()
  })
  /** 上下话按目录位置走；curEp 就是 episodes 里的那个对象 */
  const epIndex = computed(() => (curEp.value ? episodes.value.indexOf(curEp.value) : -1))

  function stepEpisode(delta: number, fromEnd=false) {
    const i = epIndex.value + delta
    if (i < 0 || i >= episodes.value.length) return
    const adjacent = flow.adjacent(delta)
    if (flow.continuous.value && adjacent?.index === i) {
      stopAuto()
      cancelResume()
      const target = strip.value?.querySelector('[data-chapter-index="' + i + '"]')
      if (target) {
        alignStrip(target, 0)
        flow.schedule()
        return
      }
    }
    void openReader(episodes.value[i], false, fromEnd)
  }

  function openToc() {
    setOpen.value = false
    const position=chapterLocation(directory.value,epIndex.value,CHAPTER_PAGE_SIZE)
    tocGroup.value=position.group
    tocPage.value=position.page
    tocOpen.value = true
    void nextTick(() => {
      const root = tocList.value
      if (!root) return
      const el = root.querySelector<HTMLElement>('[aria-current="true"]')
      if (el) root.scrollTop = Math.max(0, el.offsetTop - root.clientHeight / 2 + el.clientHeight / 2)
    })
  }
  function pickEpisode(e: Chapter) {
    tocOpen.value = false
    void openReader(e)
  }
  function openSettings() {
    if(!specificPrepared.value)return
    tocOpen.value = false
    setOpen.value = true
  }

  function backDetail() {
    saveImagePosition()
    stopAuto()
    readingKey.value=''
    flow.reset()
    cancelResume()
    cancelSwipe()
    media.cancelImages()
    readerSeq += 1
    stage.value = 'detail'
    book.descending.value = false
    locateEpisode(curEp.value)
    const sameDirectoryPage=beforeReader.group===chapterGroup.value&&beforeReader.page===chapterPage.value
    restorePosition({...beforeReader,chapters:sameDirectoryPage?beforeReader.chapters:0})
    images.value = []
    setOpen.value = false
    tocOpen.value = false
    chromeVisible.value = true
    err.value = ''
  }
  function resumeComic() {
    if (recentEp.value) openReader(recentEp.value,true)
    else toast('没有找到上次的章节，从头开始看吧', 'info')
  }

  function readFirst() {
    if (episodes.value.length) openReader(episodes.value[0])
  }

  /* ---------- 阅读器：轻量设置 ---------- */
  const WIDTHS = [
    { v: 720, name: '窄' },
    { v: 900, name: '标准' },
    { v: 1100, name: '宽' },
  ]
  const GAPS = [
    { v: 0, name: '无缝' },
    { v: 6, name: '小间距' },
    { v: 16, name: '大间距' },
  ]

  const page=ref(0)
  const readingKey=ref('')
  const auto=ref(false)
  const autoPageSeconds=ref(5)

  const strip = ref<HTMLElement | null>(null)
  let pendingOffset: {index:number; fraction:number} | null = null
  let autoFrame = 0
  let autoPageTimer:number|undefined
  let autoPageElapsed=0
  let autoPageLast=0
  let autoPageWasReady=false
  function resetAutoPageClock() {
    autoPageElapsed=0
    autoPageWasReady=false
    autoPageLast=performance.now()
  }
  function stopAuto() {
    auto.value = false
    cancelAnimationFrame(autoFrame)
    clearTimeout(autoPageTimer)
    autoPageTimer=undefined
    resetAutoPageClock()
  }
  // Auto-turn must not skip unread long, zoomed or failed images. Reuse the
  // conservative existing viewport-fit contract on every visible spread image.
  function autoVisibleSpread() {
    if(document.hidden||setOpen.value||tocOpen.value||loadingEp.value||err.value||rprefs.zoom!==100)return false
    const viewport=window.visualViewport,root=document.scrollingElement,container=strip.value?.parentElement
    if(!viewport||!root||!container||!images.value.length)return false
    const end=spreadEnd(page.value,images.value.length,rprefs.pages,singleCover.value)
    if(end<=page.value)return false
    for(let i=page.value;i<end;i++){
      const image=strip.value?.querySelector<HTMLImageElement>('[data-image-index="'+i+'"] img')
      if(!decodedReaderPages.has(i)||!image?.complete||!image.naturalWidth||!image.naturalHeight||
        !verticalPageFits({width:viewport.width,height:viewport.height,scale:viewport.scale,
          offsetLeft:viewport.offsetLeft,offsetTop:viewport.offsetTop,scrollWidth:root.scrollWidth,
          scrollHeight:root.scrollHeight,scrollLeft:root.scrollLeft,scrollTop:root.scrollTop,
          image:split.value ? image.parentElement!.getBoundingClientRect() : image.getBoundingClientRect(),
          container:container.getBoundingClientRect()}))return false
    }
    return true
  }
  function scheduleAutoPage() {
    clearTimeout(autoPageTimer)
    autoPageTimer=undefined
    resetAutoPageClock()
    // Do not wake the timer while hidden or either reader drawer is open.
    if(auto.value&&rprefs.pages&&!document.hidden&&!setOpen.value&&!tocOpen.value)
      autoPageTimer=window.setTimeout(tickAutoPage,250)
  }
  function tickAutoPage() {
    autoPageTimer=undefined
    if(!auto.value||stage.value!=='reader'||!rprefs.pages||err.value)return stopAuto()
    if(document.hidden||setOpen.value||tocOpen.value)return resetAutoPageClock()
    // Stop at the final spread. Do not use the manual cross-chapter path.
    if(!loadingEp.value && lastPage.value)return stopAuto()
    const now=performance.now(),dt=Math.max(0,Math.min(500,now-autoPageLast))
    autoPageLast=now
    if(autoVisibleSpread()){
      if(autoPageWasReady)autoPageElapsed+=dt
      autoPageWasReady=true
      const interval=autoPageSeconds.value
      if(Number.isInteger(interval)&&interval>=1&&interval<=20&&autoPageElapsed>=interval*1000){
        autoPageElapsed=0
        goPage(1,true)
        autoPageWasReady=false
        if(lastPage.value)return stopAuto()
      }
    }else {autoPageElapsed=0;autoPageWasReady=false}
    if(auto.value)autoPageTimer=window.setTimeout(tickAutoPage,250)
  }
  function toggleAuto() {
    if (auto.value) return stopAuto()
    if(rprefs.pages){
      if(stage.value!=='reader'||loadingEp.value||err.value||!images.value.length||
        lastPage.value)return
      auto.value=true
      scheduleAutoPage()
      return
    }
    pendingOffset = null
    auto.value = true
    let last = performance.now(), carry = 0
    function tick(now:number) {
      if (!auto.value || stage.value !== 'reader') return stopAuto()
      const elapsed = Math.max(0, Math.min(80, now - last))
      last = now
      if (!document.hidden && !setOpen.value && !tocOpen.value) {
        if (scrollY + innerHeight >= document.documentElement.scrollHeight - 2) {
          if (!flow.loadingNext.value) return stopAuto()
          autoFrame = requestAnimationFrame(tick)
          return
        }
        carry += elapsed * 0.05
        const pixels = Math.floor(carry)
        carry -= pixels
        if (pixels) window.scrollBy({top:pixels,behavior:'instant'})
      }
      autoFrame = requestAnimationFrame(tick)
    }
    autoFrame = requestAnimationFrame(tick)
  }

  let trailingPosition: ReturnType<typeof setTimeout> | undefined
  let lastWrite = 0
  let announced = ''
  function rememberVisible(offset: number, force: boolean) {
    const ctx = curComic.value, ep = curEp.value, key = readingKey.value
    if (!ctx || !ep || !key || stage.value !== 'reader' || document.hidden && !force) return
    if (announced !== key) {
      announced = key
      saveProgress(ctx.comicId, {
        title: detail.value?.title || ctx.comicId, sourceKey: ctx.sourceKey, comicId: ctx.comicId,
        ep: ep.title || '', epKey: key,
      })
      force = true
    }
    const now = performance.now()
    clearTimeout(trailingPosition)
    if (!force && now - lastWrite < 2500 && shelf.positions.value[key] !== offset) {
      // A short swipe may end inside the throttle window. Save its final page.
      trailingPosition = setTimeout(() => recordPosition(true), 450)
    } else if (shelf.positions.value[key] !== offset) {
      shelf.remember(key, offset)
      lastWrite = now
    }
    maybePrepareNext()
  }

  const flow = useComicStrip(strip, media, rprefs, curComic, episodes, epIndex, (block, offset, force) => {
    if (!readingKey.value || !curComic.value || pendingOffset || loadingEp.value) return
    if (block.index !== epIndex.value) {
      curEp.value = block.ep
      images.value = block.urls
      readingKey.value = episodeKey(curComic.value, block.ep)
      prepared = false
      for (const el of strip.value?.querySelectorAll<HTMLElement>('[data-chapter-index="' + block.index + '"]') ?? []) {
        if (el.querySelector('img[data-decoded]')) decodedReaderPages.add(Number(el.dataset.imageIndex))
      }
    }
    page.value = Math.floor(offset)
    rememberVisible(offset, force)
  })
  function recordPosition(force: boolean) {
    if (!readingKey.value || stage.value !== 'reader' || !images.value.length) return
    if (!rprefs.pages) return flow.measure(force)
    if (!decodedReaderPages.has(page.value)) return
    const current = strip.value?.querySelector('[data-image-index="' + page.value + '"] img[data-decoded]')
    const rect = current?.getBoundingClientRect()
    if (!rect || rect.bottom <= 0 || rect.top >= innerHeight || !rect.width || !rect.height) return
    rememberVisible(coverAnchor.value ?? (page.value + (split.value && secondHalf.value ? 0.5 : 0)), force)
  }
  function saveImagePosition() { recordPosition(true) }

  // 占位图变高也会触发 scroll，只在用户主动操作时取消恢复。
  let alignFrame = 0
  function cancelResume() {
    cancelAnimationFrame(alignFrame)
    alignFrame = 0
    pendingOffset = null
  }
  function alignStrip(el:Element, fraction:number) {
    const rect = el.getBoundingClientRect()
    window.scrollBy({top:rect.top + rect.height * fraction,behavior:'instant'})
  }
  function positionReader(fraction=0) {
    pendingOffset = null
    if (!rprefs.pages && (page.value > 0 || fraction > 0 || flow.element(0) !== strip.value?.firstElementChild)) {
      const target = flow.element(page.value)
      if (target) {
        alignStrip(target, fraction)
        if (fraction && !target.querySelector('img[data-decoded]')) pendingOffset = {index:page.value, fraction}
        flow.schedule()
        return
      }
    }
    window.scrollTo({top:0, left:0, behavior:'instant'})
  }
  function imageReady(index: number, chapter: number) {
    if (!rprefs.pages) flow.schedule()
    if (chapter !== epIndex.value) return
    if (rprefs.pages) {
      readyPages.add(index)
      void nextTick(() => recordPosition(true))
      return
    }
    const pending = pendingOffset
    if (!pending || pending.index !== index) return
    // 等上一张图的高度补偿、Vue 更新和浏览器布局全部完成，再按实际图片高度校正。
    cancelAnimationFrame(alignFrame)
    alignFrame = requestAnimationFrame(() => {
      alignFrame = 0
      if (pendingOffset !== pending) return
      pendingOffset = null
      const target = flow.element(index)
      if (target) alignStrip(target, pending.fraction)
      flow.schedule()
    })
  }

  function goPage(delta:number,automatic=false) {
    if(!automatic&&rprefs.pages&&auto.value)stopAuto()
    if (split.value && (delta > 0) !== secondHalf.value) {
      secondHalf.value = delta > 0
      positionReader()
      saveImagePosition()
      return
    }
    const next=adjacentSpread(page.value,images.value.length,rprefs.pages,delta,singleCover.value)
    if(next<0||next>=images.value.length){
      if(automatic)return stopAuto()
      return stepEpisode(delta, delta < 0)
    }
    clearCoverTransition()
    page.value=next
    secondHalf.value = delta < 0
    positionReader()
    void nextTick(() => recordPosition(true))
  }
  const seekPreview = ref<number | null>(null)
  async function seekImage(event:Event) {
    seekPreview.value = null
    stopAuto()
    clearCoverTransition()
    page.value = spreadStart(Number((event.target as HTMLInputElement).value) - 1,images.value.length,rprefs.pages,singleCover.value)
    secondHalf.value = false
    const input = event.target as HTMLInputElement
    input.value = String(page.value + 1)
    await nextTick()
    positionReader()
    saveImagePosition()
  }

  async function layout(n:number){
    if (n === rprefs.pages) return
    saveImagePosition()
    stopAuto()
    const anchor=coverAnchor.value ?? page.value
    secondHalf.value = false
    clearCoverTransition()
    page.value = spreadStart(anchor, images.value.length, n, singleCover.value)
    rprefs.pages=n
    savePrefs('pages')
    await nextTick()
    positionReader()
  }
  function toggleSingleCover() {
    if (rprefs.pages !== 2 || loadingEp.value || err.value || !images.value.length) return
    stopAuto()
    // Freeze the currently mounted, successfully decoded images through the
    // user-initiated regrouping. Their unchanged keys retain the actual img/Blob.
    // Repeated toggles use the original logical image anchor, never drift.
    const anchor = coverAnchor.value ?? page.value
    coverRetained.value = coverRetainedIndices(anchor,images.value.length,
      pages.value.filter(p=>decodedReaderPages.has(p.i)).map(p=>p.i))
    coverAnchor.value = anchor
    singleCover.value = !singleCover.value
    savePrefs('singleCover')
    page.value = spreadStart(anchor,images.value.length,rprefs.pages,singleCover.value)
  }
  function readerVisibility() {
    if(auto.value&&rprefs.pages)scheduleAutoPage()
    if (document.hidden) saveImagePosition()
    else if (stage.value === 'reader') recordPosition(true)
  }

  // 仅在正文打开时监听全局事件。切回目录和路由卸载共用清理路径。
  watch(stage, (screen, _, cleanup) => {
    if (screen !== 'reader') return
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('pagehide', saveImagePosition, true)
    document.addEventListener('visibilitychange', readerVisibility, true)
    window.addEventListener('wheel', cancelResume, { passive: true })
    window.addEventListener('touchmove', cancelResume, { passive: true })
    window.addEventListener('pointerdown', cancelResume)
    window.addEventListener('keydown', cancelResume)
    cleanup(() => {
      clearTimeout(trailingPosition)
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('pagehide', saveImagePosition, true)
      document.removeEventListener('visibilitychange', readerVisibility, true)
      window.removeEventListener('wheel', cancelResume)
      window.removeEventListener('touchmove', cancelResume)
      window.removeEventListener('pointerdown', cancelResume)
      window.removeEventListener('keydown', cancelResume)
      stopAuto()
      cancelResume()
    })
  })

  watch([images, () => rprefs.pages], () => {decodedReaderPages.clear();wide.clear();clearCoverTransition()}, { flush: 'sync' })
  const readyPages = reactive(new Set<number>())
  watch([images, page, () => rprefs.pages], () => readyPages.clear(), { flush: 'sync' })
  const pages = computed(() => {
    const count = rprefs.pages
    if (!count) return flow.rows.value
    const start = page.value
    const end = spreadEnd(start,images.value.length,count,singleCover.value)
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
    // Preserve the existing readiness gate by default. A cover regroup can reuse
    // current decoded nodes without a second ready event, so check their actual
    // decoded state only in the cover/transition modes.
    let currentReady = readyPages.size === end - start
    if (count === 2 && (singleCover.value || coverAnchor.value !== null)) {
      currentReady = end > start
      for(let i=start;i<end;i++) if(!decodedReaderPages.has(i))currentReady=false
    }
    const ahead = !rprefs.lowMemory && currentReady && !connection?.saveData && !document.hidden
    const limit = ahead ? spreadEnd(end,images.value.length,count,singleCover.value) : end
    const rows=images.value.slice(start,limit).map((url,offset)=>({url,i:start+offset,ahead:start+offset>=end,ep:curEp.value!,chapter:epIndex.value}))
    if (count !== 2 || coverAnchor.value === null) return rows
    // Only retain previously mounted/decoded, bounded neighbours; never mount
    // a missing historical image merely to keep it hidden.
    const indices=new Set(rows.map(row=>row.i))
    for(const i of coverRetained.value) {
      if(indices.has(i)||!decodedReaderPages.has(i))continue
      rows.push({url:images.value[i],i,ahead:true,ep:curEp.value!,chapter:epIndex.value})
    }
    return rows.sort((a,b)=>a.i-b.i)
  })
  const pageLabel = computed(() => {
    const len = images.value.length
    if (!len) return ''
    const start = Math.min(len, page.value + 1)
    const end=spreadEnd(page.value,len,rprefs.pages,singleCover.value)
    if (rprefs.pages === 2 && end > start) return `${start}–${end}`
    if (split.value) return String(start) + (secondHalf.value !== rprefs.rtl ? '右' : '左')
    return String(start)
  })
  const showImmersivePage = computed(() => {
    if (!immersivePageNumber.value || chromeVisible.value || loadingEp.value || err.value ||
        !images.value.length || !Number.isInteger(page.value) || page.value < 0 || page.value >= images.value.length) return false
    for(let i=page.value;i<spreadEnd(page.value,images.value.length,rprefs.pages,singleCover.value);i++)
      if(!decodedReaderPages.has(i)) return false
    return true
  })
  const progressPct = computed(() => {
    const len = images.value.length
    if (!len) return 0
    if (rprefs.pages) return Math.min(100, Math.max(0, (spreadEnd(page.value,len,rprefs.pages,singleCover.value) / len) * 100))
    return Math.min(100, Math.max(0, (page.value / Math.max(1, len - 1)) * 100))
  })
  const setOpen = ref(false)
  watch([setOpen,tocOpen,autoPageSeconds],()=>{if(auto.value&&rprefs.pages)scheduleAutoPage()},{flush:'sync'})
  watch([setOpen, tocOpen], ([settingsOpen, toc], _, cleanup) => {
    seekPreview.value = null
    if (!settingsOpen && !toc) return
    const root = document.documentElement
    const previous = root.style.overflow
    root.style.overflow = 'hidden'
    cleanup(() => { root.style.overflow = previous })
  })
  function onScroll() {
    if (stage.value === 'reader' && !rprefs.pages && readingKey.value) flow.onScroll()
  }
  watch(() => rprefs.splitWide, () => { secondHalf.value = false; stopAuto() })
  watch(() => rprefs.continuous, () => {
    media.discardPrefetch()
    prepared = false
    flow.schedule()
  })
  const { comicTap, swipeStart, swipeEnd, cancelSwipe, verticalPageActive } = useComicGestures({
    nav, preferences, page, setOpen, tocOpen, chromeVisible, loadingEp,
    strip, images, decodedReaderPages, goPage, stepEpisode,
  })

  return {
    openReader, resumeComic, readFirst, jumpPreview, preferences,
    curEp, chromeVisible, imageDecoded, flow, split, secondHalf, lastPage,
    tocOpen, tocList, tocGroup, tocPage, tocPages, tocIndices, selectTocGroup, changeTocPage,
    originalReader, retryEpisode, epIndex, stepEpisode, openToc, pickEpisode, openSettings, backDetail,
    WIDTHS, GAPS, page, auto, autoPageSeconds, strip, toggleAuto, imageReady, seekPreview, seekImage,
    layout, toggleSingleCover, pages, pageLabel, showImmersivePage, progressPct, setOpen, comicTap,
    swipeStart, swipeEnd, cancelSwipe, verticalPageActive,
  }
}
