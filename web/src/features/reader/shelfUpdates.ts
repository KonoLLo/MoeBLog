import { computed, onScopeDispose, ref } from 'vue'
import type { useShelf } from './readerLocal'
import type { Bookmark, Snapshot } from '@/lib/shelfTypes'
import { toast } from '@/lib/toast'
import { raceAbort } from '@/lib/abort'

export type ShelfScan = {
  chapters: { key: string; title: string; aliases?: string[]; readTitle?:string }[]
  warning?: string
  title?: string
  cover?: string
  author?: string
  tags?: string[]
  finished?: boolean
  updatedAt?: number
}
export type ShelfItem = Bookmark & { resume?: boolean; readKey?: string; readTitle?: string; readAt?: number }
export type Scanner = (entry: Bookmark, signal: AbortSignal) => Promise<ShelfScan>
export type LibraryTools = { shelf: ReturnType<typeof useShelf>; scan: Scanner }
export const itemKey = (entry: Pick<Bookmark, 'source' | 'id'>) => JSON.stringify([entry.source,entry.id])
const CACHE_MS = 5 * 60_000

type ShelfRow = ShelfItem & { index: number }
const timestamp = (at?: number) => at != null && Number.isFinite(at) && at > 0 ? at : 0

// 只排序展示行。打开作品、续读和图片索引仍用原书架的下标。
export function compareShelfRows(a: ShelfRow, b: ShelfRow) {
  return Number(!!b.pinned) - Number(!!a.pinned)
    || timestamp(b.readAt) - timestamp(a.readAt)
    || timestamp(b.addedAt) - timestamp(a.addedAt)
    || a.index - b.index
}

// Compact local fingerprints keep long chapter URLs out of localStorage.
// Compare the full source-scoped position key, including the volume if present.
export function chapterId(key:string) {
  let a=2166136261, b=5381
  for (let i=0;i<key.length;i++) {
    const n=key.charCodeAt(i)
    a=Math.imul(a^n,16777619)
    b=Math.imul(b,33)^n
  }
  return (a>>>0).toString(36)+'-'+(b>>>0).toString(36)
}

function snapshot(scan:ShelfScan, old?:Snapshot, now=Date.now()):Snapshot {
  if (scan.warning || !scan.chapters.length) throw Error('目录不完整')
  const ids:string[]=[], aliases:Record<string,string>={}
  const known=new Set(old?.ids)
  const seen=new Set<string>()
  for (const chapter of scan.chapters) {
    if (!chapter.key) throw Error('章节标识缺失')
    const keys=[chapter.key,...chapter.aliases??[]].map(chapterId)
    const id=keys.find(k=>known.has(k)) ?? keys.map(k=>old?.aliases?.[k]).find(Boolean) ?? keys[0]
    if (seen.has(id)) throw Error('章节标识重复')
    ids.push(id)
    seen.add(id)
    for (const k of keys) {
      if ((k!==id && seen.has(k)) || (aliases[k] && aliases[k]!==id)) throw Error('章节标识重复')
      if (k!==id) aliases[k]=id
    }
  }
  if (old?.ids.some(id=>!seen.has(id))) throw Error('目录缺少原章节')
  const added=ids.filter(id=>!known.has(id))
  const earlier=old ? ids.slice(0,ids.indexOf(old.ids[old.ids.length-1])).filter(id=>!known.has(id)) : []
  const inserted=[...old?.inserted??[],...earlier]
  const time=scan.updatedAt && scan.updatedAt<=now && scan.updatedAt>0 ? scan.updatedAt : undefined
  const latest=scan.chapters[ids.length-1].title || '未命名章节'
  return {ids,latest,checkedAt:now,updatedAt:old && added.length ? Math.max(time||now,old.updatedAt) : Math.max(old?.updatedAt||0,time||0),
    aliases:Object.keys(aliases).length ? aliases : undefined,
    inserted:inserted.length ? inserted : undefined,
    guestPending:old?.guestPending && [...old.guestPending,...added],
    ownerPending:old?.ownerPending && [...old.ownerPending,...added]}
}

function unread(item:ShelfItem, positions:Set<string>, owner:boolean) {
  const data=item.snapshot
  if (!data) return
  const pending=owner ? data.ownerPending : data.guestPending
  const read=new Set(positions)
  if (item.readKey) read.add(chapterId(item.readKey))
  else if (item.readTitle) read.add(chapterId('legacy:'+item.readTitle))
  for (const [alias,id] of Object.entries(data.aliases??{})) if (read.has(alias)) read.add(id)
  let last=-1
  data.ids.forEach((id,i)=>{if(read.has(id))last=i})
  const inserted=new Set(data.inserted)
  const remaining=pending && new Set(pending)
  return data.ids.filter((id,i)=>(!remaining||remaining.has(id)) &&
    (i>last || (inserted.has(id)&&!read.has(id)))).length
}

export function useShelfUpdates(tools:LibraryTools, items:()=>ShelfItem[]) {
  const {shelf,scan}=tools
  const busy=ref(false), status=ref(''), checking=ref(new Set<string>())
  const positions=computed(()=>new Set(Object.keys(shelf.positions.value).map(chapterId)))
  const rows=computed(()=>items().map((item,index)=>({
    ...item,index,key:itemKey(item),unread:unread(item,positions.value,shelf.isOwner.value),
  })))
  function mark(keys:Set<string>) {
    shelf.edit(keys,item=>{
      if (!item.snapshot || item.issue) return item
      const field=shelf.isOwner.value?'ownerPending':'guestPending'
      return {...item,snapshot:{...item.snapshot,[field]:[]}}
    })
  }
  let active:AbortController | undefined
  function cancel(){
    active?.abort()
    active=undefined
    busy.value=false
    checking.value.clear()
    status.value='已取消，已完成的结果已保留'
  }
  onScopeDispose(()=>active?.abort())
  async function check(keys?:Set<string>,force=false) {
    if (busy.value) return
    const controller=new AbortController()
    active=controller
    const {signal}=controller
    const tasks=shelf.items.value.filter(b=>(!keys||keys.has(itemKey(b)))&&(force||!b.finished))
    const total=tasks.length
    let done=0,failed=0,cached=0
    busy.value=true
    const progress=()=>{status.value='检查中 '+done+' / '+total}
    progress()
    async function next() {
      while(tasks.length && !signal.aborted) {
        const entry=tasks.shift()!
        const key=itemKey(entry)
        const age=Date.now()-(entry.snapshot?.checkedAt||0)
        if (!force&&!entry.issue&&age>=0&&age<CACHE_MS) {
          cached++
        } else {
          checking.value.add(key)
          const request=new AbortController()
          const stop=()=>request.abort()
          signal.addEventListener('abort',stop,{once:true})
          const timer=setTimeout(stop,60_000)
          try {
            const result=await raceAbort(scan(entry,request.signal),request.signal)
            if (request.signal.aborted) throw Error()
            if (result.warning || !result.chapters.length) throw Error(result.warning||'目录不完整')
            const current=shelf.items.value.find(x=>itemKey(x)===key)
            if (!current || current.addedAt!==entry.addedAt) {
              done++
              progress()
              continue
            }
            const recent=items().find(x=>itemKey(x)===key)
            if (recent?.readTitle && !recent.readKey) {
              const matches=result.chapters.filter(ch=>(ch.readTitle||ch.title)===recent.readTitle)
              if (matches.length===1) (matches[0].aliases??=[]).push('legacy:'+recent.readTitle)
            }
            const data=snapshot(result,current.snapshot)
            if (!shelf.edit(new Set([key]),item=>{
              if (item.addedAt!==entry.addedAt || item.snapshot?.checkedAt!==entry.snapshot?.checkedAt) return item
              return {...item,snapshot:data,issue:undefined,cover:result.cover||item.cover,
                title:result.title||item.title,author:result.author||item.author,tags:result.tags??item.tags,
                finished:item.finished!==entry.finished ? item.finished : result.finished??item.finished}
            })) failed++
          } catch (err) {
            if (signal.aborted) return
            failed++
            const reason=err instanceof Error ? err.message : ''
            const issue=request.signal.aborted?'检查超时':
              ['目录缺少原章节','章节标识缺失','章节标识重复','书源不可用','书籍详情刷新失败','目录刷新失败','不支持听书源'].includes(reason)?reason:
              /目录|章节/.test(reason)?'目录不完整':'检查失败'
            shelf.edit(new Set([key]),item=>item.addedAt===entry.addedAt &&
              item.snapshot?.checkedAt===entry.snapshot?.checkedAt ? {...item,issue}:item)
          } finally {
            stop()
            clearTimeout(timer)
            signal.removeEventListener('abort',stop)
            if(!signal.aborted) checking.value.delete(key)
          }
        }
        if (signal.aborted) return
        done++
        progress()
      }
    }
    await Promise.all([next(),next()])
    if (signal.aborted) return
    busy.value=false
    active=undefined
    status.value=total ? ['已检查 '+done+' 项',cached?'缓存 '+cached+' 项':'',failed?'未完成 '+failed+' 项':''].filter(Boolean).join(' · ')
      : '没有待检查作品，已完结作品可单独刷新'
    if (failed) toast('部分作品未能更新，已保留原记录','err')
  }
  return {rows,mark,check,cancel,busy,status,checking}
}
