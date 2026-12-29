import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { RequestScope } from '@/lib/abort'
import { within } from '@/lib/mediaRuntime'
import { loadSearchLevels } from '@/lib/sourceSearch'
import { searchTitle } from '@/features/reader/searchGroups'
import { loadComicEdition, matchComicChapter, type ComicEdition } from './comicEdition'
import { callSource, type Comic } from './comicWorker'
import { episodeKey, type ComicNavigation } from './navigation'
import type { ComicSourcesModel } from './useComicSources'
import { comicAuthors, type ComicSearchModel } from './useComicSearch'
import type { ComicLibraryModel } from './useComicLibrary'
import type { ComicDetailModel } from './useComicDetail'
import type { ComicImagesModel } from './useComicImages'
import type { useComicReader } from './useComicReader'

type Candidate = Comic & { sourceKey: string }

function authorOf(info: Comic) {
  return comicAuthors(info).filter(Boolean).join('、')
}

export function useComicSwitch({ nav, registry, query, library, book, reader, media }: {
  nav: ComicNavigation; registry: ComicSourcesModel; query: ComicSearchModel
  library: ComicLibraryModel; book: ComicDetailModel; media: ComicImagesModel
  reader: ReturnType<typeof useComicReader>
}) {
  const { sources, levels, sourceIds, sourceName, searchDefaults } = registry
  const visible = ref(false)
  const issue = ref('')
  const busy = ref<'search' | 'inspect' | 'apply' | ''>('')
  const scope = new RequestScope()
  const extra = shallowRef<Candidate[]>([])
  const tried = ref(new Set<string>())
  const selected = shallowRef<Candidate>()
  const edition = shallowRef<ComicEdition>()
  const chosen = ref(-1)
  const original = computed(() => book.curComic.value?.sourceKey ?? '')
  const title = computed(() => typeof book.detail.value?.title === 'string' ? book.detail.value.title.trim() : '')
  const author = computed(() => book.detail.value && authorOf(book.detail.value))
  const anchor = computed(() => nav.stage.value === 'reader' ? reader.curEp.value : book.recentEp.value ?? book.episodes.value[0] ?? null)
  const ordinary = (key: string) => levels.value.get(sourceIds.get(key) ?? -1) === false
  const available = computed(() => !!searchTitle(title.value) && ordinary(original.value))
  const targets = computed(() => sources.value.filter(s => s.canSearch === true && ordinary(s.key) &&
    sourceIds.get(s.key) !== sourceIds.get(original.value)))
  const candidates = computed(() => {
    const allowed = new Set(targets.value.map(s => s.key))
    const seen = new Set<string>()
    return [...query.namedResults(title.value), ...extra.value].filter(c => {
      const key = JSON.stringify([c.sourceKey,c.id])
      if (!c.id || seen.has(key) || !allowed.has(c.sourceKey) || searchTitle(c.title) !== searchTitle(title.value)) return false
      seen.add(key)
      return true
    })
  })
  // 每次只请求两个尚未有同名结果的普通源，各取第一页。
  const batch = computed(() => targets.value.filter(s => !tried.value.has(s.key) &&
    !candidates.value.some(c => c.sourceKey === s.key)).slice(0, 2))
  const match = computed(() => edition.value && matchComicChapter(anchor.value, edition.value.list))
  const target = computed(() => edition.value?.list[chosen.value])
  const targetAuthor = computed(() => edition.value && (authorOf(edition.value.info) || (selected.value && authorOf(selected.value))))
  const recent = computed(() => library.recent.value.find(r => r.sourceKey === selected.value?.sourceKey && r.comicId === selected.value.id))
  const position = computed(() => {
    const item = selected.value
    if (!item || !target.value) return
    const key = episodeKey({ sourceKey:item.sourceKey, comicId:item.id }, target.value)
    return library.shelf.positions.value[key]
  })

  function close() {
    scope.abort()
    visible.value = false
    busy.value = issue.value = ''
    extra.value = []
    tried.value.clear()
    selected.value = edition.value = undefined
    chosen.value = -1
  }
  onBeforeUnmount(close)
  watch([nav.stage, book.curComic, reader.curEp, library.ownerProgress.active], () => {
    if (visible.value) close()
  }, { flush:'sync' })

  function open() {
    if (!available.value || media.loadingEp.value || visible.value) return
    if (reader.auto.value) reader.toggleAuto()
    visible.value = true
  }

  async function run(action: 'search' | 'inspect' | 'apply', task: (signal: AbortSignal) => Promise<void>) {
    if (!visible.value || busy.value) return
    const signal = scope.next()
    busy.value = action
    issue.value = ''
    let checked = false
    try {
      const latest = await within(signal, 8000, s => loadSearchLevels('comic', s))
      signal.throwIfAborted()
      levels.value = latest
      if (!available.value || (action !== 'search' && !targets.value.some(s => s.key === selected.value?.sourceKey))) {
        issue.value = '书源已停用或不再允许搜索，请重新选择。'
        return
      }
      checked = true
      await task(signal)
    } catch {
      if (!signal.aborted) issue.value = !checked ? '无法核对书源状态，请重试。' :
        action === 'apply' ? '本话加载失败，请重试或改选其他章节。' : '无法加载目录，请重试或更换来源。'
    } finally {
      if (!signal.aborted) {
        busy.value = ''
        scope.abort()
      }
    }
  }

  function search() {
    if (!batch.value.length) return
    return run('search', async signal => {
      const failed: string[] = []
      const items = await Promise.all(batch.value.map(async ({ key }) => {
        tried.value.add(key)
        try {
          const result = await within(signal, 15000, s => callSource<{comics?:Comic[]}>(
            key, 'search', [title.value, searchDefaults.get(key) ?? [], 1], undefined, s))
          return (result?.comics ?? []).filter(c => c?.id && searchTitle(c.title) === searchTitle(title.value))
            .map(c => ({ ...c, sourceKey:key }))
        } catch {
          failed.push(sourceName(key))
          return []
        }
      }))
      if (signal.aborted) return
      extra.value = extra.value.concat(...items)
      if (failed.length) issue.value = failed.join('、') + ' 搜索失败，可重新打开换源重试。'
      else if (!items.some(rows => rows.length)) issue.value = '本批未找到同名作品。'
    })
  }

  function inspect(item: Candidate, retry = false) {
    if (busy.value || !visible.value || !candidates.value.includes(item)) return
    selected.value = item
    edition.value = undefined
    chosen.value = -1
    return run('inspect', async signal => {
      const result = await within(signal, 20000, s => loadComicEdition(item.sourceKey, item.id, s, retry))
      signal.throwIfAborted()
      const a = author.value, b = authorOf(result.info) || authorOf(item)
      if (searchTitle(result.info.title) !== searchTitle(title.value) || (a && b && a !== b)) {
        issue.value = '详情中的作品名或作者不符，请选择其他来源。'
        return
      }
      if (!result.list.length) {
        issue.value = '该源未返回章节，请重试或更换来源。'
        return
      }
      edition.value = result
      if (!result.incomplete) chosen.value = match.value?.index ?? -1
    })
  }

  function apply() {
    const item = selected.value, prepared = edition.value, ep = target.value, index = chosen.value
    if (!item || !prepared || !ep) return
    const last = recent.value?.at, offset = position.value
    return run('apply', async signal => {
      await library.ownerProgress.ready
      signal.throwIfAborted()
      const ctx = { sourceKey:item.sourceKey, comicId:item.id }
      const images = await within(signal, 25000, s => media.loadImages(ctx, ep, s))
      signal.throwIfAborted()
      if (!Array.isArray(images[0]?.images) || !images[0].images.length) throw Error('空章节')
      if (last !== recent.value?.at || offset !== position.value) {
        issue.value = '目标源的阅读进度已更新，请核对后重新确认。'
        return
      }
      if (offset != null && (!Number.isFinite(offset) || offset < 0 || Math.floor(offset) >= images[0].images.length)) {
        issue.value = '该话保存的页码超出范围，请另选章节。'
        return
      }
      // 两份快照已核对，连续安装以免中途渲染目标详情并重复请求封面和正文。
      close()
      if (nav.stage.value === 'reader') reader.backDetail()
      void book.openComic(ctx.sourceKey, ctx.comicId, false, prepared)
      book.locateEpisode(book.episodes.value[index])
      await reader.openReader(book.episodes.value[index], true, false, undefined, undefined, images)
    })
  }
  return { available, visible, open, close, issue, busy, candidates, original, title, author, anchor,
    batch, search, selected, inspect, edition, targetAuthor, chosen, match, target, recent, position, apply, sourceName }
}
export type ComicSwitch = ReturnType<typeof useComicSwitch>
