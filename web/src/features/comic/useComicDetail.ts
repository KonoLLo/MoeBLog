import { mediaPages, CHAPTER_PAGE_SIZE } from '@/lib/mediaPages'
import { computed, nextTick, onBeforeUnmount, ref, toRaw } from 'vue'
import { toast } from '@/lib/toast'
import { isAbortError, RequestScope } from '@/lib/abort'
import { callSource, type Chapter, type Comic } from '@/lib/comicWorker'
import { searchChapters } from '@/lib/chapterSearch'
import { chapterDirectory, chapterLocation, chapterPageSlice } from '@/lib/comicChapterDirectory'
import { comicMapTagEntries } from '@/lib/comicMapTags'
import { episodeKey, type ReaderContext, type ComicNavigation } from './navigation'
import type { ComicSourcesModel } from './useComicSources'
import type { ComicLibraryModel } from './useComicLibrary'
import type { ComicImagesModel } from './useComicImages'
import { categoryRequest, type CategoryItem } from './category'

export function useComicDetail(nav: ComicNavigation, registry: ComicSourcesModel, library: ComicLibraryModel, media: ComicImagesModel) {
  const { stage, fromStage, err } = nav
  const { sources, sourceIds, sourceLoginHints, levels } = registry
  const { recent } = library
  const detailScope = new RequestScope()
  const detail = ref<Comic | null>(null)
  const episodes = ref<Chapter[]>([])
  // Only reverse clearly descending feeds. Preserve specials, grouped volumes and stable source IDs.
  function readingOrder(list:Chapter[]){
    if(list.some(x=>x.group))return list
    const nums=list.map(x=>Number(x.title?.normalize('NFKC').match(/(?:第\s*)?(\d+(?:\.\d+)?)\s*[話话章回集]/)?.[1])).filter(Number.isFinite)
    if(nums.length>=2&&nums[0]>nums[nums.length-1]&&nums.every((n,i)=>!i||n<=nums[i-1]))return list.slice().reverse()
    return list
  }
  const chapterPage = ref(1)
  const chapterGroup = ref(0)
  // Episodes are replaced as whole snapshots; avoid reactive subscriptions for
  // every item in a very large directory. Only visible original rows are proxied.
  const directory=computed(()=>chapterDirectory(toRaw(episodes.value)))
  const descending = ref(false)
  try { descending.value = localStorage.getItem('comic.chapter.desc') === '1' } catch {}
  const chapterQuery = ref('')
  function setChapterQuery(value: string) {
    chapterQuery.value = value
    chapterPage.value = 1
  }
  // 搜索覆盖所有分卷。只对目录索引进行排序和分页，保留阅读器使用的原始章节顺序。
  const matches = computed(() => {
    const query = chapterQuery.value.trim()
    if (!query) return null
    const rows = toRaw(episodes.value).map((ep, index) => ({ name: ep.title || '第 ' + (index + 1) + ' 话', index }))
    return searchChapters(rows, query).map(row => row.index)
  })
  const indices = computed(() => matches.value ?? directory.value.groups[chapterGroup.value]?.indices ?? [])
  const chapterPages = computed(() => Math.ceil(indices.value.length / CHAPTER_PAGE_SIZE))
  const chapterIndices = computed(() => chapterPageSlice(indices.value, chapterPage.value, CHAPTER_PAGE_SIZE, descending.value))
  function selectChapterGroup(group:number){
    if(group<0||group>=directory.value.groups.length||!Number.isSafeInteger(group))return
    chapterGroup.value=group
    chapterPage.value=1
  }
  function changeChapterPage(page:number){
    if(!Number.isSafeInteger(page)||page<1||page>chapterPages.value)return
    chapterPage.value=page
    void nextTick(()=>document.querySelector('.chapter-heading')?.scrollIntoView({block:'start'}))
  }
  function setChapterOrder(reverse:boolean){
    descending.value=reverse
    chapterPage.value=1
    try { localStorage.setItem('comic.chapter.desc',reverse?'1':'0') } catch {}
  }
  function locateEpisode(ep?:Chapter|null){
    const index = ep ? episodes.value.indexOf(ep) : -1
    const filtered = matches.value
    if (filtered) {
      const offset = filtered.indexOf(index)
      if (offset >= 0) {
        chapterGroup.value = directory.value.locations[index].group
        chapterPage.value = 1 + Math.floor((descending.value ? filtered.length - 1 - offset : offset) / CHAPTER_PAGE_SIZE)
        return
      }
      chapterQuery.value = ''
    }
    const position=chapterLocation(directory.value,index,CHAPTER_PAGE_SIZE,descending.value)
    chapterGroup.value=position.group
    chapterPage.value=position.page
  }
  const curComic = ref<ReaderContext | null>(null)
  const specificEligible = computed(() => {
    const ctx=curComic.value, id=ctx&&sourceIds.get(ctx.sourceKey)
    return !!ctx&&id!=null&&levels.value.get(id)===false&&sourceLoginHints.get(ctx.sourceKey)===false
  })
  const curComicSourceName = computed(() => {
    const key = curComic.value?.sourceKey
    if (!key) return ''
    return sources.value.find((s) => s.key === key)?.name || key
  })
  function groupedTags(tags: Comic['tags']) {
    const entries = comicMapTagEntries(tags)??(Array.isArray(tags) ? [['', tags] as const] : Object.entries(tags ?? {}))
    return entries.flatMap(([namespace, values]) => {
      if (!Array.isArray(values)) return []
      const labels = [...new Set(values.filter(v => typeof v === 'string' && v.trim()))]
      const names: Record<string,string> = { author:'作者', authors:'作者', artist:'画师', artists:'画师', genre:'题材', genres:'题材', tags:'标签' }
      return labels.length ? [{ namespace, title:Object.hasOwn(names,namespace.toLowerCase())?names[namespace.toLowerCase()]:namespace, labels }] : []
    })
  }
  const tagGroups = computed(() => groupedTags(detail.value?.tags))

  function relatedComics(list: Comic[] | undefined, current: string) {
    const seen = new Set([current])
    return (Array.isArray(list) ? list : []).filter(c => {
      if (!c?.id || seen.has(c.id)) return false
      seen.add(c.id)
      return true
    })
  }
  interface TagResults {target: CategoryItem; list:Comic[]; page:number; max:number; more:boolean}
  const tagPool=mediaPages<Comic>(x=>String(x.id))
  const tagResults = ref<TagResults | null>(null)
  const relatedPanel = ref<HTMLElement | null>(null)
  const tagScope = new RequestScope()
  const tagBusy = ref(false)
  function closeTags() {
    tagScope.abort()
    tagBusy.value = false
    tagResults.value = null
  }
  async function findTag(namespace:string, tag:string, page=1) {
    const ctx = curComic.value
    if (!ctx) return
    const signal = tagScope.next()
    tagBusy.value = true
    try {
      const target = tag ? await callSource<CategoryItem | null>(ctx.sourceKey, '__tagTarget', [namespace,tag], undefined, signal)
        : tagResults.value?.target
      if (signal.aborted) return
      if (!target) return toast('此书源没有为该标签提供跳转', 'info')
      const {items:rows,more}=await tagPool(page,signal,async n=>{
        const [method,args] = categoryRequest(target,n)
        const result = await callSource<{comics?:Comic[];maxPage?:number}>(ctx.sourceKey,method,args,undefined,signal)
        return {items:relatedComics(result?.comics??[],ctx.comicId),more:result?.maxPage==null||n<result.maxPage}
      })
      if (signal.aborted) return
      if (!rows.length && page > 1 && tagResults.value) {
        tagResults.value.more = false
        tagResults.value.max = page - 1
        return
      }
      tagResults.value = {target,page,list:rows,max:0,more}
      await nextTick()
      if (!signal.aborted) relatedPanel.value?.scrollIntoView({block:'start', behavior:'instant'})
    } catch (error) {
      if (!signal.aborted) toast(error instanceof Error ? error.message : '标签加载失败','err')
    } finally {
      if (!signal.aborted) tagBusy.value = false
    }
  }

  function detailPosition() {
    return {top:window.scrollY, query:chapterQuery.value, group:chapterGroup.value, page:chapterPage.value, chapters:document.querySelector('.c-eps')?.scrollTop ?? 0}
  }
  function restorePosition(position: ReturnType<typeof detailPosition>) {
    const target = stage.value
    void nextTick(() => {
      if (stage.value !== target) return
      const list = document.querySelector('.c-eps')
      if (list) list.scrollTop = position.chapters
      window.scrollTo({top:position.top,behavior:'instant'})
    })
  }
  let beforeDetail = {top:0, query:'', group:0, page:1, chapters:0}
  const historyStack: {ctx:ReaderContext; info:Comic; chapters:Chapter[]; tags:TagResults|null; position:ReturnType<typeof detailPosition>}[] = []

  let openToken = 0

  async function openComic(sourceKey: string, comicId: string, retry = false) {
    // 从分区页/结果页/浏览页点进来的，返回时还回原列表，不把人丢回首页
    const token = ++openToken
    const signal = detailScope.next()
    media.cancelImages()
    if (!retry && stage.value === 'detail' && detail.value && curComic.value) {
      historyStack.push({ctx:curComic.value, info:detail.value, chapters:episodes.value,
        tags:tagResults.value, position:detailPosition()})
      if (historyStack.length > 12) historyStack.shift()
    } else if (!retry) {
      historyStack.length = 0
      beforeDetail = detailPosition()
      fromStage.value =
        stage.value === 'section' || stage.value === 'results' || stage.value === 'browse' ? stage.value : 'home'
      stage.value = 'detail'
    }
    closeTags()
    window.scrollTo({top:0,behavior:'instant'})
    detail.value = null
    chapterQuery.value = ''
    episodes.value = []
    err.value = ''
    curComic.value = { sourceKey, comicId }
    try {
      const callOpts = retry ? { fresh: true } : undefined
      const [d, eps] = await Promise.all([
        callSource<Comic>(sourceKey, 'loadComicDetails', [comicId], undefined, signal, callOpts),
        callSource<{ episodes: Chapter[] }>(sourceKey, 'loadEpisodes', [comicId], undefined, signal, callOpts),
      ])
      if (
        token !== openToken ||
        signal.aborted ||
        curComic.value?.sourceKey !== sourceKey ||
        curComic.value?.comicId !== comicId
      )
        return
      detail.value = d
      episodes.value = readingOrder(eps?.episodes ?? [])
      locateEpisode(recentEp.value)
    } catch (e) {
      if (isAbortError(e) || signal.aborted || token !== openToken) return
      err.value = e instanceof Error ? e.message : '加载详情失败'
    }
  }

  function retryDetail() {
    const c = curComic.value
    if (c) void openComic(c.sourceKey, c.comicId, true)
  }
  // Preview itself never accesses the reader pipeline. An explicit click may use
  // the existing ordinary single-chapter reader, not a new proxy or media route.
  const canJumpPreview = computed(() => {
    const ctx=curComic.value
    return !!ctx && episodes.value.length===1 && episodes.value[0].single===true &&
      levels.value.get(sourceIds.get(ctx.sourceKey)??0)===false && sourceLoginHints.get(ctx.sourceKey)===false
  })
  /** 详情页的「继续阅读」：按阅读记录里的章节名找回那一话 */
  const recentEp = computed(() => {
    const id = curComic.value?.comicId
    if (!id) return null
    const rec = recent.value.find((r) => r.comicId === id && r.sourceKey===curComic.value?.sourceKey)
    if (!rec) return null
    const ctx = curComic.value
    if (ctx && rec.epKey) return episodes.value.find(e => episodeKey(ctx, e) === rec.epKey) ?? null
    const matches = episodes.value.filter(e => e.title === rec.ep)
    return matches.length === 1 ? matches[0] : null
  })
  function backHome() {
    detailScope.abort()
    openToken += 1
    media.cancelImages()
    const leavingDetail = stage.value === 'detail'
    const previous = leavingDetail && historyStack.pop()
    closeTags()
    if (previous) {
      curComic.value = previous.ctx
      detail.value = previous.info
      episodes.value = previous.chapters
      chapterQuery.value = previous.position.query
      chapterGroup.value=Math.min(previous.position.group,Math.max(0,directory.value.groups.length-1))
      chapterPage.value=Math.min(previous.position.page||1,Math.max(1,chapterPages.value))
      tagResults.value = previous.tags
      err.value = ''
      restorePosition(previous.position)
      return
    }
    stage.value = fromStage.value
    if (leavingDetail) restorePosition(beforeDetail)
    fromStage.value = 'home'
    detail.value = null
    episodes.value = []
    media.images.value = []
    err.value = ''
  }
  function pauseTags() {
    tagScope.abort()
    tagBusy.value = false
  }
  onBeforeUnmount(() => {
    tagScope.abort()
    detailScope.abort()
  })

  return {
    openComic, curComic, detail, episodes, recentEp, directory, chapterGroup, chapterPage,
    locateEpisode, specificEligible, canJumpPreview, pauseTags, detailPosition, restorePosition,
    chapterQuery, setChapterQuery, shownChapterCount: computed(() => indices.value.length),
    backHome, descending, chapterPages, chapterIndices, selectChapterGroup,
    changeChapterPage, setChapterOrder, curComicSourceName, tagGroups, tagResults, relatedPanel, tagBusy, closeTags,
    findTag, historyStack, retryDetail,
  }
}

export type ComicDetailModel = ReturnType<typeof useComicDetail>
