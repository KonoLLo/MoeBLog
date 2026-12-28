import { computed, onBeforeUnmount, onMounted, ref, watch, type ComputedRef } from 'vue'
import type { BookNavigation } from './useBookNavigation'
import type { BookPreferences } from './useBookPreferences'
import type { BookReaderState } from './useBookReaderState'

export function useBookPlayback(nav: BookNavigation, prefs: BookPreferences, session: BookReaderState,
  paged: ComputedRef<boolean>, turn: () => boolean, atEnd: () => boolean) {
  const auto = ref(false)
  const foreground = ref(!document.hidden)
  const wakeAvailable = 'wakeLock' in navigator
  const wakeError = ref('')
  const readable = computed(()=>nav.stage.value==='reader' && !!session.html.value)
  const playing = computed(()=>auto.value && foreground.value && readable.value &&
    !nav.showSet.value && !nav.showToc.value && !nav.switching.value && !nav.cleaning.value && !nav.annotating.value)
  watch(()=>nav.stage.value, stage=>{if (stage!=='reader') auto.value=false},{flush:'sync'})
  watch([playing,paged,()=>prefs.rprefs.speed,()=>prefs.rprefs.seconds], ([go,pages,speed,seconds],_,cleanup)=>{
    if (!go) return
    if (pages) {
      const timer=window.setInterval(()=>{ if (!turn()) auto.value=false },Math.max(2,seconds)*1000)
      cleanup(()=>clearInterval(timer))
      return
    }
    let frame=0, last=0, remainder=0
    function tick(time:number) {
      remainder+=last ? Math.min(100,time-last)*speed/1000 : 0
      last=time
      const pixels=Math.floor(remainder)
      if (pixels) {
        remainder-=pixels
        window.scrollBy({top:pixels,behavior:'instant'})
        if (scrollY+innerHeight>=document.documentElement.scrollHeight-1 && atEnd()) {
          auto.value=false
          return
        }
      }
      frame=requestAnimationFrame(tick)
    }
    frame=requestAnimationFrame(tick)
    cleanup(()=>cancelAnimationFrame(frame))
  })
  watch(()=>wakeAvailable && prefs.rprefs.wake && nav.stage.value==='reader' && foreground.value,
    async (want,_,cleanup)=>{
      let cancelled=false
      let token: WakeLockSentinel | undefined
      cleanup(()=>{cancelled=true;void token?.release().catch(()=>{})})
      wakeError.value=''
      if (!want) return
      try {
        token=await navigator.wakeLock.request('screen')
        if (cancelled) await token.release()
        else token.addEventListener('release',()=>{if (!cancelled) wakeError.value='设备已释放常亮，可重新开启'}, {once:true})
      } catch { if (!cancelled) wakeError.value='设备暂不允许常亮' }
    },{immediate:true,flush:'sync'})
  const visibility=()=>{foreground.value=!document.hidden}
  const hide=()=>{foreground.value=false}
  onMounted(()=>{
    document.addEventListener('visibilitychange',visibility)
    window.addEventListener('pagehide',hide)
    window.addEventListener('pageshow',visibility)
  })
  onBeforeUnmount(()=>{
    document.removeEventListener('visibilitychange',visibility)
    window.removeEventListener('pagehide',hide)
    window.removeEventListener('pageshow',visibility)
  })
  return {auto,wakeAvailable,wakeError}
}
