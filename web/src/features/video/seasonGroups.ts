import type { VideoShelfItem } from '@shared/media/videoShelf'

export type PublicSeries = VideoShelfItem & {
  seasons?: { label: string; item: VideoShelfItem }[]
}

export function selectedSeason(row: PublicSeries, vodId = row.vodId) {
  const seasons = row.seasons
  return seasons?.find(part => part.item.vodId === vodId)?.item
    ?? seasons?.find(part => part.item.vodId === row.vodId)?.item ?? row
}

// 语言标签是片名的一部分。解析前暂时移开，避免把国语、粤语等版本归为一组。
const language = /\s*[(（【\[]?(?:汉语普通话|普通话|国粤双语|双语|原声|[国粤日英韩泰德法俄西]语)(?:配音)?版?[)）】\]]?$/u
const season = /(?:第\s*([0-9０-９]{1,3}|[一二三四五六七八九两十]{1,3})\s*季|(?<![a-z0-9])s(?:eason)?\s*([0-9０-９]{1,3}))$/iu
const brackets = new Map([[')', '('], ['）', '（'], [']', '['], ['】', '【']])

function seasonNumber(value: string) {
  const digits = '一二三四五六七八九'
  const n = value.normalize('NFKC').replace('两', '二')
  if (/^\d+$/.test(n)) return Number(n)
  if (n.length === 1 && n !== '十') return digits.indexOf(n) + 1
  if (!/^[一二三四五六七八九]?十[一二三四五六七八九]?$/.test(n)) return 0
  const [tens, units] = n.split('十')
  return (tens ? digits.indexOf(tens) + 1 : 1) * 10 + (units ? digits.indexOf(units) + 1 : 0)
}

export function splitSeason(name: string): { title: string; number?: number } {
  const title = name.trim()
  const suffix = title.match(language)?.[0] ?? ''
  const stem = title.slice(0, title.length - suffix.length).trimEnd()
  const open = brackets.get(stem.slice(-1))
  const match = (open ? stem.slice(0, -1).trimEnd() : stem).match(season)
  if (!match) return { title }
  let base = stem.slice(0, match.index).trimEnd()
  if (open) {
    if (!base.endsWith(open)) return { title }
    base = base.slice(0, -1).trimEnd()
  }
  base = base.replace(/[\s·:_：-]+$/u, '')
  const number = seasonNumber(match[1] || match[2])
  if (!base || !number || season.test(base)) return { title }
  return { title: base + suffix, number }
}

type Entry = { item: VideoShelfItem; index: number; title: string; number?: number }

function inferFirstSeason(group: Entry[]) {
  const unmarked = group.filter(entry => entry.number == null)
  const second = group.find(entry => entry.number === 2)
  if (unmarked.length !== 1 || !second || group.some(entry => entry.number === 1)) return false
  // 有明确年代冲突的同名重拍或新版不能当作首季。
  const a = unmarked[0].item.year
  const b = second.item.year
  return !/^\d{4}$/.test(a) || !/^\d{4}$/.test(b) || a <= b
}

function combine(entries: Entry[], lastPlayed: (item: VideoShelfItem) => number): PublicSeries {
  entries.sort((a, b) => (a.number ?? 1) - (b.number ?? 1))
  const seasons = entries.map(({ number, item }) => ({ label: '第 ' + (number ?? 1) + ' 季', item }))
  const items = entries.map(entry => entry.item)
  let latest = 0
  let recent: VideoShelfItem | undefined
  for (const item of items) {
    const played = lastPlayed(item)
    if (Number.isFinite(played) && played > latest) {
      latest = played
      recent = item
    }
  }
  const main = recent ?? items.find(item => item.status === 'watching') ?? items.find(item => item.newEpisodes)
    ?? items.find(item => item.status !== 'finished') ?? items[0]
  return {
    ...main, name: entries[0].title, seasons, updatedAt: Math.max(...items.map(item => item.updatedAt)),
    episodeCount: items.reduce((sum, item) => sum + item.episodeCount, 0),
    newEpisodes: items.reduce((sum, item) => sum + item.newEpisodes, 0),
    status: items.every(item => item.status === 'finished') ? 'finished'
      : items.every(item => item.status === 'want') ? 'want' : 'watching',
  }
}

/** 仅用于展示，查更、编辑和移除仍使用 seasons 中的原始收藏。 */
export function groupPublicSeasons(items: VideoShelfItem[], lastPlayed: (item: VideoShelfItem) => number): PublicSeries[] {
  const groups = new Map<string, Entry[]>()
  items.forEach((item, index) => {
    const part = splitSeason(item.name)
    const key = JSON.stringify([item.siteId, part.title.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ')])
    const group = groups.get(key) ?? []
    group.push({ item, index, ...part })
    groups.set(key, group)
  })

  const rows: (PublicSeries | undefined)[] = [...items]
  for (const group of groups.values()) {
    if (group.length < 2) continue
    const numbered = group.filter(entry => entry.number != null)
    // 同季多份片源无法判断对应关系。
    if (new Set(numbered.map(entry => entry.number)).size !== numbered.length) continue
    const members = inferFirstSeason(group) ? group : numbered
    if (members.length < 2) continue
    const first = members[0].index
    for (const { index } of members) rows[index] = undefined
    rows[first] = combine(members, lastPlayed)
  }
  return rows.filter((row): row is PublicSeries => !!row)
}
