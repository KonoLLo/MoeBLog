import { onMounted, reactive, ref } from 'vue'
import { toast } from '@/lib/toast'
import { getComicSpecific, setComicSpecific, type ComicSpecificField, type ComicSpecificValues, type ComicSpecificPatch } from '@/lib/comicSpecificPrefs'
import type { Ref } from 'vue'
/** 漫画阅读设置单独一个键，不和小说共用 moehub_read_prefs，免得两边互相覆盖 */
const PREF_KEY = 'moehub_comic_prefs'

export function useComicPreferences(specificEligible: Readonly<Ref<boolean>>) {
  // Session only: never included in the existing persisted reader preferences.
  const immersivePageNumber = ref(true)
  const tapToTurnPages = ref(true)
  const reverseTapToTurnPages = ref(false)
  const singleCover = ref(false)
  const verticalSinglePage = ref(false)
  const specificKey = ref<string|null>(null)
  const specificMode = ref<'global'|'specific'|'untilExit'>('global')
  const specificPrepared = ref(false)
  const rprefs = reactive({ pages:0,rtl:false,zoom:100,width: 900, gap: 6, autoHide: true,
    continuous:false, lowMemory:false, splitWide:false, dim:0 })
  // Keep the existing global persisted fields and session-only controls
  // separate from any explicitly chosen work-specific patch.
  const globalReader = {...rprefs,immersivePageNumber:true,tapToTurnPages:true,reverseTapToTurnPages:false,singleCover:false,verticalSinglePage:false}
  function currentReader():ComicSpecificValues {
    return {...rprefs,immersivePageNumber:immersivePageNumber.value,tapToTurnPages:tapToTurnPages.value,reverseTapToTurnPages:reverseTapToTurnPages.value,
      singleCover:singleCover.value,verticalSinglePage:verticalSinglePage.value}
  }
  function applyReaderSpecific(key:string|null) {
    let patch:ComicSpecificPatch|undefined
    specificKey.value=key
    specificMode.value='global'
    if(key){
      try { patch=getComicSpecific(localStorage,key) }
      catch { specificKey.value=null; toast('本机作品设置无法读取，已使用全局设置','err') }
    }
    if(patch!==undefined)specificMode.value='specific'
    const next={...globalReader,...patch}
    for (const field of Object.keys(rprefs) as (keyof typeof rprefs)[]) {
      Object.assign(rprefs, { [field]: next[field] })
    }
    immersivePageNumber.value=next.immersivePageNumber
    tapToTurnPages.value=next.tapToTurnPages
    reverseTapToTurnPages.value=next.reverseTapToTurnPages
    singleCover.value=next.singleCover
    verticalSinglePage.value=next.verticalSinglePage
  }
  function enableSpecific() {
    const key=specificKey.value
    if(!specificEligible.value||!key||specificMode.value!=='global')return
    try { setComicSpecific(localStorage,key,{}); specificMode.value='specific' }
    catch { toast('本机作品设置保存失败，仍使用全局设置','err') }
  }
  function clearSpecific() {
    const key=specificKey.value
    if(!specificEligible.value||!key||specificMode.value!=='specific')return
    try { setComicSpecific(localStorage,key,null); specificMode.value='untilExit' }
    catch { toast('未能清除本机作品设置，请重试','err') }
  }
  function loadPrefs() {
    try {
      const value=JSON.parse(localStorage.getItem(PREF_KEY)||'{}')
      // Preserve the existing numeric widths and all valid legacy global settings.
      if(value&&typeof value==='object'&&!Array.isArray(value)){
        for(const field of ['pages','zoom','width','gap'] as const)
          if(typeof value[field]==='number'&&Number.isFinite(value[field]))rprefs[field]=value[field]
        if (Number.isInteger(value.dim) && value.dim >= 0 && value.dim <= 75) rprefs.dim = value.dim
        for(const field of ['rtl','autoHide','continuous','lowMemory','splitWide'] as const)
          if(typeof value[field]==='boolean')rprefs[field]=value[field]
      }
    } catch { /* use defaults */ }
    Object.assign(globalReader,rprefs)
  }
  function savePrefs(field:ComicSpecificField) {
    if(!specificPrepared.value)return
    const current=currentReader()
    if(specificMode.value==='untilExit')return
    if(specificMode.value==='specific'){
      if(!specificEligible.value||!specificKey.value)return
      try { setComicSpecific(localStorage,specificKey.value!,{[field]:current[field]}) }
      catch { toast('本机作品设置未保存，仅本次阅读生效','err') }
      return
    }
    Object.assign(globalReader,{[field]:current[field]})
    if (Object.hasOwn(rprefs, field))
      try { localStorage.setItem(PREF_KEY,JSON.stringify(rprefs)) } catch { /* existing session fallback */ }
  }

  onMounted(loadPrefs)

  return {
    rprefs, specificPrepared, singleCover, verticalSinglePage, tapToTurnPages, reverseTapToTurnPages,
    immersivePageNumber, specificKey, specificMode, savePrefs, applyReaderSpecific, enableSpecific,
    clearSpecific,
  }
}

export type ComicPreferencesModel = ReturnType<typeof useComicPreferences>
