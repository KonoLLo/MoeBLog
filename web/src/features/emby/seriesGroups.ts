import type { EmbyItem } from './catalog'
import { splitSeason } from '../video/seasonGroups'

export type SeasonLists = ReadonlyMap<string, EmbyItem[]>
const providers = ['Tmdb', 'Tvdb', 'Imdb']

function candidates(items: EmbyItem[]) {
  const groups = new Map<string, EmbyItem[]>()
  for (const item of items) {
    const title = splitSeason(item.Name).title.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ')
    if (!title) continue
    const group = groups.get(title) ?? []
    group.push(item)
    groups.set(title, group)
  }
  // 同名翻拍或不同作品。能查到明确冲突的外部编号时，宁可分开显示。
  return [...groups.values()].filter(group => group.length > 1 && !providers.some(provider =>
    new Set(group.map(item => item.ProviderIds?.[provider]).filter(Boolean)).size > 1))
}

export function seasonLookups(items: EmbyItem[]) {
  return candidates(items).flat().filter(item => !splitSeason(item.Name).number)
}

function seasonNumbers(item: EmbyItem, lists: SeasonLists) {
  const named = splitSeason(item.Name).number
  if (named) return [named]
  const numbers = (lists.get(item.Id) || []).map(season =>
    season.IndexNumber ?? splitSeason('剧集 ' + season.Name).number ?? 0)
  return [...new Set(numbers.filter(n => Number.isSafeInteger(n) && n > 0))].sort((a,b) => a - b)
}

/** 仅组合能够区分的季。保留每个影库条目的真实 Id，播放、追剧操作都由原条目处理。 */
export function seriesGroups(items: EmbyItem[], lists: SeasonLists) {
  const groups = []
  for (const group of candidates(items)) {
    const parts = group.map(item => ({ item, numbers: seasonNumbers(item, lists) }))
    const known = parts.flatMap(part => part.numbers)
    if (new Set(known).size !== known.length) continue
    const missing = parts.filter(part => !part.numbers.length)
    const first = group[0]
    const sameId = providers.some(key => first.ProviderIds?.[key] &&
      group.every(item => item.ProviderIds?.[key] === first.ProviderIds?.[key]))
    const sameArt = first.ImageTags?.Primary &&
      group.every(item => item.ImageTags?.Primary === first.ImageTags?.Primary)
    if (missing.length === 1 && known.includes(2) && !known.includes(1) &&
      parts.some(part => splitSeason(part.item.Name).number === 2) &&
      group.every(item => !item.ProductionYear || !missing[0].item.ProductionYear ||
        item.ProductionYear >= missing[0].item.ProductionYear)) {
      missing[0].numbers = [1]
    } else if (missing.length && !sameId && !sameArt) continue

    parts.sort((a, b) => (a.numbers[0] ?? Infinity) - (b.numbers[0] ?? Infinity))
    const members = parts.map(({ item, numbers }, i) => ({
      item, label: numbers.length ? '第 ' + numbers.join('、') + ' 季' : '分部 ' + (i + 1),
    }))
    const count = parts.every(part => part.numbers.length)
      ? parts.reduce((n, part) => n + part.numbers.length, 0) + ' 季' : parts.length + ' 个分部'
    groups.push({ firstId: first.Id, title: splitSeason(first.Name).title, members, count })
  }
  return groups
}
