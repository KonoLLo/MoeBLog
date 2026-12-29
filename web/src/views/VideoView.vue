<script setup lang="ts">
import { confirmDialog } from '@/lib/confirm'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  ArrowLeft,
  ArrowUpDown,
  ChevronDown,
  ChevronUp,
  Compass,
  Link2,
  Loader2,
  Maximize2,
  MoreHorizontal,
  PictureInPicture2,
  Play,
  Trash2,
  Tv,
  X,
} from 'lucide-vue-next'
import { measure, within } from '@/lib/mediaRuntime'
import { sameEdition, editionLabel } from '@/features/video/videoEdition'
import { canApplyProbe, coolingDown, episodeLabel, orderedEpisodes, matchEpisode, probeStream, qualityKey, rank, rememberQuality } from '@/features/video/videoQuality'
import { runSources } from '@/lib/mediaTasks'
import { api } from '@/lib/api'
import { useOwnerProgress } from '@/lib/ownerProgress'
import { isAbortError, RequestScope } from '@/lib/abort'
import { toast } from '@/lib/toast'
import { immersive } from '@/lib/immersive'
import { useVideoPlayer, type VideoDetail } from '@/features/video/useVideoPlayer'
import { historyKey, videoPoster, mergeHistory, readLocalHistory, sameVideoProgress, saveLocalHistory, type ProgressItem } from '@/features/video/videoHistory'
import { searchKey } from '@/features/video/videoResults'
import { aggregateSearch, loadVideoSearchScope, type GroupedVideo } from '@/features/video/videoSearch'
import { levelMap, sourceLabel, type SourceLevel, type SourceLevels } from '@/lib/sourceSearch'
import { PAGE_SIZE } from '@/lib/mediaPages'
import { BROWSE_SORTS, useVideoBrowse } from '@/features/video/useVideoBrowse'
import { useVideoFeeds, type AnimeItem } from '@/features/video/useVideoFeeds'
import MediaCard from '@/components/MediaCard.vue'
import MediaRow from '@/components/MediaRow.vue'
import PageNav from '@/components/PageNav.vue'
import BrowsePanel from '@/components/BrowsePanel.vue'
import BrowseHero from '@/components/BrowseHero.vue'
import BrowseBar from '@/components/BrowseBar.vue'
import SearchBar from '@/components/SearchBar.vue'
import MediaGrid from '@/components/MediaGrid.vue'
import RecentList from '@/features/video/RecentList.vue'
import SelectMenu from '@/components/SelectMenu.vue'

type Stage = 'home' | 'search' | 'browse' | 'play'

const stage = ref<Stage>('home')
const mountScope = new RequestScope()
const mountSignal = mountScope.next()
const searchScope = new RequestScope()
const detailScope = new RequestScope()
const q = ref('')
const searching = ref(false)
const err = ref('')
/** 分批回来的进度，用来在慢源还没返回时告诉用户「不是卡住了」 */
const searchDone = ref(0)
const searchTotal = ref(0)

/** 采集站的 id 和名字。播放记录里只有站名，续播要靠它换回 siteId */
const siteList = ref<(SourceLevel & { name: string })[]>([])
const levels = ref<SourceLevels>(new Map())
const searchedScope = ref('')
const results = ref<GroupedVideo[]>([])
const history = ref<ProgressItem[]>([])
const ownerProgress=useOwnerProgress<ProgressItem>('video')
watch([ownerProgress.mode,ownerProgress.recent],()=>{
  history.value=ownerProgress.active.value
    ? Object.values(ownerProgress.recent.value).sort((a,b)=>b.at-a.at).slice(0,20)
    : ownerProgress.mode.value === 'guest' ? readLocalHistory() : []
}, { immediate: true })

const { anime, douban, loading, loadHomeFeeds } = useVideoFeeds(mountSignal)
const {
  browseSite, browseItems, browsePage, browseHasNext, browseLoading, browseErr,
  browseSort, browseYear, browseYearOptions, browseCategory, catalogLoading, catalogNames,
  categoryNames, filteredBrowseItems, browseEmpty, pickCategory, pickBrowseSite,
  gotoBrowsePage, clearBrowseFilters, abortBrowse,
} = useVideoBrowse(mountSignal, () => { stage.value = 'browse' })

async function searchTargets(signal?: AbortSignal) {
  const scope = await loadVideoSearchScope(signal)
  if (signal?.aborted) return { ids: [] }
  levels.value = scope.levels
  searchedScope.value = '全部普通视频源'
  return { ids: scope.ids }
}

const resultPage=ref(1)
function showPage(n:number){resultPage.value=n;window.scrollTo(0,0)}

const resolvingPosters = new Set<string>()
const posters = ref(new Map<string, string>())
const posterKey = (item: ProgressItem) => JSON.stringify([item.site_name, item.video_id])
watch(ownerProgress.mode, () => {
  resolvingPosters.clear()
  posters.value.clear()
})
const historyEntries = computed(() =>
  history.value.map((it) => ({
    key: historyKey(it),
    cover: posters.value.get(posterKey(it)) || videoPoster(it.cover),
    title: it.title || it.video_id,
    sub: [it.episode, '上次到 ' + fmtPos(it.position_sec)].filter(Boolean).join(' · '),
    meta: `${pct(it)}%`,
    progress: pct(it),
  })),
)
const detail = ref<VideoDetail | null>(null)
const epIndex = ref(-1)
/** 备选源：同一时间只放最快的那个，其余留在这里 */
const alternatives = ref<{ detail: VideoDetail; latency: number }[]>([])
/** 当前这个源的响应耗时，毫秒 */
const latency = ref(0)
const picking = ref(false)
const pendingFailure = ref('')
/** 首个源已上屏、但其余源还在后台测速 */
const probing = ref(false)

/** 影院模式：收起导航、放大播放器、选集和播放源收进右侧抽屉 */
const cinema = ref(false)
const drawerOpen = ref(false)
const introOpen = ref(false)
/** 备用播放源默认折叠：11 个源全展开会把右栏拉到比播放器还高 */
const altsOpen = ref(false)
/** 右栏只有一张卡：用页签在「选集 / 换源」之间切换 */
const sideTab = ref<'eps' | 'src'>('eps')
/** 选集正序/倒序；换源按延迟从快到慢或从慢到快 */
const epsDesc = ref(false)
const srcSort = ref<'asc' | 'desc'>('asc')
/** 选集子行的「更多」菜单 */
const epsMenu = ref(false)
/** 从哪里进的播放页，返回时回到对应列表 */
const playBack = ref<Stage>('home')

const epList = ref<HTMLElement>()

const curEp = computed(() => detail.value?.episodes[epIndex.value] || null)
/** 选集网格按正/倒序展示，但按钮记的是原数组下标，播放不受排序影响 */
const epEntries = computed(() => {
  const list = (detail.value?.episodes || []).map((e, i) => ({ e, i }))
  return epsDesc.value ? [...list].reverse() : list
})
/** 简介太长才折叠，短的不需要按钮 */
const introLong = computed(() => (detail.value?.content?.length || 0) > 180)

const { bufferMode, skipStart, skipEnd, stats, mode, playerBox, play, warm, currentTime, destroy, isTried, copyLink, togglePip, toggleFull } = useVideoPlayer({
  detail,
  epIndex,
  onGiveUp: giveUp,
  onProgress: recordVideo,
})

function recordVideo(item: ProgressItem, force: boolean) {
  const key = historyKey(item)
  if (ownerProgress.deferUntilChecked(key, () => recordVideo(item,force))) return
  if (ownerProgress.active.value) {
    // 暂停、隐藏和销毁可能连着触发。已有的最新进度只需催送队列，避免再次入队。
    if (sameVideoProgress(Object.values(ownerProgress.recent.value)[0], item)) {
      if (force) void ownerProgress.flush()
      return
    }
    ownerProgress.rememberRecent(key,item,force)
  } else {
    history.value=mergeHistory([item],history.value)
    saveLocalHistory(history.value)
  }
}

/** 豆瓣条目没有采集站的 vodId，只能拿片名去搜 */
function searchByName(name: string) {
  q.value = name
  search()
}

let pendingSites: Promise<void> | undefined
function loadSites() {
  return pendingSites ??= fetchSites(mountSignal).finally(() => { pendingSites = undefined })
}

async function fetchSites(signal: AbortSignal) {
  try {
    const r = await api<{ sites: (SourceLevel & { name: string })[] }>('/api/video/sites?v=2', { signal })
    if (!signal?.aborted) {
      siteList.value=r.sites||[]
      levels.value=levelMap(siteList.value)
      if (browseSite.value !== 'all' && !siteList.value.some(s => s.id === browseSite.value)) browseSite.value = 'all'
    }
  } catch {
    if (!signal?.aborted) siteList.value = []
  }
}

let searchSeq = 0

async function search() {
  const kw = q.value.trim()
  if (!kw) return
  const seq = ++searchSeq
  const signal = searchScope.next()
  searching.value = true
  stage.value = 'search'
  err.value = ''
  resultPage.value=1
  results.value = []
  searchDone.value = 0
  searchTotal.value = 0

  try {
    const { ids } = await searchTargets(signal)
    if (seq !== searchSeq || signal.aborted) return
    if (!ids.length) {
      err.value = levels.value.size ? '没有可参与搜索的普通视频源。' : '还没有启用任何采集站，去后台「视频源」里添加'
      return
    }

    await aggregateSearch(
      kw,
      ids,
      (merged, done, total) => {
        if (seq !== searchSeq || signal.aborted) return
        results.value = merged
        searchDone.value = done
        searchTotal.value = total
        // 第一批回来就撤骨架屏：剩下的源在下面那行进度里补
        if (merged.length || done === total) searching.value = false
      },
      signal,
    )
    if (seq !== searchSeq || signal.aborted) return
    if (!results.value.length) err.value = '没搜到，换个片名试试'
  } catch (e) {
    if (isAbortError(e) || signal.aborted) return
    if (seq === searchSeq) err.value = e instanceof Error ? e.message : '搜索失败'
  } finally {
    if (seq === searchSeq) searching.value = false
  }
}

/** 已经拿到详情的全部源。播放源列表由它派生，所以后台补回来会自动上榜 */
let chosenEdition: VideoDetail | null = null
function compatible(target: VideoDetail) {
  const current = detail.value
  return !!current && sameEdition(current, target) && (!chosenEdition || sameEdition(chosenEdition, target))
}
let probed: { detail: VideoDetail; latency: number }[] = []

/** 当前源之外的都算备用，按耗时排序 */
type Choice = (typeof probed)[number]
const score = (x: Choice) => rank(qualityKey(x.detail), x.latency, x.detail.episodes[0]?.direct ?? '')
const measuring = ref(false)
const speedNote = ref('')
let speedScope = new RequestScope()
async function checkSpeed() {
  const signal = speedScope.next()
  measuring.value = true
  speedNote.value = ''
  const initial = detail.value
  const candidates = [initial, ...alternatives.value.filter(a => compatible(a.detail))
    .sort((a, b) => score(a) - score(b)).map(a => a.detail)]
    .filter((d): d is VideoDetail => !!d).slice(0, 2)
  const passed = new Set<VideoDetail>()
  const results = await Promise.all(candidates.map(async d=>{
    const ep = d.episodes[curEp.value ? matchEpisode(d.episodes,curEp.value.name) : 0]
    const label = d.siteName+' · '+d.srcName
    if (!ep) return label+' · 无匹配集'
    try {
      const result = await within(signal, 7000, active=>probeStream(ep.direct,active))
      if (!signal.aborted) {
        passed.add(d)
        rememberQuality(qualityKey(d), { ...result, stalls: 0, failed: false, probe: true })
      }
      return label+' · '+result.ms+' ms / '+result.kbps+' kbps'
    } catch { return label+' · 无法直测' }
  }))
  if (!signal.aborted) {
    speedNote.value = results.join('　')
    measuring.value = false
    // 只在尚未选集且没有手动指定线路时应用结果，不打断播放。
    const alt = alternatives.value.find(a => passed.has(a.detail) && compatible(a.detail))
    if (initial && canApplyProbe(initial, detail.value, !!chosenEdition, epIndex.value)
      && alt && !coolingDown(alt.detail) && score(alt) < score({ detail: initial, latency: latency.value })) {
      detail.value = alt.detail
      latency.value = alt.latency
      speedNote.value += '　已优选 ' + alt.detail.siteName + ' · ' + alt.detail.srcName
    }
    syncAlternatives()
  }
}

function syncAlternatives() {
  alternatives.value = probed
    .filter(x => x.detail.siteId !== detail.value?.siteId || x.detail.line !== detail.value?.line)
    .sort((a, b) => (srcSort.value === 'asc' ? score(a) - score(b) : score(b) - score(a)))
}

watch(srcSort, syncAlternatives)

/** 选集「更多」菜单：定位当前集 / 从第一集开播 */
async function locateCurrent() {
  epsMenu.value = false
  await nextTick()
  epList.value?.querySelector('.ep.on')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
}

function playFirst() {
  epsMenu.value = false
  if (detail.value?.episodes.length) playEpisode(0)
}

function playEpisode(i: number) {
  pendingFailure.value = ''
  epsMenu.value = false
  play(i)
}

watch(sideTab, () => (epsMenu.value = false))

/**
 * 打开播放页。
 *
 * 不再等所有源到齐：11 个源全回来要十几秒，而用户点进来第一件事是想立刻看到选集。
 * 所以谁先回来谁先上屏，其余源在后台陆续补进播放源列表——先上屏的那个通常也就是
 * 响应最快的；只有在用户还没选集时遇到更快的，才换下来，避免打断已经在播的东西。
 */
let detailSeq = 0

async function openDetail(
  sources: { siteId: number; siteName: string; vodId: string }[],
  back: Stage = 'home',
  fallbackCover?: string | null,
  warmFirst = true,
) {
  pendingFailure.value = ''
  speedScope.abort()
  measuring.value = false
  speedNote.value = ''
  const seq = ++detailSeq
  const signal = detailScope.next()
  stage.value = 'play'
  playBack.value = back === 'play' ? 'home' : back
  detail.value = null
  latency.value = 0
  epIndex.value = -1
  err.value = ''
  alternatives.value = []
  altsOpen.value = false
  introOpen.value = false
  epsMenu.value = false
  sideTab.value = 'eps'
  picking.value = true
  probing.value = true
  chosenEdition = null
  probed = []
  destroy()

  await runSources(sources, signal, async (s) => {
    const t0 = performance.now()
    try {
      type Line = {name:string;episodes:{name:string;url:string}[]}
      const r = await measure('视频', s.siteId, '详情', () => within(signal, 12000, active =>
        api<{ detail:VideoDetail & {sources:Line[];proxy:string} }>(
          '/api/video/detail?compact=1&site='+s.siteId+'&id='+encodeURIComponent(s.vodId), {signal:active})))
      if (seq !== detailSeq || signal.aborted || !r.detail?.sources?.length) return
      const { sources:lines, proxy, ...meta } = r.detail
      meta.pic = videoPoster(meta.pic) || videoPoster(fallbackCover)
      const elapsed = Math.round(performance.now()-t0)
      const items = lines.map((line,index)=>({
        latency: elapsed,
        detail: {...meta, line:index, srcName:line.name, episodes:orderedEpisodes(line.episodes.map((e,i)=>({
          sourceIndex:i, name:e.name, direct:e.url, proxy:!index && !i ? proxy : '',
        })))},
      })).filter(x=>x.detail.episodes.length).sort((a,b)=>b.detail.episodes.length-a.detail.episodes.length || score(a)-score(b))
      if (!items.length) return
      probed.push(...items)
      const item = items[0]
      if (!detail.value || (epIndex.value === -1 && !chosenEdition && compatible(item.detail) && score(item)<score({detail:detail.value,latency:latency.value}))) {
        detail.value = item.detail
        latency.value = item.latency
        picking.value = false
        if (warmFirst && !coolingDown(item.detail)) warm(0)
      }
      syncAlternatives()
      if (pendingFailure.value) giveUp(pendingFailure.value)
    } catch {
      /* 单个源挂了不影响其余源继续补进来；中止时也不回写 */
    }
  })

  if (seq !== detailSeq || signal.aborted) return
  picking.value = false
  probing.value = false
  syncAlternatives()

  if (pendingFailure.value) giveUp(pendingFailure.value)
  if (!detail.value) err.value = '没有获取到可播放的剧集，请返回选择其他结果或稍后重试'
}

/** 手动换源：切过去，原来那个自动退回备用列表；正在看的那集能对上就接着播 */
async function switchSource(i: number, automatic = false) {
  const alt = alternatives.value[i]
  const current = detail.value
  if (!alt || !current) return
  const same = compatible(alt.detail)
  if (!same) {
    if (automatic) return
    const ok = await confirmDialog({
      title: '可能是不同版本',
      text: '切换至《' + alt.detail.name + '》' + editionLabel(alt.detail) + '？切换后需要重新选集，不会带入当前进度。',
      okText: '切换版本',
    })
    if (!ok || detail.value !== current || stage.value !== 'play') return
  }
  chosenEdition = same ? chosenEdition ?? current : alt.detail
  pendingFailure.value = ''
  const at = currentTime()
  const keep = same && curEp.value ? matchEpisode(alt.detail.episodes, curEp.value.name) : -1
  const hadEpisode = !!curEp.value
  destroy()
  detail.value = alt.detail
  latency.value = alt.latency
  syncAlternatives()
  if (keep < 0) {
    epIndex.value = -1
    mode.value = ''
    sideTab.value = 'eps'
    if (same && hadEpisode) toast('新源没有你正在看的这一集，请重新选集', 'info')
    return
  }
  void play(keep, at, true)
}

/**
 * 直连和代理都被源站拒掉时，按顺序退到下一个还没试过的采集站，
 * 而不是把播放器留在黑屏上只弹一句错误。
 */
function giveUp(reason: string) {
  // 用户调整列表顺序不会改变自动回退顺序。保留近期失败线路作为最后选择。
  const best = alternatives.value
    .filter(a => compatible(a.detail) && !isTried(a.detail.siteId, a.detail.line)
      && (!curEp.value || matchEpisode(a.detail.episodes, curEp.value.name) >= 0))
    .sort((a, b) => score(a) - score(b))[0]
  const next = best ? alternatives.value.indexOf(best) : -1
  if (best && coolingDown(best.detail) && probing.value) {
    pendingFailure.value = reason
    return
  }

  // 当前线路失败时，其他采集站的详情可能尚未返回。
  if (next === -1 && probing.value) {
    pendingFailure.value = reason
    return
  }
  pendingFailure.value = ''
  if (next === -1) {
    destroy()
    if (alternatives.value.some(a => !compatible(a.detail))) {
      sideTab.value = 'src'
      altsOpen.value = true
      return toast('同版本线路不可用，可手动选择其他版本', 'info')
    }
    toast('这些源都放不了这一集（' + reason + '），换一集或回列表挑别的片子', 'err')
    return
  }

  toast('这个源放不了，正在换源…', 'info')
  /** 保住 epIndex：switchSource 会带着当前集和进度在新源上重开 */
  void switchSource(next, true)
}

/** 站名匹配时去掉 emoji 和分隔符：采集站名常带前缀，旧记录里可能没带 */
const bareName = (s: string) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

function historySite(name: string) {
  return siteList.value.find(s => s.name === name) ?? siteList.value.find(s => bareName(s.name) === bareName(name))
}

// Resolve visible legacy records once per site and film. Never write progress
// when loading a poster, since that would reorder history or undo a deletion.
async function resolvePoster(key: string) {
  const item = history.value.find(row => historyKey(row) === key)
  if (!item) return
  const id = posterKey(item)
  if (resolvingPosters.has(id)) return
  resolvingPosters.add(id)
  const mode = ownerProgress.mode.value
  if (!siteList.value.length) await loadSites()
  const site = historySite(item.site_name)
  if (!site || mountSignal.aborted || ownerProgress.mode.value !== mode) return
  try {
    const query = new URLSearchParams({site:String(site.id), id:item.video_id, cover:'1'})
    const result = await within(mountSignal, 8000, signal =>
      api<{pic: string | null}>('/api/video/detail?' + query, {signal}))
    const cover = videoPoster(result.pic)
    if (cover && ownerProgress.mode.value === mode && history.value.some(row=>posterKey(row)===id)) {
      posters.value.set(id, cover)
    }
  } catch { /* Keep the play icon available when a source is offline. */ }
}

/** 继续观看：按记录里的站点和片名重新拉详情，找到那一集，从上次的位置接着播 */
async function resume(it: ProgressItem) {
  const isHome = () => stage.value === 'home'
  const before = detailSeq
  if (!siteList.value.length) await loadSites()
  if (mountSignal.aborted || before !== detailSeq || !isHome()) return
  const site = historySite(it.site_name)
  if (!site) return toast('这个源已经不在了', 'err')

  const seq = detailSeq + 1
  await openDetail([{ siteId: site.id, siteName: site.name, vodId: it.video_id }], 'home',
    posters.value.get(posterKey(it)) || it.cover, false)
  if (seq !== detailSeq || stage.value !== 'play' || !detail.value) return
  await nextTick()
  if (seq !== detailSeq || stage.value !== 'play' || !detail.value) return

  if (epIndex.value >= 0) return
  const match = [detail.value, ...alternatives.value.map(x=>x.detail)].find(
    d => compatible(d) && matchEpisode(d.episodes, it.episode) >= 0,
  )
  if (match && match !== detail.value) {
    latency.value = alternatives.value.find(x=>x.detail===match)?.latency ?? 0
    detail.value = match
    syncAlternatives()
  }
  const idx = matchEpisode(detail.value.episodes,it.episode)
  if (idx < 0) return toast('没找到这一集，可能已经下架', 'err')

  await play(idx, it.position_sec)
}

const deletingHistory = ref(false)
function resumeRecent(key: string) {
  const it = history.value.find(row => historyKey(row) === key)
  if (it && !deletingHistory.value) void resume(it)
}

async function clearHistory(key?: string) {
  const mode = ownerProgress.mode.value
  if (deletingHistory.value || mode === 'checking') return
  const item = key === undefined ? undefined : history.value.find(row => historyKey(row) === key)
  if (key !== undefined && !item) return
  const confirmed = await confirmDialog(item ? {
    title: '删除这条观看记录？',
    text: ['《' + (item.title || item.video_id) + '》',item.episode,item.site_name].filter(Boolean).join(' · '),
    okText: '删除', danger: true,
  } : {
    title: '清空全部观看记录？', text: '所有影片的续播进度都将删除。', okText: '清空全部', danger: true,
  })
  if (!confirmed || mode !== ownerProgress.mode.value || mountSignal.aborted) return
  deletingHistory.value = true
  try {
    if (ownerProgress.active.value) {
      if (!await ownerProgress.clear(key)) return
    } else {
      const next = item ? readLocalHistory().filter(row => historyKey(row) !== key) : []
      if (!saveLocalHistory(next)) throw Error('无法修改本机观看记录，请检查浏览器存储权限')
      history.value = next
    }
    toast(item ? '已删除观看记录' : '已清空观看记录', 'ok')
  } catch (e) {
    toast(e instanceof Error ? e.message : '删除失败', 'err')
  } finally {
    deletingHistory.value = false
  }
}

function backHome() {
  abortBrowse()
  searchScope.abort()
  detailScope.abort()
  speedScope.abort()
  pendingFailure.value = ''
  destroy()
  detail.value = null
  stage.value = 'home'
}

/** 从播放页返回：搜索来的回搜索页，浏览来的回浏览页，其余回首页 */
function backFromPlay() {
  detailScope.abort()
  speedScope.abort()
  pendingFailure.value = ''
  destroy()
  detail.value = null
  stage.value = playBack.value === 'search' || playBack.value === 'browse' ? playBack.value : 'home'
}

/**
 * 新番不在采集站的列表里，但采集站大概率有同一部：拿片名去聚合搜索，
 * 命中就进站内播放页。确实一部都没有才退回 Bangumi 条目页。
 */
async function openAnime(it: AnimeItem) {
  const signal = mountScope.signal
  if (signal?.aborted) return
  toast('在采集站里找这部…', 'info')
  try {
    const { ids } = await searchTargets(signal)
    const found = await aggregateSearch(it.title, ids, undefined, signal)
    if (signal?.aborted) return
    const want = searchKey(it.title)
    const hit = found.find(x => searchKey(x.name) === want)

    if (!hit?.sources?.length) {
      toast('采集站里没有这部，打开 Bangumi 条目', 'err')
      if (it.url) window.open(it.url, '_blank', 'noopener')
      return
    }
    await openDetail(hit.sources, 'home', hit.pic || it.cover)
  } catch (e) {
    if (isAbortError(e) || signal?.aborted) return
    toast(e instanceof Error ? e.message : '找播放源失败', 'err')
  }
}

function pct(it: ProgressItem) {
  return it.duration_sec ? Math.min(100, Math.round((it.position_sec / it.duration_sec) * 100)) : 0
}

function fmtPos(sec: number) {
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return m + ':' + String(s).padStart(2, '0')
}

// 影院模式借用沉浸外壳隐藏导航和头图；离开播放页或离开页面都要复位
watch(cinema, (on) => (immersive.value = on && stage.value === 'play'))
watch(stage, (s) => {
  if (s === 'home') loadHomeFeeds()
  if (s !== 'play') {
    cinema.value = false
    immersive.value = false
    detailScope.abort()
    speedScope.abort()
  }
  if (s !== 'browse') abortBrowse()
  if (s !== 'search') searchScope.abort()
})

// 当前集自动滚进可视区域，长集数列表不用手动找
watch(epIndex, async () => {
  await nextTick()
  epList.value?.querySelector('.ep.on')?.scrollIntoView({ block: 'nearest' })
})

onMounted(() => {
  // 导航栏搜索框跳过来时带着 ?q=，直接进搜索结果
  const kw = new URLSearchParams(location.search).get('q')
  if (kw) {
    q.value = kw
    search()
  } else {
    loadSites()
    loadHomeFeeds()
  }
})

onBeforeUnmount(() => {
  speedScope.abort()
  mountScope.abort()
  abortBrowse()
  searchScope.abort()
  detailScope.abort()
  immersive.value = false
})
</script>

<template>
  <!-- ===== 首页 ===== -->
  <div v-if="stage === 'home'" class="flex flex-col gap-7">
    <BrowseHero title="视频" description="默认聚合全部普通视频源。播放优先直连，被拦才走代理。">
      <template #form>
        <SearchBar v-model="q" placeholder="搜索片名…" :busy="searching" @submit="search" />
      </template>

      <template #meta>

        <div class="v-discover">
          <button class="btn btn-soft btn-sm" type="button" :disabled="!siteList.length" @click="pickBrowseSite('all')">
            <Compass class="size-4" />浏览全部视频
          </button>
          <span>不知道看什么？按采集站翻最新上架，不用搜片名。</span>
          <span v-if="!siteList.length" class="v-hint">还没有启用任何采集站</span>
        </div>
      </template>
    </BrowseHero>

    <p v-if="ownerProgress.syncError.value" role="status" class="text-sm text-err">
      {{ownerProgress.syncError.value}} <button class="btn btn-soft btn-sm" @click="ownerProgress.refresh()">重试</button>
    </p>
    <RecentList
      v-if="history.length"
      title="继续观看"
      :items="historyEntries"
      :icon="Play"
      :busy="deletingHistory"
      @select="resumeRecent"
      @remove="clearHistory"
      @need-cover="resolvePoster"
    >
      <template #action>
        <button class="btn btn-ghost btn-sm text-err" :disabled="deletingHistory" @click="clearHistory()">
          <Trash2 class="size-3.5" />清空全部
        </button>
      </template>
    </RecentList>

    <div v-if="loading && !anime.length && !douban.length" class="flex flex-col gap-7">
      <div v-for="r in 3" :key="r" class="flex flex-col gap-4">
        <div class="skel h-8 w-40"></div>
        <MediaGrid loading :skeleton="6" />
      </div>
    </div>
    <template v-else>
      <!-- 新番放送：只留今日单行 -->
      <MediaRow v-if="anime.length" title="新番放送">
        <MediaCard
          v-for="it in anime"
          :key="it.id"
          :title="it.title"
          :cover="it.cover"
          :score="it.score"
          @click="openAnime(it)"
        />
      </MediaRow>

      <!-- 豆瓣榜单：点击拿片名去采集站搜 -->
      <MediaRow v-for="sec in douban" :key="sec.title" :title="sec.title">
        <MediaCard
          v-for="it in sec.items"
          :key="it.id"
          :title="it.title"
          :cover="it.poster ? '/api/video/douban/img?url=' + encodeURIComponent(it.poster) : ''"
          :score="it.rate"
          @click="searchByName(it.title)"
        />
      </MediaRow>

      <div v-if="!anime.length && !douban.length" class="card empty">
        暂时没有取到首页内容，稍后重试
      </div>
    </template>
  </div>

  <!-- ===== 搜索结果 ===== -->
  <div v-else-if="stage === 'search'" class="flex flex-col gap-7">
    <BrowseBar back-label="返回" @back="backHome">
      <SearchBar v-model="q" placeholder="搜索片名…" :busy="searching" @submit="search" />
    </BrowseBar>

    <BrowsePanel title="搜索结果">
      <template #filters>
        <span class="text-[12.5px] text-faint">搜索「{{ q.trim() }}」· {{ searchedScope }} · 找到 {{ results.length }} 部</span>
        <span v-if="searchDone < searchTotal" class="text-[12.5px] text-faint">
          还有 {{ searchTotal - searchDone }} 批源在返回
        </span>
      </template>

      <MediaGrid
        :loading="searching"
        :error="!results.length ? err : ''"
        :empty="!results.length && !err ? '没有找到相关内容' : ''"
      >
        <MediaCard
          v-for="v in results.slice((resultPage-1)*PAGE_SIZE,resultPage*PAGE_SIZE)"
          :key="JSON.stringify([v.name,v.year])"
          :title="v.name"
          :cover="v.pic ?? ''"
          :sub="(v.year ? v.year + ' · ' : '') + (v.sources.length > 1 ? `${v.sources.length} 个源` : v.remarks ?? '')"
          :tag="v.sources.length > 1 ? `${v.sources.length} 源` : ''"
          @click="openDetail(v.sources, 'search', v.pic)"
        />
      </MediaGrid>
      <PageNav :page="resultPage" :pages="Math.ceil(results.length/PAGE_SIZE)" @change="showPage"/>
    </BrowsePanel>
  </div>

  <!-- ===== 按站点浏览 ===== -->
  <div v-else-if="stage === 'browse'" class="flex flex-col gap-7">
    <BrowseBar back-label="返回" @back="backHome">
      <span class="text-[12.5px] text-faint">第 {{ browsePage }} 页</span>
    </BrowseBar>

    <BrowsePanel title="浏览视频" category-key="video" :category="browseCategory || '全部分类'">
      <template #pills="{ close, inSheet }">
        <div class="category-group flex gap-2" role="group" aria-label="视频站点">
          <button class="chip" :aria-pressed="browseSite === 'all'" :class="{ on: browseSite === 'all' }" @click="pickBrowseSite('all')">全部站点</button>
          <button
            v-for="s in siteList"
            :key="s.id"
            class="chip"
            :class="{ on: browseSite === s.id }"
            :aria-pressed="browseSite === s.id"
            @click="pickBrowseSite(s.id)"
          >
            <span :title="sourceLabel(s.name, levels.get(s.id))">{{ sourceLabel(s.name, levels.get(s.id)) }}</span>
          </button>
        </div>
        <div v-if="inSheet" class="category-group video-categories" role="group"
          :aria-label="!catalogLoading && !catalogNames.length ? '本页分类' : '视频分类'">
          <button type="button" class="chip" :class="{ on: !browseCategory }"
            :aria-pressed="!browseCategory" @click="pickCategory(''); close()">全部分类</button>
          <span v-if="catalogLoading" class="text-[12.5px] text-faint" role="status">加载分类中…</span>
          <template v-else>
            <button v-for="name in categoryNames" :key="name" type="button"
              class="chip" :class="{ on: browseCategory === name }" :aria-pressed="browseCategory === name"
              :title="name" @click="pickCategory(name); close()"><span>{{ name }}</span></button>
          </template>
        </div>
      </template>

      <template #filters>
        <SelectMenu v-model="browseSort" :options="BROWSE_SORTS" />
        <SelectMenu v-if="browseYearOptions.length > 1" v-model="browseYear" :options="browseYearOptions" />
        <span class="text-[12.5px] text-faint">{{ filteredBrowseItems.length }} 部</span>
        <button
          v-if="browseSort !== 'default' || browseYear || browseCategory"
          class="btn btn-ghost btn-sm"
          @click="clearBrowseFilters"
        >
          清除筛选
        </button>
      </template>

      <MediaGrid :loading="browseLoading" :error="browseErr" :empty="browseEmpty">
        <MediaCard
          v-for="it in filteredBrowseItems"
          :key="it.siteId + '-' + it.vodId"
          :title="it.name"
          :cover="it.pic"
          :sub="[it.category, it.remarks || it.year].filter(Boolean).join(' · ')"
          :tag="it.siteName"
          @click="openDetail([it], 'browse', it.pic)"
        />
      </MediaGrid>

      <PageNav
        v-if="!browseLoading && (browseItems.length || browsePage > 1)"
        :page="browsePage"
        :pages="0"
        :has-next="browseHasNext"
        @change="gotoBrowsePage"
      />
    </BrowsePanel>
  </div>

  <!-- ===== 播放工作区 ===== -->
  <div v-else class="v-work" :class="{ cinema }">
    <div class="v-topbar">
      <button class="btn btn-ghost btn-sm" @click="backFromPlay"><ArrowLeft class="size-4" />返回</button>
      <h1 class="v-title">{{ detail?.name || (probing ? '加载中…' : '暂无可用线路') }}</h1>
      <span v-if="detail" class="chip">{{ detail.siteName }} · {{ detail.srcName }}</span>
      <span v-if="detail" class="text-sm text-dim">{{ editionLabel(detail) }}</span>
      <span v-if="curEp" class="chip">{{ curEp.name }}</span>
      <button class="btn btn-ghost btn-sm ml-auto" @click="cinema = !cinema">
        <Tv class="size-4" />{{ cinema ? '退出影院' : '影院模式' }}
      </button>
      <button v-if="cinema" class="btn btn-soft btn-sm" @click="drawerOpen = true">播放源 / 选集</button>
    </div>

    <div v-if="err" class="card empty">{{ err }}</div>

    <div v-if="detail || probing" class="v-grid">
      <!-- 播放器列 -->
      <div class="v-main">
        <div class="player">
          <div ref="playerBox" class="aspect-video w-full"></div>
          <div v-if="pendingFailure" class="absolute inset-0 grid place-items-center text-sm text-faint" role="status">
            正在等待其他线路…
          </div>
          <div v-else-if="!curEp" class="absolute inset-0 grid place-items-center text-[14px] text-faint">
            {{ picking ? '获取可用线路…' : '选一集开始播放' }}
          </div>
        </div>

        <!-- 播放控制：直连/代理是播放方式，采集站才是播放源 -->
        <div class="v-controls">
          <span v-if="mode" class="v-mode" :class="mode">
            {{ mode === 'direct' ? '直连播放（不消耗本站额度）' : '经代理播放' }}
          </span>
          <span v-else class="v-mode idle">未播放</span>

          <div class="v-actions">
            <button class="btn btn-soft btn-sm" @click="copyLink('direct')"><Link2 class="size-4" />直链</button>
            <button class="btn btn-soft btn-sm" @click="copyLink('proxy')"><Link2 class="size-4" />代理链接</button>
            <button class="btn btn-ghost btn-sm" @click="togglePip"><PictureInPicture2 class="size-4" />小窗</button>
            <button class="btn btn-ghost btn-sm" @click="toggleFull"><Maximize2 class="size-4" />全屏</button>
          </div>
        </div>

        <details v-if="detail" class="card p-3 text-sm">
          <summary class="cursor-pointer">播放设置与诊断 · {{ stats || '等待播放' }}</summary>
          <div class="mt-3 flex flex-wrap gap-3 items-center">
            <label>缓冲 <select v-model.number="bufferMode" class="input !w-auto">
              <option :value="0">自动</option>
              <option v-for="sec in [15,30,60,120]" :key="sec" :value="sec">{{ sec }} 秒</option>
            </select></label>
            <label>跳片头 <input v-model.number="skipStart" class="input !w-20" type="number" min="0" max="600"> 秒</label>
            <label>跳片尾 <input v-model.number="skipEnd" class="input !w-20" type="number" min="0" max="600"> 秒</label>
            <button class="btn btn-soft btn-sm" :disabled="measuring" @click="checkSpeed">{{ measuring ? '直测中…' : '直测前两条线路' }}</button>
          </div>
          <p class="v-note">直测只采样首段，选集前可自动优选同版本线路。播放失败的线路降级 5 分钟，仍可手动重试。缓冲设置下次播放生效。</p>
          <p role="status">{{ speedNote }}</p>
        </details>
        <section v-if="detail?.content" class="card v-intro">
          <h2 class="h-sec mb-3">简介</h2>
          <p :class="{ 'line-clamp-3': introLong && !introOpen }">{{ detail.content }}</p>
          <button v-if="introLong" class="v-more" @click="introOpen = !introOpen">
            {{ introOpen ? '收起' : '展开' }}
            <ChevronUp v-if="introOpen" class="size-3.5" />
            <ChevronDown v-else class="size-3.5" />
          </button>
        </section>
      </div>

      <!-- 右栏：选集 + 播放源（影院模式下收进抽屉） -->
      <aside class="v-side" :class="{ 'is-drawer': cinema, open: drawerOpen }">
        <div v-if="cinema" class="v-drawer-head">
          <b>播放源 / 选集</b>
          <button class="ico" aria-label="关闭" @click="drawerOpen = false"><X class="size-4" /></button>
        </div>

        <!-- 选集和换源合成一张卡：等宽页签 + 子行操作 + 按钮网格 -->
        <section class="card v-panel">
          <div class="v-tabs" role="tablist" aria-label="选集与换源">
            <button
              type="button"
              role="tab"
              :aria-selected="sideTab === 'eps'"
              :class="{ on: sideTab === 'eps' }"
              @click="sideTab = 'eps'"
            >
              选集
              <span class="v-tab-count">{{ detail?.episodes.length || 0 }}</span>
            </button>
            <button
              type="button"
              role="tab"
              :aria-selected="sideTab === 'src'"
              :class="{ on: sideTab === 'src' }"
              @click="sideTab = 'src'"
            >
              换源
              <span class="v-tab-count">{{ alternatives.length + (detail ? 1 : 0) }}</span>
            </button>
          </div>

          <div v-show="sideTab === 'eps'">
            <div class="v-subbar">
              <span class="v-subinfo">
                <template v-if="detail">
                  共 {{ detail.episodes.length }} 集<template v-if="curEp"> · 当前 {{ curEp.name }}</template>
                </template>
                <template v-else>选集</template>
              </span>
              <div class="v-subactions">
                <button
                  class="v-ico"
                  type="button"
                  :aria-label="epsDesc ? '改为正序' : '改为倒序'"
                  :title="epsDesc ? '当前倒序，点击改正序' : '当前正序，点击改倒序'"
                  @click="epsDesc = !epsDesc"
                >
                  <ArrowUpDown class="size-4" />
                </button>
                <div class="v-menu-wrap">
                  <button
                    class="v-ico"
                    type="button"
                    aria-label="更多选集操作"
                    :aria-expanded="epsMenu"
                    @click="epsMenu = !epsMenu"
                  >
                    <MoreHorizontal class="size-4" />
                  </button>
                  <div v-if="epsMenu" class="v-menu">
                    <button type="button" :disabled="epIndex < 0" @click="locateCurrent">定位当前集</button>
                    <button type="button" :disabled="!detail?.episodes.length" @click="playFirst">从第一集播放</button>
                  </div>
                </div>
              </div>
            </div>

            <div v-if="!detail" class="skel h-40"></div>
            <div v-else-if="!detail.episodes.length" class="empty !py-8">没有播放地址</div>
            <div v-else ref="epList" v-oscroll class="v-eps">
              <button
                v-for="{ e, i } in epEntries"
                :key="i"
                class="ep"
                :class="{ on: i === epIndex }"
                :title="e.name"
                @click="playEpisode(i)"
              >
                {{ episodeLabel(e.name, i) }}
              </button>
            </div>

            <p class="v-note">直连优先：源站允许跨域时浏览器直接请求，不经过服务器。被拦时才走代理。</p>
          </div>

          <div v-show="sideTab === 'src'">
            <div class="v-subbar">
              <span class="v-subinfo">
                <template v-if="detail">当前：{{ detail.siteName }} · {{ detail.srcName }} · 详情 {{ latency }} ms</template>
                <template v-else>播放源</template>
              </span>
              <div class="v-subactions">
                <button
                  class="v-ico"
                  type="button"
                  :aria-label="srcSort === 'asc' ? '反转推荐顺序' : '恢复推荐顺序'"
                  :title="srcSort === 'asc' ? '当前按播放质量推荐' : '当前按推荐顺序倒排'"
                  @click="srcSort = srcSort === 'asc' ? 'desc' : 'asc'"
                >
                  <ArrowUpDown class="size-4" />
                </button>
                <button
                  class="v-ico"
                  type="button"
                  aria-label="展开备用源"
                  :aria-expanded="altsOpen"
                  :disabled="!alternatives.length"
                  @click="altsOpen = !altsOpen"
                >
                  <MoreHorizontal class="size-4" />
                </button>
              </div>
            </div>

            <div v-if="picking" class="flex items-center gap-2 py-2 text-[13.5px] text-faint">
              <Loader2 class="size-4 animate-spin" />获取可用线路…
            </div>

            <template v-else-if="detail">
              <div class="src on">
                <span class="src-name">{{ detail.siteName }} · {{ detail.srcName }}</span>
                <span class="src-state">正在使用</span>
                <span class="src-ms">{{ latency }} ms</span>
              </div>

              <div v-if="altsOpen" v-oscroll class="v-alts">
                <button
                  v-for="(alt, i) in alternatives"
                  :key="JSON.stringify([alt.detail.siteId, alt.detail.vodId, alt.detail.line])"
                  class="src"
                  @click="switchSource(i)"
                >
                  <span class="src-name">
                    {{ alt.detail.siteName }} · {{ alt.detail.srcName }}
                    <small class="block whitespace-normal">{{ alt.detail.name }} · {{ editionLabel(alt.detail) }}</small>
                  </span>
                  <span class="src-state">{{ !compatible(alt.detail) ? '手选版本' : coolingDown(alt.detail) ? '近期失败' : '同版本' }}</span>
                  <span class="src-ms">详情 {{ alt.latency }} ms</span>
                </button>
              </div>

              <button
                v-if="alternatives.length"
                class="v-alts-toggle"
                :aria-expanded="altsOpen"
                @click="altsOpen = !altsOpen"
              >
                <ChevronUp v-if="altsOpen" class="size-4" />
                <ChevronDown v-else class="size-4" />
                {{ altsOpen ? '收起备用源' : '展开其余 ' + alternatives.length + ' 个备用源' }}
              </button>

              <p v-if="probing" class="v-note">其余线路还在加载，回来一个补一个…</p>
              <p v-else-if="!alternatives.length" class="v-note">只有这一个源能用</p>
            </template>

            <div v-else class="empty !py-8">还没有可用的播放源</div>
          </div>
        </section>
      </aside>
    </div>

    <!-- 影院模式：右栏收成抽屉，点遮罩关闭 -->
    <div v-if="cinema && drawerOpen" class="v-mask" @click="drawerOpen = false"></div>
  </div>
</template>

<style scoped src="../features/video/video.css"></style>

<style>
/* 网页全屏时 Artplayer 会移到 body 下，只针对本站 iOS 视频隐藏重复的原生控件。 */
video[data-inline-player="true"]:not([controls])::-webkit-media-controls {
  display: none !important;
}
video[data-inline-player="true"]:not([controls])::-webkit-media-controls-start-playback-button {
  display: none !important;
}
</style>
