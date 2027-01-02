import type { SourceSubscription } from './subscriptions'
import { isPublicHost } from '../validation/publicHost'

export type ListenSource = string
export const sourceId = /^[a-z][a-z0-9_-]{0,39}$/
export const mediaId = /^[a-z0-9_-]{1,180}$/i
export interface ListenOption {
  id: string
  name: string
  hot: string
  version: string
  origin?: string
  special?: boolean
  route?: 'smart' | 'proxy'
  preferProxy?: boolean
  ticket?: string
}
interface StoredOption extends ListenOption { grant?:string }
export interface ListenEntry extends StoredOption {
  enabled: boolean
  previous?: { item: StoredOption; updatedAt: number }
}
export interface ListenConfig {
  url: string
  items: ListenEntry[]
  subscriptions?: SourceSubscription[]
  defaultId?: string
}
export interface ListenService { origin: string; items: ListenOption[]; defaultId?: string }

export function feedUrl(value: string) {
  let url: URL
  try { url = new URL(value) } catch { throw Error('请填写 MoeSource 听书订阅地址') }
  if (url.href.length > 2000 || url.protocol !== 'https:' || !isPublicHost(url.hostname) || url.username || url.password ||
      url.port || url.pathname !== '/listen/index.json' || url.hash)
    throw Error('请使用 MoeSource 的 HTTPS 听书订阅地址')
  if (url.search) {
    const params=url.searchParams
    if (params.has('scope') && !['normal','special'].includes(params.get('scope') || '')) throw Error('听书范围无效')
    if (params.size===1 && params.has('scope')) return url.href
    const modes=['direct','smart','proxy']
    if (!modes.includes(params.get('mode') || '') || !/^[a-f0-9]{64}$/.test(params.get('sig') || ''))
      throw Error('请重新复制完整的听书线路订阅地址')
    for (const [key,value] of params) {
      if (params.getAll(key).length!==1 || (!['mode','sig','scope'].includes(key) &&
          (![...modes,'prefer'].includes(key) || !value.split(',').every(id=>sourceId.test(id))))) throw Error('订阅线路无效')
    }
  }
  return url.href
}

export function readListenConfig(value: unknown): ListenConfig {
  const data = value as ListenConfig
  if (!data || typeof data.url !== 'string' || !Array.isArray(data.items) || data.items.length > 100)
    throw Error('听书订阅无效，最多支持 100 个源')
  const url = data.url ? feedUrl(data.url) : ''
  const subscriptions = data.subscriptions ?? (url ? [{id:1,name:'MoeSource',url}] : [])
  if (!Array.isArray(subscriptions) || subscriptions.length > 100) throw Error('听书订阅数量无效')
  const ids = new Set<number>()
  const feeds = subscriptions.map(s=>{
    if (!s || !Number.isSafeInteger(s.id) || s.id < 1 || ids.has(s.id) ||
        typeof s.name !== 'string' || !s.name.trim() || s.name.length > 100) throw Error('订阅信息无效')
    ids.add(s.id)
    return {id:s.id,name:s.name.trim(),url:feedUrl(s.url)}
  })
  function option(item:StoredOption) {
    if (!item || typeof item.id !== 'string' || !sourceId.test(item.id) ||
        ![item.name,item.hot,item.version].every(v=>typeof v === 'string' && v.trim() && v.length <= 40 && !/[\x00-\x1f]/.test(v)))
      throw Error('听书源信息不完整')
    const link = item.origin ? feedUrl(item.origin+'/listen/index.json') : url
    if (!link) throw Error('缺少听书源服务地址')
    if (item.route!==undefined && (!['proxy','smart'].includes(item.route) || !/^[a-f0-9]{64}$/.test(item.grant || '')))
      throw Error('听书线路授权无效，请重新生成订阅')
    return {id:item.id,name:item.name.trim(),hot:item.hot.trim(),version:item.version.trim(),origin:new URL(link).origin,
      ...(item.route && {route:item.route,grant:item.grant,preferProxy:item.route==='smart' && item.preferProxy===true})}
  }
  const seen = new Set<string>()
  const items = data.items.map(item => {
    const info = option(item)
    if (seen.has(info.id)) throw Error('听书源标识重复')
    seen.add(info.id)
    const old = item.previous
    const previous = old && old.item?.id === info.id && Number.isSafeInteger(old.updatedAt)
      ? {item:option(old.item),updatedAt:old.updatedAt} : undefined
    return {...info, enabled:item.enabled !== false, special:item.special === true, previous}
  })
  const defaultId = items.find(row=>row.id===data.defaultId && row.enabled)?.id
  return {url:feeds[0]?.url || '',items,subscriptions:feeds,defaultId}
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
  /** 可选的带时间戳的歌词正文，仅用于播放，不写入收听进度。 */
  lrc?: string
  /** 由听书服务提供与章节对应的字幕，播放时才读取。 */
  hasLyrics?: boolean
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

// 跨设备只同步作品、章节和播放位置，播放地址和源配置不进入进度。
export interface ListenProgress {
  source: string
  id: string
  title: string
  chapter: ListenChapter
  batch: number
  seconds: number
  ended: boolean
}
export function listenProgress(key: string, input: unknown): ListenProgress | undefined {
  if (!input || typeof input !== 'object') return
  const {source, id, title, chapter, batch, seconds, ended} = input as ListenProgress
  if (typeof source !== 'string' || !sourceId.test(source) || typeof id !== 'string' || !mediaId.test(id) ||
      key !== JSON.stringify([source,id]) || typeof title !== 'string' || !title || title.length > 500 ||
      typeof chapter?.id !== 'string' || !mediaId.test(chapter.id) || typeof chapter.title !== 'string' ||
      !chapter.title || chapter.title.length > 500 || !Number.isSafeInteger(chapter.number) || chapter.number < 1 ||
      !Number.isSafeInteger(batch) || batch < 1 || batch > 500 || !Number.isSafeInteger(seconds) ||
      seconds < 0 || seconds > 10_000_000 || typeof ended !== 'boolean') return
  return {source, id, title, chapter:{id:chapter.id, title:chapter.title, number:chapter.number}, batch, seconds, ended}
}
