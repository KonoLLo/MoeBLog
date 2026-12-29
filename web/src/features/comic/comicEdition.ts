import { chapterNumber } from '@/features/book/editionMatch'
import { callSource, type Chapter, type Comic } from './comicWorker'

// 预览和正式阅读必须使用相同的目录下标。分卷、番外沿用源提供的顺序。
function readingOrder(list: Chapter[]) {
  if (list.some(x => x.group)) return list
  const nums = list.map(x => Number(x.title?.normalize('NFKC').match(/(?:第\s*)?(\d+(?:\.\d+)?)\s*[話话章回集]/)?.[1])).filter(Number.isFinite)
  if (nums.length >= 2 && nums[0] > nums[nums.length-1] && nums.every((n,i) => !i || n <= nums[i-1])) return list.slice().reverse()
  return list
}

export async function loadComicEdition(sourceKey: string, comicId: string, signal: AbortSignal, retry = false) {
  const options = retry ? { fresh: true } : undefined
  const [info, result] = await Promise.all([
    callSource<Comic>(sourceKey, 'loadComicDetails', [comicId], undefined, signal, options),
    callSource<{ episodes: Chapter[]; incomplete?: boolean }>(sourceKey, 'loadEpisodes', [comicId], undefined, signal, options),
  ])
  return { info, list: readingOrder(result?.episodes ?? []), incomplete: !!result?.incomplete }
}
export type ComicEdition = Awaited<ReturnType<typeof loadComicEdition>>

function clean(value = '') {
  return value.normalize('NFKC').toLowerCase().replace(/\s+/g, '').replaceAll('話','话')
}

function label(ep: Chapter) {
  const title = clean(ep.title)
  const group = clean(ep.group)
  const special = ep.single || /番外|特[别別]篇|外[传傳]|[后後][记記]|附[录錄]|序章|短篇|sp(ecial)?\d*$/i.test(group + title)
  const parts = title.match(/^第?(\d+(?:\.\d+)?|[零〇一二两兩三四五六七八九十百千万萬]+)(?:[话章回集]|$)(.*)$/)
  const number = parts && (parts[1].includes('.') ? Number(parts[1]) : chapterNumber(parts[1]))
  const suffix = parts?.[2].replace(/^[:·、-]+/, '')
  return { title, group, special, number, suffix }
}

export function matchComicChapter(anchor: Chapter | null, list: Chapter[]) {
  if (!anchor?.title) return { index:-1, reason:'没有可参考的章节' }
  const from = label(anchor)
  if (from.special) return { index:-1, reason:'单篇或特殊章节，请核对目录' }
  const matches: number[] = []
  for (const [i, ep] of list.entries()) {
    const to = label(ep)
    if (to.special || from.group !== to.group) continue
    if ((from.title && from.title === to.title) ||
        (from.number != null && Number.isFinite(from.number) && from.number === to.number &&
         (!from.suffix || !to.suffix || from.suffix === to.suffix))) matches.push(i)
  }
  if (matches.length !== 1) return { index:-1, reason:matches.length ? '多话符合条件' : '没有可靠的对应章节' }
  const index = matches[0]
  const reason = from.title === clean(list[index].title) ? '标题一致' : '话数一致'
  return { index, reason:from.group ? '分卷、' + reason : reason }
}
