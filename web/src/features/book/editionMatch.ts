import { isReadableChapter, type Chapter } from '@/lib/chapterChoice'

type Work = { name: string; author?: string }

const textKey = (value: string) => value.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ')
const workKey = (value: string) => textKey(value).replace(/^《(.+)》$/, '$1').trim()

function authorKey(value = '') {
  const key = textKey(value).replace(/^作者\s*:\s*/, '').replace(/\s+著$/, '')
  return /^(?:未知|不详|不詳|佚名|匿名|无名氏|無名氏|暂无|暫無|无|無|unknown|anonymous|n\/a|[-—]+)$/.test(key) ? '' : key
}

export function workMatch(a: Work, b: Work): 'exact' | 'possible' | 'different' {
  const name = workKey(a.name)
  if (!name || name !== workKey(b.name)) return 'different'
  const left = authorKey(a.author)
  const right = authorKey(b.author)
  if (!left || !right) return 'possible'
  return left === right ? 'exact' : 'different'
}

export function volumeNames(list: readonly Chapter[]): string[] {
  let heading = ''
  return list.map(chapter => {
    if (chapter.isVolume) heading = chapter.name
    return heading
  })
}

const digits = '零一二三四五六七八九'
const digit = '[一二三四五六七八九]'
const chineseSection = new RegExp(`^(${digit}千)?(零?${digit}百)?(零?(?:${digit})?十)?(零?${digit})?$`)
const numberPattern = '[0-9零〇○一二两兩三四五六七八九十百千万萬]+'
const numberedChapter = new RegExp(`^第?\\s*(${numberPattern})\\s*([章话話回节節集])\\s*(.*)$`)
const dottedChapter = /^(\d+)\s*[.、:]\s*([^\d\s].*)$/
const numberedVolume = new RegExp(`^第?\\s*(${numberPattern})\\s*卷\\s*(.*)$`)
const reversedVolume = new RegExp(`^卷\\s*(${numberPattern})\\s*(.*)$`)

function sectionNumber(value: string) {
  const parts = value.match(chineseSection)
  if (!parts || /[百千][一二三四五六七八九]$/.test(value)) return undefined
  const [ , thousands, hundreds, tens, ones] = parts
  const firstDigit = (part?: string) => part ? digits.indexOf(part.replace(/^零/, '')[0]) : 0
  const ten = tens?.replace(/^零/, '') === '十' ? 1 : firstDigit(tens)
  return firstDigit(thousands) * 1000 + firstDigit(hundreds) * 100 + ten * 10 + firstDigit(ones)
}

function chapterNumber(value: string): number | undefined {
  const clean = value.replace(/[〇○]/g, '零').replace(/[两兩]/g, '二').replace(/萬/g, '万')
  if (/^\d+$/.test(clean) || /^[零一二三四五六七八九]+$/.test(clean)) {
    const number = Number(clean.replace(/[零一二三四五六七八九]/g, char => String(digits.indexOf(char))))
    return Number.isSafeInteger(number) ? number : undefined
  }
  const groups = clean.split('万')
  if (groups.length === 1) return sectionNumber(clean)
  const [large, small] = groups
  if (groups.length !== 2 || !large || /^[一二三四五六七八九]$/.test(small)) return undefined
  const high = sectionNumber(large)
  const low = sectionNumber(small)
  return high && low !== undefined ? high * 10000 + low : undefined
}

function titleKey(value: string) {
  return value.replace(/^[\s:、·._—–-]+/, '').replace(/\s+$/, '')
    .replace(/^(?:《(.+)》|\[(.+)\])$/, (_, book, bracket) => book ?? bracket)
    .replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu, '').trim()
}

const specialTitle = /番外|外[传傳]篇|[后後][记記]|特[别別]篇|附[录錄]|完本感言|上架感言|作者的[话話]|^(?:外[传傳]|序章|序言|前言|楔子|尾[声聲]|[请請]假|公告|通知)|\b(?:side story|epilogue|prologue|afterword)\b/

type Label = { title: string; number?: number }

function volumeLabel(value: string): Label {
  const clean = textKey(value)
  const parts = clean.match(numberedVolume) ?? clean.match(reversedVolume)
  const number = parts ? chapterNumber(parts[1]) : undefined
  return parts && number !== undefined
    ? { number, title: titleKey(parts[2]) }
    : { title: titleKey(clean) }
}

function chapterLabel(value: string) {
  const clean = textKey(value)
  const parts = clean.match(numberedChapter)
  const dotted = parts ? null : clean.match(dottedChapter)
  const numberText = parts?.[1] ?? dotted?.[1]
  const number = numberText ? chapterNumber(numberText) : undefined
  const unit = number !== undefined ? parts?.[2].replace('話', '话').replace('節', '节') : undefined
  const title = titleKey(number === undefined ? clean : (parts?.[3] ?? dotted?.[2] ?? ''))
  return { title, number, unit }
}

function directory(list: readonly Chapter[]) {
  const rows = []
  const titles = new Map<string, number>()
  const bareNumbers = new Map<number, number>()
  let volume: Label = { title: '' }
  for (const [index, chapter] of list.entries()) {
    if (chapter.isVolume) volume = volumeLabel(chapter.name)
    if (!isReadableChapter(chapter)) continue
    const label = chapterLabel(chapter.name)
    if (label.title) titles.set(label.title, (titles.get(label.title) ?? 0) + 1)
    else if (label.number !== undefined) bareNumbers.set(label.number, (bareNumbers.get(label.number) ?? 0) + 1)
    rows.push({ ...label, index, chapter, volume, special: specialTitle.test(label.title) || specialTitle.test(volume.title) })
  }
  return { rows, titles, bareNumbers }
}

type Row = ReturnType<typeof directory>['rows'][number]
type Directory = ReturnType<typeof directory>

function compare<T extends number | string>(a: T | undefined, b: T | undefined) {
  if (a === undefined || b === undefined || a === '' || b === '') return 0
  return a === b ? 1 : -1
}

function compareVolume(a: Label, b: Label) {
  const number = compare(a.number, b.number)
  const title = compare(a.title, b.title)
  if (number < 0 || title < 0) return -1
  return Math.max(number, title)
}

function sameNeighbor(a: Row | undefined, b: Row | undefined, source: Directory, target: Directory) {
  // 连续的章号经常重排。邻章证据要求两边都有唯一的标题。
  return !!a && !!b && !a.special && !b.special && !!a.title && a.title === b.title &&
    source.titles.get(a.title) === 1 && target.titles.get(b.title) === 1 &&
    compare(a.number, b.number) >= 0 && compare(a.unit, b.unit) >= 0
}

function evidence(a: Row, b: Row, neighbors: number) {
  const title = compare(a.title, b.title)
  const number = compare(a.number, b.number)
  const unit = compare(a.unit, b.unit)
  const volume = compareVolume(a.volume, b.volume)
  const score = (title > 0 ? 16 : title * 6) + (number > 0 ? 8 : number * 6) + Math.min(unit, 0) * 4 +
    (volume > 0 ? 3 : volume * 9) + neighbors * 4 - (a.special !== b.special ? 7 : 0)
  return { index: b.index, title, number, unit, volume, neighbors, score, special: a.special || b.special }
}

type ChapterMatch = { index: number; certain: boolean; reasons: string[]; ranked: number[] }

export function matchEdition(from: readonly Chapter[], current: Chapter, to: readonly Chapter[]): ChapterMatch {
  if (!isReadableChapter(current)) return { index: -1, certain: false, reasons: ['当前条目没有可匹配的正文'], ranked: [] }
  const source = directory(from)
  const target = directory(to)
  let position = source.rows.findIndex(row => row.chapter === current)
  if (position < 0) {
    const matches = source.rows.filter(row => row.chapter.url === current.url || row.chapter.alternate === current.url)
    if (matches.length === 1) position = source.rows.indexOf(matches[0])
  }
  const label = chapterLabel(current.name)
  const active = source.rows[position] ?? {
    ...label, chapter: current, index: -1, volume: { title: '' }, special: specialTitle.test(label.title),
  }
  // 推荐数固定，扫描时原地保留证据最多的候选，避免对长目录排序。
  const ranked: ReturnType<typeof evidence>[] = []
  for (const [i, row] of target.rows.entries()) {
    const neighbors = position < 0 ? 0 :
      Number(sameNeighbor(source.rows[position - 1], target.rows[i - 1], source, target)) +
      Number(sameNeighbor(source.rows[position + 1], target.rows[i + 1], source, target))
    const match = evidence(active, row, neighbors)
    if (match.title < 1 && match.number < 1 && neighbors < 2) continue
    const insert = ranked.findIndex(item => item.score < match.score)
    if (insert < 0) ranked.push(match)
    else ranked.splice(insert, 0, match)
    if (ranked.length > 6) ranked.pop()
  }
  const [best, runnerUp] = ranked
  if (!best) return { index: -1, certain: false, reasons: ['目录中没有足够证据推荐章节'], ranked: [] }

  const reasons: string[] = []
  if (best.title > 0) reasons.push('章节标题一致')
  if (best.number > 0) reasons.push('章号一致')
  if (best.volume > 0) reasons.push('分卷一致')
  if (best.neighbors > 0) reasons.push(best.neighbors > 1 ? '前后章节对应' : '相邻章节对应')

  const issues: string[] = []
  if (best.special) issues.push('涉及番外或特殊章节')
  const repeated = active.title
    ? (source.titles.get(active.title) ?? 0) > 1 || (target.titles.get(active.title) ?? 0) > 1
    : active.number !== undefined && ((source.bareNumbers.get(active.number) ?? 0) > 1 || (target.bareNumbers.get(active.number) ?? 0) > 1)
  if (repeated) issues.push('目录中有同名章节')
  if (best.title < 0) issues.push('章节标题不同')
  if (best.number < 0 || best.unit < 0) issues.push('章号或编号单位不同')
  if (best.volume < 0) issues.push('分卷不同')
  if (position < 0) issues.push('原目录中无法确认本章位置')
  if (runnerUp && best.score - runnerUp.score <= 3) issues.push('多章的匹配依据接近')

  const supported = (best.title > 0 && (best.number > 0 || best.neighbors > 0)) ||
    (best.number > 0 && best.neighbors === 2)
  if (!supported && issues.length === 0) issues.push('匹配依据不足')
  return {
    index: best.index,
    certain: issues.length === 0,
    reasons: [...reasons, ...issues],
    ranked: ranked.map(result => result.index),
  }
}
