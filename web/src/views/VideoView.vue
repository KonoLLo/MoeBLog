<script setup lang="ts">
import { confirmDialog } from '@/lib/confirm'
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  ArrowLeft,
  ArrowUpDown,
  ChevronDown,
  ChevronUp,
  Bookmark,
  BookmarkCheck,
  Loader2,
  Gauge,
  SlidersHorizontal,
  Play,
} from 'lucide-vue-next'
import { within } from '@/lib/mediaRuntime'
import { sameEdition, editionLabel } from '@/features/video/videoEdition'
import { canApplyProbe, coolingDown, orderedEpisodes, matchEpisode, probeStream, qualityKey, rank, rememberQuality, type LinePreference } from '@/features/video/videoQuality'
import { runSources } from '@/lib/mediaTasks'
import { api } from '@/lib/api'
import { useOwnerProgress } from '@/lib/ownerProgress'
import { isAbortError, RequestScope } from '@/lib/abort'
import { toast } from '@/lib/toast'
import { useVideoPlayer, type VideoDetail } from '@/features/video/useVideoPlayer'
import VideoWorkspace from '@/features/video/VideoWorkspace.vue'
import { HISTORY_KEY, readVideoSetting, writeVideoSetting, historyKey, latestVideos, withoutVideo, videoPoster, mergeHistory, readLocalHistory, sameVideoProgress, saveLocalHistory, type ProgressItem } from '@/features/video/videoHistory'
import { VideoLineQueue, type VideoSource } from '@/features/video/videoLines'
import { resumeCandidates, resumeTarget } from '@/features/video/videoResume'
import { searchKey } from '@/features/video/videoResults'
import { aggregateSearch, loadVideoSearchScope, type GroupedVideo } from '@/features/video/videoSearch'
import { levelMap, loadSearchLevels, sourceLabel, type SourceLevel, type SourceLevels } from '@/lib/sourceSearch'
import { replacementSite } from '@/features/video/videoShelfCheck'
import { PAGE_SIZE } from '@/lib/mediaPages'
import { BROWSE_SORTS, useVideoBrowse } from '@/features/video/useVideoBrowse'
import { useVideoFeeds, type AnimeItem } from '@/features/video/useVideoFeeds'
import MediaCard from '@/components/MediaCard.vue'
import MediaRow from '@/components/MediaRow.vue'
import PageNav from '@/components/PageNav.vue'
import BrowsePanel from '@/components/BrowsePanel.vue'
import BrowseBar from '@/components/BrowseBar.vue'
import VideoNav, { type VideoTab } from '@/features/video/VideoNav.vue'
import VideoSchedule from '@/features/video/VideoSchedule.vue'
import VideoSpotlight from '@/features/video/VideoSpotlight.vue'
import VideoUpdates from '@/features/video/VideoUpdates.vue'
import VideoHistoryList from '@/features/video/VideoHistoryList.vue'
import VideoDetailPanel from '@/features/video/VideoDetailPanel.vue'
import VideoShelf from '@/features/video/VideoShelf.vue'
import { useVideoShelf, type VideoShelfItem } from '@/features/video/useVideoShelf'
import type { SpotlightItem } from '@/features/video/videoSpotlight'
import { useVideoResults } from '@/features/video/useVideoResults'
import MediaGrid from '@/components/MediaGrid.vue'
import SelectMenu from '@/components/SelectMenu.vue'
import { useVideoEmby } from '@/features/emby/useVideoEmby'
import VideoSeasonTabs from '@/features/video/VideoSeasonTabs.vue'

const EmbyDetail = defineAsyncComponent(() => import('@/features/emby/EmbyDetail.vue'))
const EmbyPlayer = defineAsyncComponent(() => import('@/features/emby/EmbyPlayer.vue'))

type ListStage = VideoTab | 'search'
type Stage = ListStage | 'detail' | 'play'
const viewing = (s: Stage) => s === 'detail' || s === 'play'

const stage = ref<Stage>('home')
const mountScope = new RequestScope()
const mountSignal = mountScope.next()
const detailScope = new RequestScope()
const animeScope = new RequestScope()
const q = ref('')
const err = ref('')
const {
  keywords, keyword, removeKeyword, running, searching, searchError, remaining, failures, issues,
  resultPage, filters, options, results, clearFilters, runSearch, retrySearch, abortSearch, rememberPoster,
} = useVideoResults(map => { levels.value = map })

/** 采集站的 id 和名字。播放记录里只有站名，续播要靠它换回 siteId */
const siteList = ref<(SourceLevel & { name: string })[]>([])
const levels = ref<SourceLevels>(new Map())
const history = ref<ProgressItem[]>([])
const ownerProgress=useOwnerProgress<ProgressItem>('video')
watch([ownerProgress.mode,ownerProgress.recent],()=>{
  history.value=ownerProgress.active.value
    ? Object.values(ownerProgress.recent.value).sort((a,b)=>b.at-a.at).slice(0,20)
    : ownerProgress.mode.value === 'guest' ? readLocalHistory() : []
}, { immediate: true })

const videoShelf = useVideoShelf(ownerProgress, history, levels)
const emby = useVideoEmby(stage, ownerProgress.active)
const { client: privateClient, follows: privateFollows, playing: privatePlaying,
  seriesId: privateSeries, opened: privateOpen } = emby
const {
  anime, animeTitle, douban, loading, loadHomeFeeds, spotlight, pendingTrending, loadTrending,
  week, todaySchedule, scheduleLoading, scheduleError, loadSchedule,
} = useVideoFeeds(mountSignal)
const scheduleDay = ref(todaySchedule.value.weekday)
// 切换栏目或星期后，旧片源查询不能跳回详情、弹出外链或覆盖站点分级。
watch([stage, scheduleDay], () => animeScope.abort(), { flush: 'sync' })
const posterReady = ref(false)
const {
  browseSite, browseItems, browsePage, browseHasNext, browseLoading, browseErr,
  browseSort, browseYear, browseYearOptions, browseCategory, catalogLoading, catalogNames,
  categoryNames, filteredBrowseItems, browseEmpty, pickCategory, pickBrowseSite,
  gotoBrowsePage, clearBrowseFilters, abortBrowse,
} = useVideoBrowse(mountSignal, () => { stage.value = 'browse' })

function showPage(n:number){resultPage.value=n;window.scrollTo(0,0)}

function historyEntry(it: ProgressItem) {
  const key = historyKey(it)
  return {
    site: it.site_name,
    key,
    at: ownerProgress.recent.value[key]?.at ?? 0,
    cover: videoPoster(it.cover),
    title: it.title || it.video_id,
    sub: [it.episode, '上次到 ' + fmtPos(it.position_sec)].filter(Boolean).join(' · '),
    progress: pct(it),
  }
}
const historyEntries = computed(() => [...latestVideos(history.value).map(historyEntry), ...emby.history.value]
  .sort((a, b) => b.at - a.at))
const detail = ref<VideoDetail | null>(null)
const resumePoint = computed(() => detail.value ? videoShelf.progress(detail.value) : undefined)
watch([detail,levels,ownerProgress.mode], ([d]) => { if (d) videoShelf.observe(d) })
const epIndex = ref(-1)
type Choice = { detail: VideoDetail; latency: number }
/** 当前线路之外的可选源，按用户的线路偏好排序。 */
const alternatives = ref<Choice[]>([])
/** 当前这个源的响应耗时，毫秒 */
const latency = ref(0)
const picking = ref(false)
const pendingFailure = ref('')
/** 首个源已上屏，其余源还在读取详情。只在用户点击测速时采样分片。 */
const probing = ref(false)

const workspace = ref<InstanceType<typeof VideoWorkspace>>()
/** 备用线路在卡片内部滚动，默认可见。 */
const altsOpen = ref(true)
/** 右栏只有一张卡：用页签在「选集 / 换源」之间切换 */
const sideTab = ref<'eps' | 'src'>('eps')
const srcSort = ref<'asc' | 'desc'>('asc')
/** 从哪里进的播放页，返回时回到对应列表 */
const playBack = ref<ListStage>('home')
let viaDetail = false
let listPosition = 0
let detailPosition = 0
const similar = computed<GroupedVideo[]>(() => {
  if (playBack.value === 'search') return results.value
  if (playBack.value === 'browse') return filteredBrowseItems.value.map(it => ({
    name: it.name, pic: it.pic || null, remarks: it.remarks || null, year: it.year || null,
    category: it.category || null, sources: [it],
  }))
  return videoShelf.items.value.filter(videoShelf.canSave).map(it => ({
    name:it.name, pic:it.pic, year:it.year || null, remarks:null, category:null, sources:[it],
  }))
})

const curEp = computed(() => detail.value?.episodes[epIndex.value] || null)

const player = useVideoPlayer({
  detail,
  epIndex,
  onGiveUp: giveUp,
  onProgress: recordVideo,
})
const {
  settingsOpen, mode, playerBox, waitingForPlay, tapToPlay, failure,
  play, currentTime, currentDuration, destroy, stopWithError, retry, isTried,
} = player

// 身份改变后先停止旧播放。销毁播放器时同步发出的最后一条进度不能写入新身份。
let switchingIdentity = false
watch(ownerProgress.mode, (_, previous) => {
  if (previous === 'checking') return
  ++detailSeq
  animeScope.abort()
  if (!viewing(stage.value)) return
  switchingIdentity = true
  try {
    recovery = null
    openedResult = null
    backHome()
  } finally {
    switchingIdentity = false
  }
}, { flush: 'sync' })

function syncVideoStorage(event: StorageEvent) {
  if (event.key === 'moe.tmdb.changed') {
    void Promise.resolve(pendingSites).then(() => { if (!mountSignal.aborted) void loadSites() })
  }
  if (ownerProgress.mode.value === 'guest' && (event.key === HISTORY_KEY || event.key === null)) {
    history.value = readLocalHistory()
  }
}

function recordVideo(item: ProgressItem, force: boolean) {
  if (switchingIdentity) return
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
    history.value=mergeHistory([item],readLocalHistory())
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
    const change = readVideoSetting('moe.tmdb.changed')
    const path = '/api/video/sites?v=4' + (change && /^(?:[\da-f-]{36}|off|worker)$/.test(change) ? '&tmdb=' + change : '')
    const r = await api<{ sites: (SourceLevel & { name: string })[]; trendingEnabled?: boolean; trendingRevision?: string }>(path, { signal })
    if (!signal.aborted) {
      void loadTrending(r.trendingEnabled ? r.trendingRevision || '' : null)
      siteList.value=r.sites||[]
      levels.value=levelMap(siteList.value)
      if (browseSite.value !== 'all' && !siteList.value.some(s => s.id === browseSite.value)) browseSite.value = 'all'
    }
  } catch {
    if (!signal.aborted) siteList.value = []
  } finally {
    if (!signal.aborted) posterReady.value = true
  }
}

function chooseSpotlight(item: SpotlightItem) {
  if (item.anime) void openAnime(item.anime)
  else searchByName(item.name)
}

function visit(tab: VideoTab) {
  if (stage.value === tab) return
  if ((tab === 'browse' || tab === 'shelf') && !siteList.value.length) void loadSites()
  if (tab === 'browse') {
    if (browseItems.value.length && !browseLoading.value) stage.value = 'browse'
    else pickBrowseSite(browseSite.value)
  } else stage.value = tab
  window.scrollTo(0,0)
}

function search() {
  const query = q.value.trim()
  if (!query) return
  stage.value = 'search'
  window.scrollTo(0,0)
  void runSearch(query)
}

let chosenEdition: VideoDetail | null = null
function compatible(target: VideoDetail) {
  const current = detail.value
  return !!current && sameEdition(current, target) && (!chosenEdition || sameEdition(chosenEdition, target))
}
/** 保存所有已返回详情的源，后续结果到达时同步更新备选线路。 */
let probed: Choice[] = []

const savedPreference = readVideoSetting('video.linePreference')
const linePreference = ref<LinePreference>(savedPreference === 'quality' || savedPreference === 'smooth' ? savedPreference : 'balanced')
const score = (x: Choice) => rank(qualityKey(x.detail), x.latency, x.detail.episodes[0]?.direct ?? '', linePreference.value)
watch(linePreference, value => {
  writeVideoSetting('video.linePreference', value)
  syncAlternatives()
})
const measuring = ref(false)
const speedNote = ref('')
const speedScope = new RequestScope()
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
    .filter(x => x.detail.siteId !== detail.value?.siteId || x.detail.vodId !== detail.value?.vodId || x.detail.line !== detail.value?.line)
    .sort((a, b) => (srcSort.value === 'asc' ? score(a) - score(b) : score(b) - score(a)))
}

watch(srcSort, syncAlternatives)

function playEpisode(i: number) {
  recovery = null
  canFindOther.value = false
  pendingFailure.value = ''
  play(i)
}

let detailSeq = 0
watch(privateOpen, active => {
  if (!active) return
  ++detailSeq
  animeScope.abort()
}, { flush: 'sync' })
const lineQueue = ref(new VideoLineQueue())
let coverHint: string | null | undefined
let openedResult: GroupedVideo | null = null
let recovery: { item: ProgressItem; siteId?: number; special: boolean } | null = null
const canFindOther = ref(false)

function openResult(result: GroupedVideo) {
  const back = stage.value === 'detail' ? playBack.value : 'search'
  void openDetail(result.sources, back, result.pic)
  if (back === 'search') openedResult = result
}

async function openSaved(item: VideoShelfItem) {
  const from = stage.value
  const current = () => !mountSignal.aborted && stage.value === from && !privateOpen.value &&
    videoShelf.items.value.some(row => videoShelf.key(row) === videoShelf.key(item) && row.addedAt === item.addedAt)
  if (from !== 'home' && from !== 'shelf') return
  if (!videoShelf.canSave(item) && pendingSites) await pendingSites
  if (!current() || !videoShelf.canDisplay(item)) return
  if (videoShelf.canSave(item)) return openDetail([item], from, item.pic)

  const siteId = replacementSite(item, siteList.value, levels.value)
  if (!siteId || !/^\d{4}$/.test(item.year)) {
    const ok = await confirmDialog({ title: '重新查找片源', text: '原片源不可用，无法确定同一版本。要用普通源搜索《' +
      item.name + '》吗？原追剧记录会保留。', okText: '搜索片源' })
    if (ok && current()) searchByName(item.name)
    return
  }
  const confirmed = await confirmDialog({ title: '恢复追剧片源', text: '原站点编号已失效，找到同名普通源「' + item.siteName +
    '」。确认后会核对《' + item.name + '》的影片编号、片名和年份，匹配成功才会更新关联。', okText: '核对并恢复' })
  if (!confirmed || !current()) return
  try {
    const verified = await within(mountSignal, 6000, signal => loadSearchLevels('video', signal))
    if (!current()) return
    levels.value = verified
    if (replacementSite(item, siteList.value, verified) !== siteId) throw Error()
    await openDetail([{ ...item, siteId }], from, item.pic, true, item)
  } catch {
    if (current()) toast('暂时无法确认片源，原记录已保留', 'err')
  }
}

async function startFromDetail(index?: number) {
  const current = detail.value
  if (!current || stage.value !== 'detail') return
  const record = index === -1 ? resumePoint.value : undefined
  detailPosition = window.scrollY
  viaDetail = true
  if (index !== undefined) chosenEdition = current
  sideTab.value = index === undefined ? 'src' : 'eps'
  stage.value = 'play'
  await nextTick()
  if (current !== detail.value || !playerBox.value) return
  window.scrollTo(0,0)
  if (index === undefined) return
  if (record) {
    recovery = { item:record, siteId:current.siteId, special:levels.value.get(current.siteId) !== false }
    const signal = detailScope.signal
    if (await playRecord(record, current.siteId)) return
    if (probing.value) {
      await pendingLines
      if (signal?.aborted || detail.value !== current || !recovery || !playerBox.value) return
      if (await playRecord(record, current.siteId)) return
    }
    if (signal?.aborted || detail.value !== current || !playerBox.value || epIndex.value >= 0) return
    if (recovery && !recovery.special && record.title) return findOtherLines()
    toast('当前线路缺少上次观看的剧集，请重新选择', 'info')
    return
  }
  playEpisode(Math.max(0,index))
}

// 点进快源以后，晚到的同名结果只加入候选，不主动请求详情。
watch([results, running], () => {
  if (!viewing(stage.value) || !openedResult) return
  const first = openedResult.sources[0]
  const group = results.value.find(r => r.sources.some(s => s.siteId === first.siteId && s.vodId === first.vodId))
  if (group) lineQueue.value.add(group.sources)
  if (probing.value) return
  if (pendingFailure.value) giveUp(pendingFailure.value)
  else if (!detail.value && lineQueue.value.remaining) void loadLines()
})

async function openDetail(
  sources: VideoSource[],
  back: ListStage = 'home',
  fallbackCover?: string | null,
  showDetail = true,
  relink?: VideoShelfItem,
) {
  pendingFailure.value = ''
  speedScope.abort()
  measuring.value = false
  speedNote.value = ''
  ++detailSeq
  detailScope.next()
  openedResult = null
  recovery = null
  canFindOther.value = false
  coverHint = fallbackCover
  lineQueue.value = new VideoLineQueue()
  lineQueue.value.add(sources)
  if (!viewing(stage.value)) listPosition = window.scrollY
  viaDetail = false
  stage.value = showDetail ? 'detail' : 'play'
  playBack.value = back
  window.scrollTo(0,0)
  detail.value = null
  latency.value = 0
  epIndex.value = -1
  err.value = ''
  alternatives.value = []
  altsOpen.value = true
  workspace.value?.closePanel()
  sideTab.value = 'eps'
  picking.value = true
  probing.value = false
  chosenEdition = null
  probed = []
  destroy()
  await loadLines(relink)
}

let pendingLines: Promise<void> | undefined
function loadLines(relink?: VideoShelfItem) {
  const signal = detailScope.signal
  if (probing.value || !signal || signal.aborted) return
  return pendingLines = collectLines(signal, relink)
}

async function collectLines(signal: AbortSignal, relink?: VideoShelfItem) {
  probing.value = true
  picking.value = !detail.value
  err.value = ''
  do {
    await runSources(lineQueue.value.take(), signal, async (s) => {
      const t0 = performance.now()
      try {
        type Line = {name:string;episodes:{name:string;url:string}[]}
        const r = await within(signal, 12000, active =>
          api<{ detail:VideoDetail & {sources:Line[];proxy:string} }>(
            '/api/video/detail?compact=1&site='+s.siteId+'&id='+encodeURIComponent(s.vodId), {signal:active}))
        if (signal.aborted || !r.detail?.sources?.length) return
        const { sources:lines, proxy, ...meta } = r.detail
        const poster = videoPoster(meta.pic)
        if (poster && playBack.value === 'search') rememberPoster(s.siteId, s.vodId, poster)
        meta.pic = poster || videoPoster(coverHint)
        const elapsed = Math.round(performance.now()-t0)
        const items = lines.map((line,index)=>({
          latency: elapsed,
          detail: {...meta, line:index, srcName:line.name, episodes:orderedEpisodes(line.episodes.map((e,i)=>({
            sourceIndex:i, name:e.name, direct:e.url, proxy:!index && !i ? proxy : '',
          })))},
        })).filter(x=>x.detail.episodes.length).sort((a,b)=>b.detail.episodes.length-a.detail.episodes.length || score(a)-score(b))
        if (!items.length) return
        const item = items[0]
        if (relink) {
          if (item.detail.siteId !== s.siteId || !await videoShelf.relink(relink, item.detail) || signal.aborted) return
          toast('追剧片源已恢复', 'ok')
        }
        probed.push(...items)
        if (!detail.value || (stage.value === 'play' && epIndex.value === -1 && !chosenEdition && compatible(item.detail) && score(item)<score({detail:detail.value,latency:latency.value}))) {
          detail.value = item.detail
          latency.value = item.latency
          picking.value = false
        }
        syncAlternatives()
        if (pendingFailure.value) giveUp(pendingFailure.value)
      } catch {
        /* 单个源挂了不影响其余源继续补进来；中止时也不回写 */
      }
    })
    if (signal.aborted) return
  } while (!detail.value && lineQueue.value.remaining)

  picking.value = false
  probing.value = false
  syncAlternatives()

  if (pendingFailure.value) giveUp(pendingFailure.value)
  if (!detail.value) err.value = relink ? '未能确认同一影片或更新关联，请返回检查片源。原追剧记录不会被删除。'
    : '没有获取到可播放的剧集，请返回选择其他结果或稍后重试'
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
  if (!automatic) { recovery = null; canFindOther.value = false }
  chosenEdition = same ? chosenEdition ?? current : alt.detail
  pendingFailure.value = ''
  const at = currentTime()
  const duration = currentDuration() || (recovery && curEp.value && matchEpisode(current.episodes, recovery.item.episode) === epIndex.value
    ? recovery.item.duration_sec : 0)
  const keep = same && curEp.value ? matchEpisode(alt.detail.episodes, curEp.value.name) : -1
  const hadEpisode = !!curEp.value
  destroy(keep >= 0 || settingsOpen.value)
  detail.value = alt.detail
  latency.value = alt.latency
  syncAlternatives()
  if (keep < 0) {
    epIndex.value = -1
    mode.value = ''
    workspace.value?.showEpisodes()
    if (same && hadEpisode) toast('新源没有你正在看的这一集，请重新选集', 'info')
    return
  }
  if (!automatic) {
    settingsOpen.value = false
    workspace.value?.dismissFloating()
  }
  const across = current.siteId !== alt.detail.siteId || current.vodId !== alt.detail.vodId
  void play(keep, at, true, across && at > 0 ? duration : undefined)
}

/**
 * 直连和代理都被源站拒掉时，按顺序退到下一个还没试过的采集站，
 * 而不是把播放器留在黑屏上只弹一句错误。
 */
function giveUp(reason: string) {
  // 用户调整列表顺序不会改变自动回退顺序。保留近期失败线路作为最后选择。
  const best = alternatives.value
    .filter(a => compatible(a.detail) && !isTried(a.detail)
      && (!curEp.value || matchEpisode(a.detail.episodes, curEp.value.name) >= 0))
    .sort((a, b) => score(a) - score(b))[0]
  const next = best ? alternatives.value.indexOf(best) : -1
  if (best && coolingDown(best.detail) && probing.value) {
    pendingFailure.value = reason
    return
  }

  // 当前线路失败时，其他采集站的详情可能尚未返回。
  if (next === -1 && (probing.value || lineQueue.value.remaining || (openedResult && running.value))) {
    pendingFailure.value = reason
    if (!probing.value && lineQueue.value.remaining) void loadLines()
    return
  }
  if (next === -1 && recovery && !recovery.special && recovery.siteId && recovery.item.title) {
    pendingFailure.value = reason
    void findOtherLines()
    return
  }
  pendingFailure.value = ''
  if (next === -1) {
    if (recovery?.special && recovery.item.title) canFindOther.value = true
    stopWithError(reason)
    if (alternatives.value.some(a => !compatible(a.detail))) {
      sideTab.value = 'src'
      altsOpen.value = true
      return toast('同版本线路不可用，可手动选择其他版本', 'info')
    }
    return
  }

  toast('这个源放不了，正在换源…', 'info')
  /** 保住 epIndex：switchSource 会带着当前集和进度在新源上重开 */
  void switchSource(next, true)
}

function chooseAlternative() {
  altsOpen.value = true
  workspace.value?.openSources()
}

/** 站名匹配时去掉 emoji 和分隔符：采集站名常带前缀，旧记录里可能没带 */
const bareName = (s: string) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

function historySite(name: string) {
  return siteList.value.find(s => s.name === name) ?? siteList.value.find(s => bareName(s.name) === bareName(name))
}

async function playRecord(item: ProgressItem, originalSite?: number) {
  const seq = detailSeq
  await nextTick()
  if (seq !== detailSeq || stage.value !== 'play' || epIndex.value >= 0 || !detail.value) return false
  for (const choice of [{ detail: detail.value, latency: latency.value }, ...alternatives.value]) {
    const target = resumeTarget(item, choice.detail, originalSite)
    if (!target) continue
    detail.value = choice.detail
    latency.value = choice.latency
    chosenEdition = choice.detail
    syncAlternatives()
    void play(target.index, item.position_sec, false, target.expectedDuration)
    return true
  }
  return false
}

/** 只有原条目缺失、目标集缺失或原线路耗尽才查其他普通源。老记录无法核对版本时交给用户选集。 */
async function findOtherLines() {
  const signal = detailScope.signal
  if (!recovery || !signal || signal.aborted || probing.value) return
  const original = recovery
  const { item, siteId } = original
  const manual = canFindOther.value
  recovery = null
  canFindOther.value = false
  probing.value = true
  picking.value = !detail.value
  err.value = ''
  const failedPlayback = !!pendingFailure.value
  try {
    const { ids, version } = await loadVideoSearchScope(signal)
    if (signal.aborted) return
    if (!manual && siteId && !ids.includes(siteId)) {
      // 播放期间源可能被删除或调整分级，等用户主动选择再交给其他站点搜索。
      probing.value = picking.value = false
      recovery = { ...original, special: true }
      canFindOther.value = true
      if (pendingFailure.value) giveUp(pendingFailure.value)
      return
    }
    const found = await aggregateSearch(item.title, ids.filter(id => id !== siteId), undefined, signal, { version })
    if (signal.aborted) return
    lineQueue.value.add(resumeCandidates(item, found))
  } catch {
    if (signal.aborted) return
  }
  probing.value = false
  picking.value = false
  if (lineQueue.value.remaining) await loadLines()
  else if (pendingFailure.value) giveUp(pendingFailure.value)
  if (signal.aborted || failedPlayback || epIndex.value >= 0) return
  if (!detail.value) {
    err.value = '原源不可用，其他普通源也没有找到可播放的同名影片'
    return
  }
  if (await playRecord(item, siteId) || signal.aborted || epIndex.value >= 0) return
  if (alternatives.value.length || lineQueue.value.remaining) sideTab.value = 'src'
  toast('无法确认《' + item.title + '》' + item.episode + ' 的版本，请手动选择线路和集数', 'info')
}

async function resume(it: ProgressItem) {
  const from = stage.value
  if (from !== 'home' && from !== 'history') return
  const before = detailSeq
  if (!siteList.value.length) await loadSites()
  if (mountSignal.aborted || before !== detailSeq || stage.value !== from) return
  const site = historySite(it.site_name)
  const seq = detailSeq + 1
  const sources = site ? [{ siteId: site.id, siteName: site.name, vodId: it.video_id }] : []
  await openDetail(sources, from, it.cover, false)
  const signal = detailScope.signal
  if (!signal || signal.aborted || seq !== detailSeq || epIndex.value >= 0) return
  recovery = { item: it, siteId: site?.id, special: !site || !!site.is_special }
  if (await playRecord(it, site?.id) || signal.aborted || epIndex.value >= 0) return
  if (it.title && site && !site.is_special) return findOtherLines()
  // 已删除的站点无法核对源等级。由用户确认后才把片名交给普通源查询。
  canFindOther.value = !!it.title
  if (detail.value) toast('原源没有匹配的剧集，请手动选集', 'info')
  else err.value = '原视频源不可用'
}

const deletingHistory = ref(false)
function resumeRecent(key: string) {
  if (deletingHistory.value) return
  const record = emby.history.value.find(row => row.key === key)
  if (record) return emby.open(record.emby)
  const it = history.value.find(row => historyKey(row) === key)
  if (it) void resume(it)
}

async function clearHistory(key?: string) {
  const mode = ownerProgress.mode.value
  const client = privateClient.value
  const all = key === undefined
  if (deletingHistory.value || mode === 'checking' || (all && emby.loading.value)) return
  const record = all ? undefined : emby.history.value.find(row => row.key === key)
  const item = all ? undefined : history.value.find(row => historyKey(row) === key)
  if (!all && !record && !item) return
  const includeEmby = !!record || (all && !!client && !!emby.history.value.length)
  const confirmed = await confirmDialog(record ? {
    title: '移除 Emby 观看记录？',
    text: '将从当前 Emby 账号的「继续观看」中移除《' + record.title + '》，保留播放位置和追剧收藏。',
    okText: '移除', danger: true,
  } : item ? {
    title: '删除这部影片的观看记录？',
    text: '将删除《' + (item.title || item.video_id) + '》在「' + item.site_name + '」的全部集数进度，保留追剧收藏。',
    okText: '删除', danger: true,
  } : {
    title: '清空全部观看记录？',
    text: includeEmby
      ? '将清空普通源的观看进度，并移除当前 Emby 账号的全部「继续观看」记录。保留追剧收藏和 Emby 播放位置。'
      : '将清空所有影片的续播进度，保留追剧收藏。' + (emby.failed.value ? 'Emby 暂时不可用，无法清理其记录。' : ''),
    okText: '清空', danger: true,
  })
  if (!confirmed || mode !== ownerProgress.mode.value || mountSignal.aborted || deletingHistory.value ||
      stage.value !== 'history' || ((all || record) && client !== privateClient.value)) return
  deletingHistory.value = true
  let clearedPublic = false
  try {
    if (!record && (item || history.value.length)) {
      if (ownerProgress.active.value) {
        if (!(item ? await ownerProgress.removeVideo(item) : await ownerProgress.clear())) return
      } else {
        const next = item ? withoutVideo(readLocalHistory(), item) : []
        if (!saveLocalHistory(next)) throw Error('无法修改本机观看记录，请检查浏览器存储权限')
        history.value = next
      }
      clearedPublic = true
    }
    if (includeEmby) {
      if (mountSignal.aborted || client !== privateClient.value || !ownerProgress.active.value) return
      if (!await emby.removeHistory(record)) return
    }
    if (all && !includeEmby && emby.failed.value) toast('普通源记录已清空，Emby 暂时不可用', 'info')
    else toast(all ? '已清空观看记录' : '已删除观看记录', 'ok')
  } catch (e) {
    if (!mountSignal.aborted) toast((clearedPublic ? '普通源记录已清空。' : '') + (e instanceof Error ? e.message : '删除失败'), 'err')
  } finally {
    deletingHistory.value = false
  }
}

function backHome() {
  q.value = ''
  abortBrowse()
  abortSearch()
  detailScope.abort()
  speedScope.abort()
  pendingFailure.value = ''
  destroy()
  detail.value = null
  stage.value = 'home'
}

/** 从详情选集时保留同一份详情，返回时不重新请求线路。 */
function backFromPlay(list = false) {
  speedScope.abort()
  pendingFailure.value = ''
  destroy()
  if (stage.value === 'play' && viaDetail && detail.value && !list) {
    viaDetail = false
    epIndex.value = -1
    stage.value = 'detail'
    void nextTick(() => window.scrollTo(0, detailPosition))
    return
  }
  detailScope.abort()
  detail.value = null
  stage.value = playBack.value
  void nextTick(() => window.scrollTo(0, listPosition))
}

/** 按片名匹配站内详情，找不到片源时再打开番剧条目。 */
async function openAnime(it: AnimeItem) {
  const back = stage.value
  if (back !== 'home' && back !== 'schedule') return
  const signal = animeScope.next()
  toast('在采集站里找这部…', 'info')
  try {
    const { ids, version, levels: scopeLevels } = await loadVideoSearchScope(signal)
    if (signal.aborted) return
    levels.value = scopeLevels
    const found = await aggregateSearch(it.title, ids, undefined, signal, { version })
    if (signal.aborted) return
    const want = searchKey(it.title)
    const hit = found.find(x => searchKey(x.name) === want)

    if (!hit?.sources?.length) {
      const url = it.url?.startsWith('https://') ? it.url : null
      toast(url ? '没有找到片源，打开番剧条目' : '没有找到这部番剧的片源', 'err')
      if (url) window.open(url, '_blank', 'noopener')
      return
    }
    await openDetail(hit.sources, back, hit.pic || it.cover)
  } catch (e) {
    if (isAbortError(e) || signal.aborted) return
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

watch(stage, (s, previous) => {
  if (previous === 'search' && !viewing(s)) q.value = ''
  if (s === 'home') {
    if (!siteList.value.length) void loadSites()
    loadHomeFeeds()
  }
  if (s === 'schedule') {
    void loadSchedule()
    if (!viewing(previous)) scheduleDay.value = todaySchedule.value.weekday
  }
  if (s !== 'play') {
    if (!viewing(s)) detailScope.abort()
    speedScope.abort()
    measuring.value = false
  }
  if (s !== 'browse') abortBrowse()
  if (s !== 'search' && !(viewing(s) && playBack.value === 'search')) abortSearch()
})

onMounted(() => {
  window.addEventListener('storage', syncVideoStorage)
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
  window.removeEventListener('storage', syncVideoStorage)
  speedScope.abort()
  mountScope.abort()
  animeScope.abort()
  abortBrowse()
  abortSearch()
  detailScope.abort()
})
</script>

<template>
<div class="v-page">
  <VideoNav v-if="!privateOpen && stage !== 'detail' && stage !== 'play'" v-model="q" :stage="stage"
    :admin="ownerProgress.active.value"
    :keywords="keywords" :count="videoShelf.displayItems.value.length + emby.total.value" :updates="videoShelf.updates.value.length"
    :busy="running && q.trim() === keyword" @search="search" @remove="removeKeyword" @tab="visit" />
  <p v-if="ownerProgress.syncError.value && stage!=='play' && !privateOpen" role="status" class="mb-4 text-sm text-err">
    {{ ownerProgress.syncError.value }} <button class="btn btn-soft btn-sm" @click="ownerProgress.refresh()">重试</button>
  </p>

  <p v-if="!privateOpen && (stage === 'shelf' || stage === 'history') && emby.failed.value"
    class="mb-3 text-sm text-dim" role="alert">
    {{ emby.error.value || '暂时无法读取 Emby 记录。' }}
    <button type="button" class="btn btn-ghost btn-sm" @click="emby.retry">重试</button>
  </p>
  <KeepAlive>
    <VideoShelf v-if="stage==='shelf' && !privateOpen" :shelf="videoShelf" :emby="emby" :sites-ready="posterReady" @open="openSaved" />
  </KeepAlive>

  <div v-if="privateOpen && privateClient && privateFollows">
    <div v-if="!privatePlaying" class="flex items-center gap-3 mb-5">
      <button type="button" class="btn btn-ghost btn-sm shrink-0" @click="emby.closeSeries">
        <ArrowLeft :size="16" />{{ stage === 'home' ? '返回精选' : '返回我的追剧' }}
      </button>
      <VideoSeasonTabs v-if="emby.options.value" :options="emby.options.value" title="Emby" :active="privateSeries"
        @select="emby.switchSeason" />
    </div>
    <KeepAlive :max="1">
      <EmbyDetail v-if="privateSeries && !privatePlaying" :key="privateSeries" :item-id="privateSeries"
        :known-seasons="emby.seasonLists.value.get(privateSeries)" :grouped="!!emby.options.value"
        :client="privateClient" :follows="privateFollows" @play="emby.open" />
    </KeepAlive>
    <EmbyPlayer v-if="privatePlaying" :ref="emby.player" :item="privatePlaying" :client="privateClient"
      :follows="privateFollows" @back="emby.back" />
  </div>

  <!-- ===== 首页 ===== -->
  <div v-else-if="stage === 'home'" class="flex flex-col gap-7">
    <div class="v-featured">
      <VideoSpotlight :items="posterReady ? spotlight : []" @select="chooseSpotlight">
        <div v-if="!posterReady || loading || pendingTrending" class="skel absolute inset-0" role="status" aria-label="正在加载推荐" />
        <div v-else class="v-pick">
          <h2>发现影片</h2>
          <button class="btn btn-soft" @click="visit('browse')">浏览全部视频</button>
        </div>
      </VideoSpotlight>
      <VideoUpdates :shelf="videoShelf" :emby="emby" :sites-ready="posterReady" @open="openSaved" @shelf="visit('shelf')" @browse="visit('browse')" />
    </div>

    <div v-if="loading && !anime.length && !douban.length" class="flex flex-col gap-7">
      <div v-for="r in 3" :key="r" class="flex flex-col gap-4">
        <div class="skel h-8 w-40"></div>
        <MediaGrid loading :skeleton="6" />
      </div>
    </div>
    <template v-else>
      <!-- 新番放送：只留今日单行 -->
      <MediaRow v-if="anime.length" :title="animeTitle" more @more="visit('schedule')">
        <MediaCard kind="video"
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
        <MediaCard kind="video"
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

  <VideoSchedule v-else-if="stage === 'schedule'" v-model="scheduleDay" :week="week" :today="todaySchedule.weekday"
    :loading="scheduleLoading" :error="scheduleError" @retry="loadSchedule(true)" @open="openAnime" />

  <VideoHistoryList v-else-if="stage==='history'" :busy="deletingHistory" :items="historyEntries"
    :client="privateClient" :loading="emby.loading.value || ownerProgress.mode.value === 'checking'"
    @select="resumeRecent" @remove="clearHistory" />

  <!-- ===== 搜索结果 ===== -->
  <div v-else-if="stage === 'search'" class="flex flex-col gap-7">
    <BrowseBar back-label="返回精选" @back="backHome" />

    <BrowsePanel title="搜索结果">
      <template #filters>
        <template v-if="options.sites.length > 1">
          <SelectMenu v-if="options.years.length > 1" v-model="filters.year" :options="options.years" sr-label="年份" />
          <SelectMenu v-if="options.categories.length > 1" v-model="filters.category" :options="options.categories" sr-label="类型" />
          <SelectMenu v-model="filters.site" :options="options.sites" sr-label="来源" />
          <label class="flex items-center gap-1.5 text-sm cursor-pointer">
            <input v-model="filters.merge" type="checkbox" />合并同名
          </label>
          <button v-if="filters.year || filters.category || filters.site" class="btn btn-ghost btn-sm" @click="clearFilters">清除筛选</button>
        </template>
        <span role="status" class="text-[12.5px] text-faint">
          「{{ keyword }}」· {{ results.length }} 部<template v-if="remaining"> · 还有 {{ remaining }} 个源在搜索</template>
        </span>
      </template>

      <div v-if="issues.length" class="flex flex-wrap items-center gap-2 text-[13px] text-dim">
        <span v-if="issues.length > failures.length">{{ issues.length - failures.length }} 个源无匹配</span>
        <details v-if="failures.length">
          <summary class="cursor-pointer">{{ failures.length }} 个源搜索失败</summary>
          <div v-for="issue in failures" :key="issue.siteId" class="flex items-center gap-2">
            {{ issue.siteName || '源 ' + issue.siteId }} · {{ issue.reason === 'timeout' ? '超时' : '暂不可用' }}
            <button class="btn btn-ghost btn-sm" :disabled="running" @click="retrySearch(issue)">重试该源</button>
          </div>
        </details>
        <button v-if="failures.length" class="btn btn-soft btn-sm" :disabled="running" @click="retrySearch()">重试失败源</button>
      </div>
      <p v-if="searchError && results.length" class="text-sm text-err">{{ searchError }}</p>

      <MediaGrid
        :loading="searching"
        :error="!results.length ? searchError : ''"
        :empty="!results.length && !searchError ? (options.sites.length > 1 ? '没有符合筛选条件的影片' : failures.length ? '暂未找到影片，可重试失败源' : '没搜到，换个片名试试') : ''"
      >
        <MediaCard kind="video"
          v-for="v in results.slice((resultPage-1)*PAGE_SIZE,resultPage*PAGE_SIZE)"
          :key="JSON.stringify([v.name,v.year,v.sources[0].siteId,v.sources[0].vodId])"
          :title="v.name"
          :cover="v.pic ?? ''"
          :fallback-covers="v.fallbackPics"
          :sub="(v.year ? v.year + ' · ' : '') + (v.sources.length > 1 ? `${v.sources.length} 个源` : v.remarks ?? '')"
          :tag="v.sources.length > 1 ? `${v.sources.length} 源` : v.sources[0].siteName"
          @click="openResult(v)"
        />
      </MediaGrid>
      <PageNav :page="resultPage" :pages="Math.ceil(results.length/PAGE_SIZE)" @change="showPage"/>
    </BrowsePanel>
  </div>

  <!-- ===== 按站点浏览 ===== -->
  <div v-else-if="stage === 'browse'" class="flex flex-col gap-7">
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
        <MediaCard kind="video"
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

  <template v-else-if="stage === 'detail'">
    <VideoDetailPanel v-if="detail" :key="JSON.stringify([detail.siteId,detail.vodId])"
      :detail="detail" :loading="probing" :saved="videoShelf.has(detail)" :resume="resumePoint"
      :can-save="videoShelf.canSave(detail)" :similar="similar"
      @save="videoShelf.toggle(detail)" @source="startFromDetail()" @play="startFromDetail"
      @back="backFromPlay()" @open="openResult" />
    <div v-else class="flex flex-col gap-5">
      <BrowseBar @back="backFromPlay()" />
      <div v-if="probing" class="skel h-72" role="status" aria-label="正在获取影片详情"></div>
      <div v-else class="empty card">{{ err || '暂无影片详情' }}</div>
    </div>
  </template>

  <!-- ===== 播放工作区 ===== -->
  <VideoWorkspace v-else-if="stage==='play'" ref="workspace" :player="player"
    :source-label="detail ? [detail.siteName, detail.srcName].filter(Boolean).join(' · ') : ''"
    v-model:side-tab="sideTab" :title="detail?.name || (probing ? '加载中…' : '暂无可用线路')"
    :source-count="alternatives.length + (detail ? 1 : 0)" :episodes="detail?.episodes" :ep-index="epIndex"
    :content="detail?.content" :mode="mode" :empty="!detail && !probing" @back="backFromPlay()" @select="playEpisode">
    <template #metadata>
      <span v-if="detail" class="chip">{{ detail.siteName }} · {{ detail.srcName }}</span>
      <span v-if="detail" class="text-sm text-dim">{{ editionLabel(detail) }}</span>
      <span v-if="curEp" class="chip">{{ curEp.name }}</span>
      <button v-if="videoShelf.canSave(detail)" class="btn btn-ghost btn-sm" :aria-pressed="videoShelf.has(detail)"
        @click="videoShelf.toggle(detail)">
        <BookmarkCheck v-if="videoShelf.has(detail)" :size="16" /><Bookmark v-else :size="16" />
        {{ videoShelf.has(detail) ? '已收藏' : '收藏' }}
      </button>
    </template>
    <template #notice>
      <div v-if="err || canFindOther" class="card empty">
        {{ err }}
        <button v-if="canFindOther" type="button" class="btn btn-soft btn-sm" @click="findOtherLines">在普通源中查找同名影片</button>
      </div>
    </template>
    <template #player>
      <div ref="playerBox" class="v-player-box aspect-video w-full" :inert="settingsOpen" @open-video-settings="settingsOpen = true"></div>
      <button v-if="detail && (!curEp || failure) && !settingsOpen" class="v-settings-trigger" type="button"
        aria-label="播放设置与诊断" aria-haspopup="dialog" @click="settingsOpen = true">
        <SlidersHorizontal class="size-5" />
      </button>
      <div v-if="pendingFailure" class="v-feedback" role="status">
        正在等待其他线路…
      </div>
      <div v-else-if="failure" class="v-feedback" role="alert">
        <strong>{{ curEp?.name }} · {{ failure }}</strong>
        <div class="flex flex-wrap justify-center gap-2">
          <button class="btn btn-primary btn-sm" @click="retry">重试本集</button>
          <button v-if="alternatives.length" class="btn btn-soft btn-sm" @click="chooseAlternative">选择线路</button>
          <button class="btn btn-soft btn-sm" @click="backFromPlay(true)">返回列表</button>
        </div>
      </div>
      <div v-else-if="waitingForPlay" class="v-feedback v-tap">
        <button class="btn btn-primary" @click="tapToPlay"><Play class="size-4" />点击播放</button>
      </div>
      <div v-else-if="!curEp" class="v-feedback">
        {{ picking ? '获取可用线路…' : '选一集开始播放' }}
      </div>
    </template>
    <template #sources>
      <div class="v-subbar">
        <span class="v-subinfo">
          <template v-if="detail">共 {{ alternatives.length + 1 }} 条线路 · {{ srcSort === 'asc' ? '推荐顺序' : '推荐倒序' }}</template>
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
        </div>
      </div>

      <div v-if="picking" class="flex items-center gap-2 py-2 text-[13.5px] text-faint">
        <Loader2 class="size-4 animate-spin" />获取可用线路…
      </div>

      <template v-else-if="detail">
        <div class="v-line-tools">
          <select v-model="linePreference" class="input" aria-label="线路优选">
            <option value="balanced">综合推荐</option>
            <option value="quality">画质优先</option>
            <option value="smooth">流畅优先</option>
          </select>
          <button type="button" class="btn btn-soft btn-sm" :disabled="measuring" title="仅手动直测当前和首条可用的备用线路" @click="checkSpeed">
            <Gauge class="size-4" />{{ measuring ? '测速中…' : '线路测速' }}
          </button>
        </div>
        <p v-if="speedNote" class="v-speed-note" role="status">{{ speedNote }}</p>
        <div class="src on">
          <span class="src-name">{{ detail.siteName }} · {{ detail.srcName }}</span>
          <span class="src-state">{{ mode === 'direct' ? '直连播放' : mode === 'proxy' ? '经代理播放' : '正在使用' }}</span>
          <span class="src-ms">{{ latency }} ms</span>
        </div>

        <div v-if="alternatives.length && altsOpen" v-oscroll class="v-alts">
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

        <p v-if="probing" class="v-note" role="status">正在查找其他线路…</p>
        <button v-else-if="lineQueue.remaining" type="button" class="v-alts-toggle" @click="loadLines()">
          加载更多线路（剩余 {{ lineQueue.remaining }} 个源）
        </button>
      </template>

      <div v-else class="empty !py-8">还没有可用的播放源</div>
    </template>
  </VideoWorkspace>
</div>
</template>

<style scoped>
.video-categories {
  margin-top: 6px;
  padding-top: 14px;
  border-top: 1px solid var(--line);
}

/* ---- 首页 ---- */
.v-featured {
  display:grid;
  grid-template-columns:minmax(0,1.62fr) minmax(265px,1fr);
  gap:clamp(18px,2vw,30px);
}
.v-pick { padding:32px; }
.v-pick h2 { font-size:28px; margin-bottom:18px; font-weight:750; }
@media(max-width:760px) { .v-featured { grid-template-columns:1fr; gap:14px; } }
</style>
