import { listenProgress, sourceId, mediaId } from '@shared/media/listen'
import type { Bookmark, Snapshot } from '@/lib/shelfTypes'
import { itemKey } from './shelfUpdates'
type Kind = 'book' | 'comic' | 'listen'
type Store = Pick<Storage,'getItem'|'setItem'|'removeItem'>
const keys = (kind:Kind) => ['moe.shelf.'+kind,'moe.shelf.'+kind+'.pos','moehub_'+kind+'_progress']
const dictionary = (value:unknown) => !!value && typeof value==='object' && !Array.isArray(value)
const text = (s:unknown) => typeof s==='string' && !!s.trim()

function localData(kind:Kind, store:Store) {
  let values: unknown[]
  try {
    values = keys(kind).map((key,i) => JSON.parse(store.getItem(key) || (i?'{}':'[]')))
  } catch {
    throw Error('无法读取本地阅读记录，原数据未修改')
  }
  const [items, positions, history] = values
  if (!Array.isArray(items) || !dictionary(positions) || !dictionary(history) ||
      items.some(item => !dictionary(item))) {
    throw Error('本地阅读记录格式异常，原数据未修改')
  }
  return {version:1,kind,items,positions:positions as Record<string,unknown>,history:history as Record<string,unknown>}
}

export function readBackup(kind:Kind, store:Store) {
  const data=localData(kind,store)
  // The portable backup only includes guest progress, never the owner's marker.
  for(const item of data.items) if (item.snapshot) delete item.snapshot.ownerPending
  return data
}

function savedDirectory(data?:Snapshot):Snapshot|undefined {
  if (!data) return
  const valid=(id:unknown)=>typeof id==='string'&&/^[0-9a-z]{1,7}-[0-9a-z]{1,7}$/.test(id)
  if (!Array.isArray(data.ids)||!data.ids.length||!data.ids.every(valid)||
    !text(data.latest)||!Number.isFinite(data.updatedAt)) throw Error('追更记录格式有误')
  const ids=new Set(data.ids)
  if(ids.size!==data.ids.length) throw Error('追更章节重复')
  for(const list of [data.inserted,data.guestPending]) if(list!==undefined&&
    (!Array.isArray(list)||!list.every(id=>ids.has(id)))) throw Error('未读记录格式有误')
  if (data.aliases!==undefined && (!dictionary(data.aliases)||
    Object.entries(data.aliases).some(([k,v])=>!valid(k)||!ids.has(v)))) throw Error('章节别名格式有误')
  return {ids:data.ids,latest:data.latest,updatedAt:data.updatedAt,checkedAt:0,
    inserted:data.inserted,aliases:data.aliases,guestPending:data.guestPending}
}

function metadata(item:Bookmark,kind:Kind) {
  const result:Partial<Bookmark>={snapshot:savedDirectory(item.snapshot)}
  if (text(item.group)) result.group=item.group?.slice(0,32)
  if (text(item.author)) result.author=item.author
  if (Number.isFinite(item.addedAt)) result.addedAt=item.addedAt
  if (item.pinned===true) result.pinned=true
  if (kind!=='comic' && item.finished===true) result.finished=true
  if (kind==='comic') {
    if (item.later===true) result.later=true
    if (Array.isArray(item.tags)) result.tags=item.tags.filter(text).slice(0,48)
    if (Array.isArray(item.pictures)) result.pictures=item.pictures.map(p=>{
      if (!text(p?.chapter)||typeof p.label!=='string'||!Number.isSafeInteger(p.page)||p.page<0) throw Error('图片索引有误')
      return {chapter:p.chapter,label:p.label,page:p.page}
    })
  }
  if (item.issue) result.issue='待重新检查'
  return result
}

export function importBackup(kind:Kind, raw:string, store:Store) {
  const data = JSON.parse(raw)
  if (data?.version!==1 || data.kind!==kind || !Array.isArray(data.items) ||
      !dictionary(data.positions) || !dictionary(data.history)) throw Error('备份类型或版本不匹配')
  const current = localData(kind,store)
  const seen = new Set(current.items.map(itemKey))
  for (const b of data.items) {
    if (!text(b?.source) || !text(b.id) || !text(b.title)) throw Error('收藏格式有误')
    if (kind==='listen' && (!sourceId.test(b.source) || !mediaId.test(b.id))) throw Error('听书收藏格式有误')
    const key = itemKey(b)
    if (seen.has(key)) continue
    seen.add(key)
    current.items.push({...metadata(b,kind),source:b.source,id:b.id,title:b.title,sub:typeof b.sub==='string'?b.sub:'',
      cover:typeof b.cover==='string' && /^https?:\/\//i.test(b.cover)?b.cover:undefined})
  }
  for (const [key,pos] of Object.entries(data.positions)) {
    if (!key.startsWith('[') || typeof pos!=='number' || !Number.isFinite(pos) || pos<0) throw Error('位置格式有误')
  }
  for (const [key,item] of Object.entries<any>(data.history)) {
    const valid = kind==='listen' ? listenProgress(key,item) : kind==='book' ? text(item?.bookUrl) && typeof item.chapter==='string' && Number.isInteger(item.srcIndex)
      : text(item?.sourceKey) && text(item.comicId) && typeof item.ep==='string'
    if (!valid || !Number.isFinite(item.at) || typeof item.title!=='string' || ['__proto__','constructor','prototype'].includes(key))
      throw Error('阅读记录格式有误')
    if (!Object.hasOwn(current.history,key)) current.history[key]=item
  }
  // Keep local positions on conflicts, including the most recent 500 entries.
  const positions = Object.fromEntries([...Object.entries(data.positions).filter(([key])=>!Object.hasOwn(current.positions,key)),
    ...Object.entries(current.positions)].slice(-500))
  const names = keys(kind)
  const previous = names.map(k=>store.getItem(k))
  const values = [current.items,positions,current.history].map(v=>JSON.stringify(v))
  let written=0
  try {
    for (;written<names.length;written++) store.setItem(names[written],values[written])
  } catch {
    let restored = true
    while(written>0) {
      const i=--written
      const old=previous[i]
      try {
        if(old===null) store.removeItem(names[i])
        else store.setItem(names[i],old)
      } catch { restored = false }
    }
    throw Error(restored ? '浏览器存储空间不足，导入已取消' : '导入中断且部分本地记录无法恢复，请保留备份文件')
  }
}

// Validate a file without staging private administrator data in guest storage.
export function backupBookmarks(kind: Kind, raw: string): Bookmark[] {
  const staged = new Map<string,string>()
  const store: Store = {
    getItem: k => staged.get(k) ?? null,
    setItem: (k,v) => { staged.set(k,v) },
    removeItem: k => { staged.delete(k) },
  }
  importBackup(kind, raw, store)
  return localData(kind,store).items
}
