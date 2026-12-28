import { computed, reactive, ref, watch, watchEffect } from 'vue'
import type { BookNavigation } from './useBookNavigation'

const RSET_KEY = 'moehub_read_prefs'

const R_SIZES = [14, 16, 17, 19, 22]
const R_LHS = [1.6, 1.8, 1.9, 2.1, 2.4]
const R_BGS: { id: string; color: string; name: string }[] = [
  { id: 'paper', color: '#f6f1e4', name: '纸色' },
  { id: 'green', color: '#dfeadb', name: '护眼' },
  { id: 'gray', color: '#d9dde2', name: '灰调' },
  { id: 'night', color: '#1a1c20', name: '夜间' },
]

const DEFAULT_PREFS = { pages:false,serif:false,spacing:1.2,size: 17, lh: 1.9, bg: 'paper', lightBg: 'paper',
  continuous:false, margin:0, indent:-1, dim:0, zones:'horizontal', animate:false, wake:false, speed:36, seconds:8 }

// 阅读偏好与整页背景。布局变化后的段落定位由阅读器布局模块处理。
export function useBookPreferences(nav: BookNavigation, bookKey: () => string) {
  const { stage } = nav

  const rprefs = reactive({ ...DEFAULT_PREFS })

  /** 整页底色（含滚动条轨道）跟着所选背景走，否则会露出 reader.css 的默认深色 */
  watchEffect(() => {
    if (stage.value !== 'reader') {
      document.body.style.removeProperty('--reader-bg')
      document.body.style.removeProperty('--reader-scheme')
      return
    }
    const c = R_BGS.find((b) => b.id === rprefs.bg)
    document.body.style.setProperty('--reader-bg', c?.color ?? '#f6f1e4')
    document.body.style.setProperty('--reader-scheme', rprefs.bg === 'night' ? 'dark' : 'light')
  })

  const perBook = ref(false)
  const scopedKey = () => RSET_KEY+'.book.'+bookKey()
  function loadPrefs() {
    perBook.value=false
    Object.assign(rprefs,DEFAULT_PREFS)
    try {
      const scoped = bookKey() && localStorage.getItem(scopedKey())
      perBook.value = !!scoped
      const raw=JSON.parse(scoped || localStorage.getItem(RSET_KEY) || '{}')
      if (!raw || Array.isArray(raw) || typeof raw!=='object') return
      for (const key of ['pages','serif','continuous','animate','wake'] as const)
        if (typeof raw[key]==='boolean') rprefs[key]=raw[key]
      for (const key of ['bg','lightBg'] as const)
        if (R_BGS.some(bg=>bg.id===raw[key])) rprefs[key]=raw[key]
      if (R_SIZES.includes(raw.size)) rprefs.size=raw.size
      if (R_LHS.includes(raw.lh)) rprefs.lh=raw.lh
      if (['horizontal','vertical','toolbar'].includes(raw.zones)) rprefs.zones=raw.zones
      const bounds={spacing:[0,2],margin:[0,72],indent:[-1,4],dim:[0,65],speed:[12,120],seconds:[2,45]} as const
      for (const key of Object.keys(bounds) as (keyof typeof bounds)[]) {
        const n=raw[key], [min,max]=bounds[key]
        if (Number.isFinite(n) && n>=min && n<=max) rprefs[key]=n
      }
    } catch {
      /* 用默认值 */
    }
    if (!R_BGS.some((b) => b.id === rprefs.bg)) rprefs.bg = 'paper'
    if (!R_BGS.some((b) => b.id === rprefs.lightBg) || rprefs.lightBg === 'night')
      rprefs.lightBg = rprefs.bg === 'night' ? 'paper' : rprefs.bg
  }
  watch(bookKey, loadPrefs)
  function toggleScope() {
    if (!bookKey()) return
    if (perBook.value) {
      try { localStorage.removeItem(scopedKey()) } catch { /* browser storage unavailable */ }
      loadPrefs()
    } else {
      perBook.value=true
      savePrefs()
    }
  }
  function savePrefs() {
    try { localStorage.setItem(perBook.value ? scopedKey() : RSET_KEY, JSON.stringify(rprefs)) } catch { /* 仅本次生效 */ }
  }

  const sizeIdx = computed(() => R_SIZES.indexOf(rprefs.size))

  function stepSize(delta: number) {
    const i = sizeIdx.value + delta
    if (i < 0 || i >= R_SIZES.length) return
    rprefs.size = R_SIZES[i]
    savePrefs()
  }

  function resetPrefs() {
    Object.assign(rprefs, DEFAULT_PREFS)
    savePrefs()
  }

  const isNight = computed(() => rprefs.bg === 'night')

  function setBg(id: string) {
    if (id !== 'night') rprefs.lightBg = id
    rprefs.bg = id
    savePrefs()
  }

  function toggleNight() {
    if (rprefs.bg === 'night') {
      rprefs.bg = rprefs.lightBg && rprefs.lightBg !== 'night' ? rprefs.lightBg : 'paper'
    } else {
      rprefs.lightBg = rprefs.bg
      rprefs.bg = 'night'
    }
    savePrefs()
  }

  return {
    rprefs, R_SIZES, R_LHS, R_BGS, loadPrefs, savePrefs, sizeIdx, stepSize, resetPrefs, isNight,
    setBg, toggleNight, perBook, toggleScope,
  }
}

export type BookPreferences = ReturnType<typeof useBookPreferences>
