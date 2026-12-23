type Kind = 'book' | 'comic'
type Store = Pick<Storage,'getItem'|'setItem'|'removeItem'>
const keys = (kind:Kind) => ['moe.shelf.'+kind,'moe.shelf.'+kind+'.pos','moehub_'+kind+'_progress']
const dictionary = (value:unknown) => !!value && typeof value==='object' && !Array.isArray(value)
const text = (s:unknown) => typeof s==='string' && !!s.trim()

export function readBackup(kind:Kind, store:Store) {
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

export function importBackup(kind:Kind, raw:string, store:Store) {
  const data = JSON.parse(raw)
  if (data?.version!==1 || data.kind!==kind || !Array.isArray(data.items) ||
      !dictionary(data.positions) || !dictionary(data.history)) throw Error('备份类型或版本不匹配')
  const current = readBackup(kind,store)
  const seen = new Set(current.items.map((b:any)=>JSON.stringify([b.source,b.id])))
  for (const b of data.items) {
    if (!text(b?.source) || !text(b.id) || !text(b.title)) throw Error('收藏格式有误')
    const key = JSON.stringify([b.source,b.id])
    if (seen.has(key)) continue
    seen.add(key)
    current.items.push({source:b.source,id:b.id,title:b.title,sub:typeof b.sub==='string'?b.sub:'',
      cover:typeof b.cover==='string' && /^https?:\/\//i.test(b.cover)?b.cover:undefined})
  }
  for (const [key,pos] of Object.entries(data.positions)) {
    if (!key.startsWith('[') || typeof pos!=='number' || !Number.isFinite(pos) || pos<0) throw Error('位置格式有误')
  }
  for (const [key,item] of Object.entries<any>(data.history)) {
    const valid = kind==='book' ? text(item?.bookUrl) && typeof item.chapter==='string' && Number.isInteger(item.srcIndex)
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
