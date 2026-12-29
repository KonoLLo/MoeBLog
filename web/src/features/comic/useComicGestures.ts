import { computed, nextTick, ref, watch, type Ref } from 'vue'
import { swipeStep } from '@/features/reader/swipeStep'
import { verticalPageFits, verticalSwipeStep } from './comicReading'
import { tapZone } from '@/features/reader/readerTap'
import type { ComicNavigation } from './navigation'
import type { ComicPreferencesModel } from './useComicPreferences'

interface GestureOptions {
  nav: ComicNavigation
  preferences: ComicPreferencesModel
  page: Ref<number>
  setOpen: Ref<boolean>
  tocOpen: Ref<boolean>
  chromeVisible: Ref<boolean>
  loadingEp: Ref<boolean>
  strip: Ref<HTMLElement | null>
  images: Ref<string[]>
  decodedReaderPages: Set<number>
  goPage: (delta: number) => void
  stepEpisode: (delta: number) => void
}

export function useComicGestures(options: GestureOptions) {
  const { page, setOpen, tocOpen, chromeVisible, loadingEp, strip, images, decodedReaderPages, goPage, stepEpisode } = options
  const { stage, err } = options.nav
  const { rprefs, verticalSinglePage, tapToTurnPages, reverseTapToTurnPages } = options.preferences
  const verticalFit = ref(false)
  const verticalRequested = computed(() => verticalSinglePage.value && rprefs.pages===1 && rprefs.zoom===100 &&
    stage.value==='reader' && !loadingEp.value && !err.value && !setOpen.value && !tocOpen.value &&
    decodedReaderPages.has(page.value))
  const verticalPageActive = computed(() => verticalRequested.value && verticalFit.value)
  function measureVerticalFit() {
    if(!verticalRequested.value)return false
    const viewport=window.visualViewport, root=document.scrollingElement, container=strip.value?.parentElement
    const image=strip.value?.querySelector<HTMLImageElement>('[data-image-index="'+page.value+'"] img')
    // Require the modern viewport geometry, real decoded image and actual
    // visible page. If any measurement is unavailable, retain native scroll.
    if(!viewport||!root||!container||!image||!image.complete||!image.naturalWidth||!image.naturalHeight)return false
    return verticalPageFits({width:viewport.width,height:viewport.height,scale:viewport.scale,
      offsetLeft:viewport.offsetLeft,offsetTop:viewport.offsetTop,scrollWidth:root.scrollWidth,
      scrollHeight:root.scrollHeight,scrollLeft:root.scrollLeft,scrollTop:root.scrollTop,
      image:image.getBoundingClientRect(),container:container.getBoundingClientRect()})
  }
  function verticalGestureActive() {
    // Verify actual geometry again at input time. No gesture takes over if
    // viewport or image changed since the last observer update.
    if(!verticalPageActive.value || !strip.value?.parentElement?.classList.contains('vertical-page-fit'))return false
    const fits=measureVerticalFit()
    if(!fits)verticalFit.value=false
    return fits
  }
  watch([verticalRequested,page,images,()=>rprefs.width,strip],(_values,_old,cleanup)=>{
    // Revoke measured fit synchronously on page/size/setting changes.
    verticalFit.value=false
    if(!verticalRequested.value||typeof ResizeObserver==='undefined'||!window.visualViewport)return
    const viewport=window.visualViewport
    let live=true, frame=0
    let observer:ResizeObserver|undefined
    const schedule=()=>{
      verticalFit.value=false
      cancelAnimationFrame(frame)
      frame=requestAnimationFrame(()=>{if(live)verticalFit.value=measureVerticalFit()})
    }
    window.addEventListener('resize',schedule,{passive:true})
    window.addEventListener('scroll',schedule,{passive:true})
    viewport.addEventListener('resize',schedule,{passive:true})
    viewport.addEventListener('scroll',schedule,{passive:true})
    void nextTick(()=>{
      if(!live)return
      const container=strip.value?.parentElement
      const image=strip.value?.querySelector<HTMLImageElement>('[data-image-index="'+page.value+'"] img')
      if(!container||!image)return
      observer=new ResizeObserver(schedule)
      observer.observe(container)
      observer.observe(image)
      if(document.scrollingElement)observer.observe(document.scrollingElement)
      schedule()
    })
    cleanup(()=>{
      live=false
      cancelAnimationFrame(frame)
      observer?.disconnect()
      window.removeEventListener('resize',schedule)
      window.removeEventListener('scroll',schedule)
      viewport.removeEventListener('resize',schedule)
      viewport.removeEventListener('scroll',schedule)
      verticalFit.value=false
    })
  },{flush:'sync'})
  function comicTap(event: MouseEvent) {
    if (tocOpen.value || setOpen.value || event.timeStamp < ignoreClickUntil) return
    const vertical = verticalGestureActive()
    const zone = tapZone(event,vertical)
    if (zone === null) return
    if (rprefs.pages && zone) {
      if (rprefs.zoom !== 100) return
      if (tapToTurnPages.value) goPage(zone * (vertical ? 1 : rprefs.rtl ? -1 : 1) * (reverseTapToTurnPages.value ? -1 : 1))
      else chromeVisible.value = !chromeVisible.value
      return
    }
    if (zone === 0) chromeVisible.value = !chromeVisible.value
  }

  let swipe: {x:number; y:number; at:number; vertical:boolean; page:number} | null = null
  let ignoreClickUntil = 0
  function swipeStart(e:TouchEvent) {
    swipe = null
    if (tocOpen.value || setOpen.value || e.touches.length !== 1 ||
        (window.visualViewport?.scale ?? 1) > 1 ||
        (e.target as Element).closest('a,button,input,select,textarea,[role="button"]')) return
    const t = e.touches[0]
    if (t.clientX < 24 || t.clientX > innerWidth - 24) return
    const vertical=verticalGestureActive()
    if(vertical && (t.clientY<24 || t.clientY>(window.visualViewport?.height ?? innerHeight)-24))return
    swipe = {x:t.clientX,y:t.clientY,at:e.timeStamp,vertical,page:page.value}
  }
  function swipeEnd(e:TouchEvent) {
    const start = swipe
    swipe = null
    if (!start || e.touches.length || !e.changedTouches.length || tocOpen.value || setOpen.value) return
    const t = e.changedTouches[0]
    const dx = t.clientX - start.x
    const dy = t.clientY - start.y
    if (Math.hypot(dx, dy) > 12) ignoreClickUntil = e.timeStamp + 400
    if (!rprefs.pages || rprefs.zoom !== 100 || (window.visualViewport?.scale ?? 1) > 1) return
    if(start.vertical && (!verticalGestureActive() || start.page !== page.value))return
    const step = start.vertical
      ? verticalSwipeStep(dx,dy,e.timeStamp-start.at,window.visualViewport?.height ?? innerHeight)
      : swipeStep(dx, dy, e.timeStamp - start.at, innerWidth, rprefs.rtl)
    if (step) {
      if (e.cancelable) e.preventDefault()
      else ignoreClickUntil = e.timeStamp + 350
      goPage(step)
    }
  }
  function cancelSwipe() { swipe = null }
  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && (setOpen.value || tocOpen.value)) {
      e.preventDefault()
      setOpen.value = false
      tocOpen.value = false
      return
    }
    if (stage.value !== 'reader' || setOpen.value || tocOpen.value ||
        e.altKey || e.ctrlKey || e.metaKey || loadingEp.value) return
    if (e.target instanceof Element && e.target.closest('input,textarea,select,[contenteditable]')) return
    if (verticalGestureActive()) {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
      e.preventDefault()
      goPage(e.key === 'ArrowUp' ? -1 : 1)
      return
    }
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    const dir = e.key === 'ArrowLeft' ? -1 : 1
    e.preventDefault()
    if (rprefs.pages) goPage(dir * (rprefs.rtl ? -1 : 1))
    else stepEpisode(dir)
  }
  watch(stage, (screen, _, cleanup) => {
    if (screen !== 'reader') return
    window.addEventListener('keydown', onKey)
    cleanup(() => {
      window.removeEventListener('keydown', onKey)
      cancelSwipe()
    })
  })

  return {
    verticalPageActive, comicTap, swipeStart, swipeEnd, cancelSwipe,
  }
}
