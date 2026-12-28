import { toRaw } from 'vue'
import { bookSegments, type BookSegment as Segment } from '../../../../src/lib/bookSegments'
import { isReadableChapter, nextChapterBoundary } from '@/lib/chapterChoice'
import { sourceMediaKind, type BookSource, type Chapter } from '@/lib/bookSource'
import { loadSearchLevels } from '@/lib/sourceSearch'
import { within } from '@/lib/mediaRuntime'
import { loadEdition, type Edition } from './editionSource'

// A cut is made in source order, never in the sorted/filtered view. Keep the
// original directory for pagination, even for the last chapter before a cut.
type Part = { segment: Segment; source: BookSource; list: Chapter[] }
const segment = (id: number, book: string): Segment => ({ id, book, start: '', stop: '' })

function locate(list: Chapter[], url: string) {
  const index = list.findIndex(c => isReadableChapter(c) && c.url === url)
  if (index < 0 || list.some((c,i) => i !== index && isReadableChapter(c) && c.url === url))
    throw Error('分段位置已变化，请重新选择章节')
  return index
}

function rows(part: Part) {
  const { start, stop } = part.segment
  let first = start ? locate(part.list, start) : 0
  let end = stop ? locate(part.list, stop) : part.list.length
  while (end > 0 && part.list[end-1].isVolume) end--
  if (first >= end) return []
  const list = part.list.slice(first,end)
  if (start) {
    while (first > 0 && !part.list[first-1].isVolume) first--
    if (first > 0) list.unshift(part.list[first-1])
  }
  return list
}

export function useEditionTrail() {
  let parts: Part[] = []
  const origins = new WeakMap<Chapter,Part>()
  let segments: Segment[] | undefined

  function combine(next: Part[]) {
    const urls = new Set<string>()
    const list: Chapter[] = []
    for (const part of next) {
      for (const ch of rows(part)) {
        if (isReadableChapter(ch)) {
          if (urls.has(ch.url)) throw Error('分段后章节地址重复，请改用整本换源')
          urls.add(ch.url)
        }
        const row = { ...ch, mediaKind: ch.mediaKind ?? sourceMediaKind(part.source) }
        if (row.isVolume) row.volumeKey = list.length + ':' + row.volumeKey
        origins.set(row,part)
        list.push(row)
      }
    }
    return list
  }

  function plan(current: Chapter | undefined, target: Edition, chosen: Chapter, source: BookSource, book: string, list: Chapter[]) {
    const last = segment(target.source.sourceId!,target.item.url)
    const tail = { source: target.source, list: target.list, segment: last }
    if (!current) return { parts: [], list: target.list }
    const here = origins.get(toRaw(current))
    const prior = here ? parts.slice(0,parts.indexOf(here)) : []
    const cut = here ?? { source, list, segment: segment(source.sourceId!,book) }
    const prefix = { ...cut, segment: { ...cut.segment, stop: current.url } }
    if (rows(prefix).some(isReadableChapter)) prior.push(prefix)
    last.start = chosen.url
    const next = [...prior,tail]
    return { parts: next, list: combine(next) }
  }

  function install(next: Part[], id: number, url: string) {
    parts = next
    segments = bookSegments(next.map(p=>p.segment),id,url)
    return !next.length || !!segments
  }

  async function restore(source: BookSource, url: string, list: Chapter[], sources: BookSource[],
                         signal: AbortSignal, savedSegments?: Segment[], incomplete = false, fresh = false) {
    if (!savedSegments) return list
    const id = source.sourceId!
    const history = bookSegments(savedSegments,id,url)
    if (!history) throw Error()
    // Opening the fallback directory also writes progress. Retain the cuts
    // through that write so a temporary outage can be retried later.
    segments = history
    if (incomplete) throw Error()
    const tail = history[history.length-1]
    if (tail.id !== id || tail.book !== url || tail.stop) throw Error()
    const next = await within(signal,15000,async active => {
      const levels = await loadSearchLevels('read',active)
      const result: Part[] = []
      for (const saved of history.slice(0,-1)) {
        const src = sources.find(s=>s.sourceId===saved.id)
        if (!src || !levels.has(saved.id) || !saved.stop) throw Error()
        const loaded = await loadEdition(src,saved.book,active,fresh)
        result.push({ segment:saved, source:src, list:loaded.list })
      }
      return [...result,{segment:tail,source,list}]
    })
    signal.throwIfAborted()
    const combined = combine(next)
    parts = next
    return combined
  }

  function origin(ch: Chapter) { return origins.get(toRaw(ch)) }
  function boundary(ch: Chapter, list: Chapter[]) {
    const part = origin(ch)
    return nextChapterBoundary(part?.list ?? list,ch)
  }
  return { plan, install, restore, origin, boundary, history: () => segments,
    reset: () => { parts = []; segments = undefined } }
}
