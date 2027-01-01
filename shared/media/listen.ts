import { isPublicHost } from '../validation/publicHost'

export type ListenSource = string
export const sourceId = /^[a-z][a-z0-9_-]{0,39}$/
export const mediaId = /^[a-z0-9_-]{1,180}$/i
export interface ListenOption {
  id: string
  name: string
  hot: string
  version: string
}
export interface ListenEntry extends ListenOption { enabled: boolean }
export interface ListenConfig { url: string; items: ListenEntry[] }
export interface ListenService { origin: string; items: ListenOption[] }

export function feedUrl(value: string) {
  let url: URL
  try { url = new URL(value) } catch { throw Error('请填写 MoeSource 听书订阅地址') }
  if (url.protocol !== 'https:' || !isPublicHost(url.hostname) || url.username || url.password ||
      url.port || url.pathname !== '/listen/index.json' || url.search || url.hash)
    throw Error('请使用以 /listen/index.json 结尾的公开 HTTPS 订阅地址')
  return url.href
}

export function readListenConfig(value: unknown): ListenConfig {
  const data = value as ListenConfig
  if (!data || typeof data.url !== 'string' || !Array.isArray(data.items) || data.items.length > 100)
    throw Error('听书订阅无效，最多支持 100 个源')
  if (!data.url && !data.items.length) return {url:'', items:[]}
  const seen = new Set<string>()
  const items = data.items.map(item => {
    if (!item || typeof item.id !== 'string' || !sourceId.test(item.id) || seen.has(item.id) ||
        ![item.name,item.hot,item.version].every(v=>typeof v === 'string' && v.trim() && v.length <= 40 && !/[\x00-\x1f]/.test(v)))
      throw Error('听书源信息不完整或有重复标识')
    seen.add(item.id)
    return {id:item.id, name:item.name.trim(), hot:item.hot.trim(), version:item.version.trim(), enabled:item.enabled !== false}
  })
  return {url:feedUrl(data.url),items}
}

export interface ListenBook {
  source: ListenSource
  id: string
  title: string
  cover: string
  sourceName?: string
  author: string
  teller: string
}
export interface ListenChapter {
  id: string
  number: number
  title: string
}
export interface ListenDetail {
  book: ListenBook
  intro: string
  count: number
  chapters: ListenChapter[]
  batchSize?: number
  batch: number
  batches: number
}
export interface ListenList { items: ListenBook[]; more: boolean }
