import { clearEmbyShelfCache, EMBY_SHELF_KEY } from '@/lib/embyShelfStorage'
import { hashText } from '@/lib/sessionCache'
import type { EmbyItem } from './catalog'
import type { EmbyClient } from './client'

export const SHELF_TTL = 5 * 60_000
export const SEASON_TTL = 24 * 60 * 60_000
export type ShelfSnapshot = {
  at: number
  series: EmbyItem[]
  total: number
  pages: number
  more: boolean
  next: Map<string, EmbyItem>
  seasons: Map<string, { at: number; items: EmbyItem[] }>
}

type Client = Pick<EmbyClient, 'base' | 'userId'>
const maxLength = 512 * 1024
const maxPages = 32
const validId = (value: unknown): value is string => typeof value === 'string' && /^[\w-]{1,128}$/.test(value)
const count = (value?: number) => value != null && Number.isSafeInteger(value) && value >= 0
const usable = (at: number, now: number) => count(at) && at > 0 && at <= now && now - at < SEASON_TTL

function scope(client: Client, serverId: string) {
  if (!validId(serverId) || !validId(client.userId) || !client.base) throw Error()
  return [serverId, client.userId, hashText(client.base)].join(':')
}

// 读写都重新投影。封面只留标签，实际图片地址由当前连接生成。
function displayItem(source: EmbyItem, type: 'Series' | 'Episode' | 'Season'): EmbyItem {
  const { Id, Name, Type, IndexNumber, ParentIndexNumber } = source
  if (Type !== type || !validId(Id) || typeof Name !== 'string' || Name.length > 300 ||
    /:\/\/|^(?:\/|\\|[a-z]:\\)|[\r\n]|(?:api_key|access_token)=/i.test(Name)) throw Error()
  const item: EmbyItem = { Id, Name, Type }
  if (type !== 'Series') {
    if (count(IndexNumber)) item.IndexNumber = IndexNumber
    if (type === 'Episode' && count(ParentIndexNumber)) item.ParentIndexNumber = ParentIndexNumber
    return item
  }
  if (count(source.ProductionYear)) item.ProductionYear = source.ProductionYear
  if (count(source.RunTimeTicks)) item.RunTimeTicks = source.RunTimeTicks
  const tag = source.ImageTags?.Primary
  if (validId(tag)) item.ImageTags = { Primary: tag }
  for (const key of ['Imdb', 'Tmdb', 'Tvdb']) {
    const value = source.ProviderIds?.[key]
    if (validId(value)) (item.ProviderIds ??= {})[key] = value
  }
  const data = source.UserData
  if (data) {
    if (data.IsFavorite === false) throw Error()
    const user: NonNullable<EmbyItem['UserData']> = {}
    for (const key of ['Played', 'IsFavorite'] as const) if (typeof data[key] === 'boolean') user[key] = data[key]
    for (const key of ['UnplayedItemCount', 'PlayCount', 'PlaybackPositionTicks'] as const) {
      if (count(data[key])) user[key] = data[key]
    }
    const pct = data.PlayedPercentage
    if (typeof pct === 'number' && pct >= 0 && pct <= 100) user.PlayedPercentage = pct
    const date = data.LastPlayedDate
    if (typeof date === 'string' && /^[\dTZ:.+-]{1,40}$/.test(date) && Number.isFinite(Date.parse(date))) {
      user.LastPlayedDate = date
    }
    item.UserData = user
  }
  return item
}

function clean(snapshot: ShelfSnapshot): ShelfSnapshot {
  const now = Date.now()
  const { at, total, pages, more } = snapshot
  if (!usable(at, now) || !count(total) || !count(pages) || pages > maxPages || typeof more !== 'boolean' ||
    !Array.isArray(snapshot.series) || snapshot.series.length > Math.min(total, maxPages * 24)) throw Error()
  const series = snapshot.series.map(item => displayItem(item, 'Series'))
  const ids = new Set(series.map(item => item.Id))
  if (ids.size !== series.length) throw Error()
  const next: ShelfSnapshot['next'] = new Map()
  const seasons: ShelfSnapshot['seasons'] = new Map()
  let seasonCount = 0
  for (const id of ids) {
    const episode = snapshot.next.get(id)
    if (episode && episode.SeriesId === id) next.set(id, { ...displayItem(episode, 'Episode'), SeriesId: id })
    const list = snapshot.seasons.get(id)
    if (!list || !usable(list.at, now)) continue
    if (!Array.isArray(list.items) || seasonCount + list.items.length > 2048) throw Error()
    seasonCount += list.items.length
    seasons.set(id, { at: list.at, items: list.items.map(item => displayItem(item, 'Season')) })
  }
  return { at, series, total, pages, more, next, seasons }
}

export function readShelfCache(client: Client, serverId: string): ShelfSnapshot | undefined {
  try {
    const raw = sessionStorage.getItem(EMBY_SHELF_KEY)
    if (raw === null) return
    if (raw.length > maxLength) throw Error()
    const data = JSON.parse(raw)
    if (data.scope !== scope(client, serverId) || !Array.isArray(data.next) || !Array.isArray(data.seasons)) throw Error()
    return clean({ ...data, next: new Map(data.next), seasons: new Map(data.seasons) })
  } catch { clearEmbyShelfCache() }
}

export function writeShelfCache(client: Client, serverId: string, snapshot: ShelfSnapshot): void {
  try {
    const { next, seasons, ...data } = clean(snapshot)
    const raw = JSON.stringify({ scope: scope(client, serverId), ...data, next: [...next], seasons: [...seasons] })
    if (raw.length > maxLength) throw Error()
    sessionStorage.setItem(EMBY_SHELF_KEY, raw)
  } catch { clearEmbyShelfCache() }
}
