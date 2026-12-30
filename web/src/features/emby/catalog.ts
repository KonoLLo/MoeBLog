import type { EmbyClient } from './client'
import type { MediaSource } from './playback'

export interface EmbyItem {
  Id: string
  Name: string
  Type: string
  CollectionType?: string
  ImageTags?: { Primary?: string }
  ProviderIds?: Record<string, string>
  ProductionYear?: number
  Overview?: string
  Genres?: string[]
  CommunityRating?: number
  RunTimeTicks?: number
  UserData?: {
    PlaybackPositionTicks?: number
    Played?: boolean
    IsFavorite?: boolean
    UnplayedItemCount?: number
    LastPlayedDate?: string
    PlayCount?: number
    PlayedPercentage?: number
  }
  SeriesName?: string
  SeriesId?: string
  SeasonId?: string
  ParentIndexNumber?: number
  IndexNumber?: number
  MediaSources?: MediaSource[]
}

interface QueryResult {
  Items: EmbyItem[]
  TotalRecordCount?: number
}

const pageSize = 24
const images = { EnableImageTypes: 'Primary', ImageTypeLimit: 1 }

function validId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value)
}

function id(value: string) {
  if (!validId(value)) throw new Error('Emby 标识无效')
  return encodeURIComponent(value)
}

function validItem(item: EmbyItem) {
  return validId(item?.Id) && typeof item.Name === 'string' && typeof item.Type === 'string'
}

function rows(result: QueryResult, types?: string[]) {
  if (!Array.isArray(result?.Items)) throw new Error('Emby 列表格式无效')
  return result.Items.filter(item => validItem(item) && (!types || types.includes(item.Type)))
}

function pagination(page: number) {
  if (!Number.isSafeInteger(page) || page < 1) throw new Error('页码无效')
  return { StartIndex: (page - 1) * pageSize, Limit: pageSize }
}

function paged(result: QueryResult, types: string[], limit = pageSize) {
  const items = rows(result, types)
  const total = result.TotalRecordCount
  return {
    items,
    pages: total && total > 0 ? Math.ceil(total / pageSize) : 0,
    hasNext: result.Items.length === limit,
  }
}

export async function libraries(client: EmbyClient, signal: AbortSignal) {
  const result = await client.get<QueryResult>(`/Users/${id(client.userId)}/Views`, {
    IncludeExternalContent: false,
  }, signal)
  return rows(result).filter(item => !item.CollectionType ||
    ['movies', 'tvshows', 'mixed', 'homevideos'].includes(item.CollectionType.toLowerCase()))
}

const resumeLimit = 12

export async function resumeItems(client: EmbyClient, signal: AbortSignal) {
  const types = ['Movie', 'Episode', 'Video']
  const result = await client.get<QueryResult>(`/Users/${id(client.userId)}/Items/Resume`, {
    MediaTypes: 'Video', IncludeItemTypes: types.join(','), Fields: 'Overview,UserDataLastPlayedDate', EnableUserData: true, Limit: resumeLimit, ...images,
  }, signal)
  return rows(result, types).slice(0, resumeLimit)
}

// 仅从当前用户的继续观看中移除。保留播放位置、已看标记和追剧收藏。
export async function hideFromResume(client: EmbyClient, itemId: string, signal: AbortSignal) {
  const path = `/Users/${id(client.userId)}/Items/${id(itemId)}/HideFromResume?Hide=true`
  const result = await client.post<{ ItemId?: string; HideFromResume?: boolean } | undefined>(path, undefined, signal)
  if ((result?.ItemId && String(result.ItemId) !== itemId) || result?.HideFromResume === false) {
    throw new Error('Emby 未确认移除观看记录')
  }
}

export async function browse(client: EmbyClient, library: string, term: string, page: number, signal: AbortSignal,
  following = false, count = 1) {
  if (!Number.isSafeInteger(count) || count < 1) throw new Error('页数无效')
  const range = pagination(page)
  range.Limit *= count
  const types = following ? ['Series'] : ['Movie', 'Series', 'Video']
  const result = await client.get<QueryResult>(`/Users/${id(client.userId)}/Items`, {
    ParentId: library === '' ? undefined : id(library),
    SearchTerm: term.trim() || undefined,
    ...(following ? { IsFavorite: true, Fields: 'ProviderIds' } : {}),
    Recursive: true,
    IncludeItemTypes: types.join(','),
    SortBy: 'SortName', SortOrder: 'Ascending',
    EnableUserData: true, ...images, ...range,
  }, signal)
  const batch = paged(result, types, range.Limit)
  if (following) batch.items = batch.items.filter(item => item.UserData?.IsFavorite !== false)
  return { ...batch, total: result.TotalRecordCount }
}

export async function nextUp(client: EmbyClient, signal: AbortSignal) {
  const result = await client.get<QueryResult>('/Shows/NextUp', {
    UserId: id(client.userId), Limit: 50, EnableImages: false, EnableUserData: false,
  }, signal)
  const bySeries = new Map<string, EmbyItem>()
  for (const episode of rows(result, ['Episode'])) {
    if (validId(episode.SeriesId) && !bySeries.has(episode.SeriesId)) bySeries.set(episode.SeriesId, episode)
  }
  return bySeries
}

export function seriesId(item: EmbyItem) {
  if (item.Type === 'Episode' && item.SeriesId === item.Id) return undefined
  const value = item.Type === 'Series' ? item.Id : item.Type === 'Episode' ? item.SeriesId : undefined
  return validId(value) ? value : undefined
}

export function unwatched(item: EmbyItem) {
  const count = item.UserData?.UnplayedItemCount
  if (item.Type !== 'Series' || count == null || !Number.isSafeInteger(count) || count < 0) return ''
  return count ? count + ' 集未看' : '已看完'
}

export async function setFavorite(client: EmbyClient, series: string, enabled: boolean, signal: AbortSignal) {
  const path = `/Users/${id(client.userId)}/FavoriteItems/${id(series)}`
  type Result = { IsFavorite?: boolean; ItemId?: string } | undefined
  const result = enabled ? await client.post<Result>(path, undefined, signal) : await client.delete<Result>(path, signal)
  if (result && ((result.ItemId && result.ItemId !== series) || result.IsFavorite !== enabled)) {
    throw new Error('Emby 未确认追剧状态')
  }
}

export async function itemDetail(client: EmbyClient, itemId: string, signal: AbortSignal) {
  const item = await client.get<EmbyItem>(`/Users/${id(client.userId)}/Items/${id(itemId)}`, undefined, signal)
  if (!validItem(item) || item.Id !== itemId) throw new Error('Emby 条目无效')
  return item
}

export async function seasons(client: EmbyClient, seriesId: string, signal: AbortSignal) {
  const result = await client.get<QueryResult>(`/Shows/${id(seriesId)}/Seasons`, {
    UserId: id(client.userId), EnableImages: false,
  }, signal)
  return rows(result, ['Season'])
}

export async function episodes(client: EmbyClient, seriesId: string, seasonId: string | number, page: number,
  signal: AbortSignal, startItemId?: string) {
  if (typeof seasonId === 'number' && (!Number.isSafeInteger(seasonId) || seasonId < 0)) throw new Error('季号无效')
  const result = await client.get<QueryResult>(`/Shows/${id(seriesId)}/Episodes`, {
    UserId: id(client.userId),
    ...(typeof seasonId === 'number' ? { Season: seasonId } : { SeasonId: id(seasonId) }),
    ...(startItemId ? { StartItemId: id(startItemId) } : {}),
    Fields: 'Overview', EnableUserData: true, EnableImages: false, ...pagination(page),
  }, signal)
  return paged(result, ['Episode'])
}

export function kind(item: EmbyItem) {
  return item.Type === 'Movie' ? '电影' : item.Type === 'Series' ? '剧集' : '视频'
}

export function timeLabel(ticks?: number) {
  if (!ticks || !Number.isFinite(ticks) || ticks < 0) return ''
  const seconds = Math.floor(ticks / 10_000_000)
  const pad = (n: number) => String(n).padStart(2, '0')
  const hours = Math.floor(seconds / 3600)
  return (hours ? hours + ':' : '') + pad(Math.floor(seconds / 60) % 60) + ':' + pad(seconds % 60)
}
