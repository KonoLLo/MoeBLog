import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { RequestScope } from '@/lib/abort'
import { bookLoadFailure, bookLoadMessage } from './bookLoadStatus'
import { bounded } from './bookPaging'
import { chapterUrls, isReadableChapter } from './chapterChoice'
import { search, sourceMediaKind, type Chapter } from './source'
import { canSearchBook } from './source/search'
import { chooseSearchSources, loadSearchLevels } from '@/lib/sourceSearch'
import { within } from '@/lib/mediaRuntime'
import { runSources } from '@/lib/mediaTasks'
import { toast } from '@/lib/toast'
import { matchEdition, workMatch } from './editionMatch'
import { linkEditions, workId } from './bookAnnotations'
import { editionKind, loadEdition, prepareBody, type Candidate, type Edition } from './editionSource'
import type { BookNavigation } from './useBookNavigation'
import type { BookSources } from './useBookSources'
import type { BookDirectory } from './useBookDirectory'
import type { BookDetail } from './useBookDetail'
import type { BookReaderState } from './useBookReaderState'
import type { BookReader } from './useBookReader'
import type { BookLibrary } from './useBookLibrary'
import type { BookSearch } from './useBookSearch'

export type SwitchRange = 'whole' | 'rest' | 'once'

export function useBookSwitch(page: {
  nav: BookNavigation; registry: BookSources; directory: BookDirectory; detail: BookDetail
  session: BookReaderState; reader: BookReader
}, library: BookLibrary, query: BookSearch) {
  const { nav, registry, directory, detail, session, reader } = page
  const { book, info, recentChapter } = detail
  const { sources, srcIndex, curSource, sourceName } = registry
  const { chapters, trail } = directory
  const { shelf, posKey, ownerProgress } = library
  const visible = nav.switching
  let offset = 0
  const range = ref<SwitchRange>('whole')
  const candidates = shallowRef<Candidate[]>([])
  const selected = shallowRef<Candidate>()
  const edition = shallowRef<Edition>()
  const chosen = ref(-1)
  const searching = ref(false)
  const loading = ref(false)
  const applying = ref(false)
  const issue = ref('')
  const searchIssue = ref('')
  const bodyFailed = ref(false)
  const searchScope = new RequestScope()
  const previewScope = new RequestScope()
  const bodyScope = new RequestScope()
  const anchor = ref<Chapter>()
  const current = computed(() => anchor.value && reader.sourceFor(anchor.value))
  const originalName = computed(() => {
    const source = current.value?.bookSourceName || current.value?.name || sourceName(srcIndex.value)
    return nav.stage.value==='reader' && reader.temporarySource.value
      ? reader.temporarySource.value+'（仅本章，原来源为'+source+'）' : source
  })
  const work = computed(() => {
    const hit = query.namedResults(book.value?.name ?? '').find(b=>b.srcIndex===srcIndex.value && b.url===book.value?.url)
    return { name:book.value?.name || '', author:info.value?.author || hit?.author }
  })
  const identity = computed(() => {
    const e = edition.value
    return e && workMatch(work.value,{name:e.info?.name || e.item.name,author:e.info?.author || e.item.author})
  })
  const match = computed(() => edition.value && anchor.value &&
    matchEdition(chapters.value,anchor.value,edition.value.list,eligible))
  const target = computed(()=>edition.value?.list[chosen.value])
  function eligible(ch: Chapter) {
    if (!edition.value || !isReadableChapter(ch)) return false
    const kind = editionKind(edition.value,ch)
    return (kind==='text' || (kind==='image' && !ch.isVip && !ch.isPay)) &&
      (!anchor.value || kind===detail.chapterKind(anchor.value))
  }

  function dismiss() {
    visible.value = false
    searchScope.abort()
    previewScope.abort()
    bodyScope.abort()
    searching.value = loading.value = applying.value = false
    candidates.value = []
    selected.value = edition.value = anchor.value = undefined
  }
  function close() {
    const previous = session.curChapter.value
    dismiss()
    void nextTick(() => {
      if (nav.stage.value==='reader' && previous===session.curChapter.value && !visible.value)
        reader.layout.restorePosition(offset)
    })
  }
  onBeforeUnmount(dismiss)
  watch([nav.stage,book,session.curChapter,ownerProgress.active],()=>{ if (visible.value) dismiss() })

  function add(item: Candidate) {
    if (!item.url || workMatch(work.value,item)==='different' ||
        candidates.value.some(c=>c.srcIndex===item.srcIndex && c.url===item.url)) return
    candidates.value = [...candidates.value,item]
  }

  async function open(preferred?: Candidate) {
    if (!book.value || detail.infoLoading.value || session.loadingChapter.value) return
    const refresh = visible.value
    dismiss()
    anchor.value = (nav.stage.value==='reader' ? session.curChapter.value : recentChapter.value)
      ?? chapters.value.find(isReadableChapter)
    if (!refresh) {
      range.value = nav.stage.value==='reader' ? 'once' : 'whole'
      reader.layout.recordPosition()
      const from = anchor.value
      const key = from && chapterUrls(from).map(posKey).find(k=>shelf.positions.value[k]!=null)
      offset = bounded(key ? shelf.positions.value[key] : (from && session.imagePositions.get(from.url)) || 0)
    }
    visible.value = true
    issue.value = searchIssue.value = ''
    bodyFailed.value = false
    const signal = searchScope.next()
    searching.value = true
    try {
      const levels = await within(signal,8000,s=>loadSearchLevels('read',s))
      signal.throwIfAborted()
      const available = chooseSearchSources(sources.value,s=>s.sourceId,levels,undefined,
        {exclude:(current.value || curSource.value)?.sourceId})
        .filter(src=>['text','image'].includes(sourceMediaKind(src)))
      // 合并同名时可能直接打开缓存中另一页的作品，优先使用已有结果，避免再发搜索。
      for (const item of query.namedResults(work.value.name)) if (available.includes(sources.value[item.srcIndex])) add(item)
      const hit = candidates.value.find(c=>c.srcIndex===preferred?.srcIndex && c.url===preferred.url)
      if (hit) void inspect(hit)
      // 有可选版本时先交给读者选择，需要更多来源再用面板的重新查找。
      if (!refresh && candidates.value.length) return
      const pending = available.filter(src=>canSearchBook(src) && !candidates.value.some(c=>sources.value[c.srcIndex]===src))
      let failures = 0
      await runSources(pending,signal,async src=>{
        try { return await within(signal,12000,s=>search(src,work.value.name,1,{signal:s})) }
        catch (error) { failures++; throw error }
      },(books,src)=>{
        const idx = sources.value.indexOf(src)
        for (const item of books) add({...item,srcIndex:idx})
      })
      if (!signal.aborted && failures) searchIssue.value = failures+' 个书源暂时无法搜索'
    } catch {
      if (!signal.aborted) searchIssue.value = '无法获取可用书源，请重试'
    } finally {
      if (!signal.aborted) searching.value = false
    }
  }

  async function inspect(item: Candidate, fresh = false) {
    if (applying.value) return
    const signal = previewScope.next()
    selected.value = item
    chosen.value = -1
    edition.value = undefined
    issue.value = ''
    bodyFailed.value = false
    loading.value = true
    const source = sources.value[item.srcIndex]
    const start = performance.now()
    try {
      const result = await within(signal,20000,s=>loadEdition(source,item.url,s,fresh))
      signal.throwIfAborted()
      const actual = { name:result.info?.name || item.name, author:result.info?.author || item.author }
      if (workMatch(work.value,actual)==='different' || result.info?.mediaKind==='audio') {
        issue.value = '详情中的书名、作者或类型不符，请选择其他来源'
        return
      }
      edition.value = { ...result, source, item, elapsed:Math.max(1,Math.round(performance.now()-start)) }
      const best = match.value
      if (identity.value==='exact' && best?.certain && best.index>=0 && eligible(result.list[best.index]))
        chosen.value = best.index
    } catch (error) {
      if (!signal.aborted) issue.value = bookLoadMessage('目录',[bookLoadFailure(error) || 'failed'])
    } finally {
      if (!signal.aborted) loading.value = false
    }
  }

  function choose(index: number) {
    if (applying.value) return
    chosen.value = index
    issue.value = ''
    bodyFailed.value = false
  }

  async function apply() {
    const e = edition.value
    const ch = target.value
    const src = curSource.value
    const old = book.value
    const from = anchor.value
    const mode = range.value
    if (applying.value || !src || !old || !e || !ch || !eligible(ch) || (!from && mode!=='whole')) return
    const signal = bodyScope.next()
    applying.value = true
    issue.value = ''
    const retry = bodyFailed.value
    bodyFailed.value = false
    try {
      await ownerProgress.ready
      const id = e.source.sourceId!
      const levels = await within(signal,8000,s=>loadSearchLevels('read',s))
      signal.throwIfAborted()
      if (levels.get(id)!==false) {
        issue.value = '书源已停用或不再允许搜索，请重新选择'
        return
      }
      const body = await within(signal,25000,s=>prepareBody(e,ch,s,retry))
      signal.throwIfAborted()
      const once = mode==='once'
      let plan
      try {
        if (!once) plan = trail.plan(mode==='rest' ? from : undefined,e,ch,src,old.url,chapters.value)
      } catch {
        issue.value = '无法确定分段边界，请改用整本换源或仅本章换源'
        return
      }
      if (plan) {
        try {
          shelf.replace(library.sourceKey.value,old.url,{ source:String(id),id:e.item.url,
            title:e.info?.name || e.item.name, sub:sourceName(e.item.srcIndex),cover:e.info?.cover || e.item.cover || detail.bookCover.value })
        } catch {
          issue.value = '书架保存失败，请检查浏览器存储空间后重试'
          return
        }
        const saved = trail.install(plan.parts,id,e.item.url)
        try {
          linkEditions(ownerProgress.active.value,workId(src.sourceId,old.url),workId(id,e.item.url))
        } catch {
          toast('本机笔记关联失败，原记录仍在原书中','info')
        }
        detail.installEdition(e,plan.list)
        if (!saved) toast('未能保存分段设置，本次阅读仍然生效','info')
      }
      const logical = once ? from! : chapters.value.find(c=>c.url===ch.url && isReadableChapter(c))!
      reader.layout.resetPosition()
      dismiss()
      await reader.showPrepared(logical,body,offset,once)
    } catch (error) {
      if (!signal.aborted) {
        issue.value = bookLoadMessage('正文',[bookLoadFailure(error) || 'failed'])
        bodyFailed.value = true
      }
    } finally {
      if (!signal.aborted) applying.value = false
    }
  }
  return { visible, open, close, range, candidates, selected, edition, chosen, searching, loading, applying,
    issue, searchIssue, bodyFailed, anchor, originalName, work, identity, match, target, eligible,
    sourceName, inspect, choose, apply }
}

export type BookSwitch = ReturnType<typeof useBookSwitch>
