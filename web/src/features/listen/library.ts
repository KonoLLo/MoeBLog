import { computed, effectScope, onScopeDispose, shallowRef, watch } from 'vue'
import { service, listenApi, requestListen, sourceOrigin } from './service'
import { useReadingProgress, useShelf } from '@/features/reader/readerLocal'
import { itemKey, type Scanner } from '@/features/reader/shelfUpdates'
import { useReadingHistory } from '@/features/reader/readingHistory'
import { listenProgress, mediaId, sourceId, type ListenBook, type ListenDetail, type ListenChapter, type ListenProgress } from '@shared/media/listen'
import { listenTo, narration, endListening, type Narration } from '@/features/music/player'
import { listeningNow } from './now'

type Mark = ListenProgress & { at: number }
type Work = Pick<ListenBook, 'source'|'id'>
export function bookmark(b:ListenBook) {
  return {source:b.source, id:b.id, title:b.title, sub:b.sourceName || b.source, cover:b.cover, author:b.teller || b.author}
}

// 旧版不区分登录状态。只迁移到本机，云书架仍需用户主动选择合并。
function migrateLocal() {
  const now = Date.now()
  for (const [old, current] of [['moeblog.listen.shelf.v1','moe.shelf.listen'],['moeblog.listen.recent.v1','moehub_listen_progress']]) {
    try {
      const raw = localStorage.getItem(old)
      if (!raw || localStorage.getItem(current) !== null) continue
      const rows = JSON.parse(raw)
      if (!Array.isArray(rows)) continue
      const next = current.startsWith('moe.shelf.')
        ? rows.filter(b=>typeof b?.title==='string' && typeof b.source==='string' && typeof b.id==='string' &&
          sourceId.test(b.source) && mediaId.test(b.id))
          .map((b,i)=>({...bookmark(b),addedAt:now-i}))
        : Object.fromEntries(rows.flatMap((r,i)=>{
          if (!r?.book) return []
          const key = itemKey(r.book)
          const value = listenProgress(key,{...r,...r.book})
          return value ? [[key,{...value,at:now-i}]] : []
        }))
      if (Object.keys(next).length) localStorage.setItem(current, JSON.stringify(next))
    } catch { /* 保留旧记录，浏览器恢复可用后重试。 */ }
  }
}

export function detail(book: Pick<ListenBook,'source'|'id'>,batch=1,signal?:AbortSignal) {
  if (!mediaId.test(book.id) || !sourceId.test(book.source)) throw Error('书籍链接无效')
  return listenApi<ListenDetail>(book.source,'book/'+book.id+'?batch='+batch,signal).then(info=>{
    if(info.book.source!==book.source || info.book.id!==book.id || !info.chapters?.length ||
      !Number.isSafeInteger(info.count) || info.count < 1 || info.count > 100000 ||
      info.chapters.some(ch=>!mediaId.test(ch.id) || !Number.isSafeInteger(ch.number) || ch.number < 1)) throw Error('书籍目录无效')
    return info
  })
}

const chapterKey = (book:Work, number:number) => JSON.stringify([book.source,book.id,number])

const scan: Scanner = async (entry,signal) => {
  const first = await detail(entry,1,signal)
  // 分段源只读取首尾两段。按全书章节序号对应进度，无需逐段请求。
  const last = first.batches > 1 ? await detail(entry,first.batches,signal) : first
  const chapters = first.batches === 1 ? first.chapters : Array.from({length:last.count},(_,i)=>({
    number:i+1, title:i+1===last.count ? last.chapters.at(-1)!.title : '第 '+(i+1)+' 章',
  }))
  return {...bookmark(first.book),chapters:chapters.map(ch=>({key:chapterKey(entry,ch.number),title:ch.title}))}
}

function createLibrary() {
  migrateLocal()
  const recent = shallowRef<Record<string,Mark>>({})
  const { ownerProgress, readProgress, writeGuestProgress, loadRecent } = useReadingProgress<Mark>('listen', records=>{
    recent.value = Object.fromEntries(Object.entries(records).filter(([key,value])=>listenProgress(key,value)))
  })
  const shelf = useShelf('listen',ownerProgress)
  loadRecent()
  const history = useReadingHistory('listen',ownerProgress.mode,()=>{
    const names = new Map(service.value.items.map(s=>[s.id,s.name]))
    return Object.values(recent.value).map(p=>({
      source:p.source,id:p.id,title:p.title,chapter:p.chapter.title,at:p.at,
      sourceName:names.get(p.source) || p.source,available:names.has(p.source),
      position:p.ended?'已听完':Math.floor(p.seconds/60)+':'+String(p.seconds%60).padStart(2,'0'),
    }))
  })
  const displayShelf = computed(()=>shelf.items.value.map(item=>{
    const mark = recent.value[itemKey(item)]
    return {...item,readKey:mark && chapterKey(item,mark.chapter.number),
      readAt:mark?.at,readTitle:mark?.chapter.title}
  }))
  function fillCovers() {
    void shelf.restoreCovers(async (entry,signal)=>(await detail(entry,1,signal)).book.cover)
  }
  function save(mark:Mark, immediate:boolean) {
    const key = itemKey(mark)
    if (ownerProgress.deferUntilChecked('recent:'+key,()=>save(mark,immediate))) return
    if (ownerProgress.active.value) {
      const last=ownerProgress.recent.value[key]
      if (last?.chapter.id===mark.chapter.id && last.seconds===mark.seconds && last.ended===mark.ended &&
          mark.at-last.at<2000) {
        if (immediate) void ownerProgress.flush()
        return
      }
      ownerProgress.rememberRecent(key,mark,immediate)
    } else {
      const records = {...readProgress(),[key]:mark}
      writeGuestProgress(Object.fromEntries(Object.entries(records).sort((a,b)=>b[1].at-a[1].at).slice(0,100)))
    }
  }
  // 登录身份改变后，旧队列不能继续向另一方的书架写入。
  watch(ownerProgress.mode,(_,previous)=>{
    if (previous==='checking' || !narration.value) return
    narration.value.skipSave = true
    endListening()
  },{flush:'sync'})

  function queue(data:ListenDetail):Narration {
    const {book,chapters,batch,batches}=data
    const origin=sourceOrigin(book.source)
    const option=service.value.items.find(item=>item.id===book.source)
    return {
      get saveInterval() { return ownerProgress.active.value ? 30000 : 10000 },
      source:book.source, origin, id:book.id, batch, chapterIds:chapters.map(c=>c.id),
      route:option?.route, ticket:option?.ticket, preferProxy:option?.preferProxy,
      async lyrics(index,signal){
        const chapter=chapters[index]
        if (chapter?.hasLyrics!==true) return ''
        const path='lyrics/'+book.id+'/'+chapter.id
        const data=await requestListen<{text:string}>(origin,book.source,path,signal)
        return typeof data.text==='string' && data.text.length<=262144 ? data.text : ''
      },
      hasNext:batch<batches, hasPrev:batch>1,
      songs:chapters.map(ch=>({
        name:ch.title,artist:book.title,pic:book.cover,
        lrc:typeof ch.lrc==='string' && ch.lrc.length<=262144 ? ch.lrc : '',
        url:'/api/listen/'+book.source+'/play/'+book.id+'/'+ch.id,
      })),
      save(index,time,ended,immediate){
        const chapter=chapters[index]
        if (!chapter || !Number.isFinite(time)) return
        const mark = listenProgress(itemKey(book),{...book,chapter,batch,seconds:Math.floor(time),ended})
        if (mark) save({...mark,at:Date.now()},!!immediate)
      },
      async adjacent(delta,signal){
        return queue(await detail(book,batch+delta,signal))
      },
    }
  }
  function startBook(data:ListenDetail,chapter:ListenChapter,seconds=0) {
    const index=data.chapters.findIndex(row=>row.id===chapter.id)
    if (index>=0) listenTo(queue(data),index,seconds)
  }
  return {ownerProgress,shelf,history,displayShelf,recent,scan,loadRecent,fillCovers,startBook}
}

export type ListenLibrary = ReturnType<typeof createLibrary>
// 播放器可跨路由连播。最后一个听书页面和播放队列都退出后，再释放同步监听。
let session: {library:ListenLibrary; stop:()=>void} | undefined
let views = 0
function release() {
  if (views || listeningNow.value) return
  session?.stop()
  session = undefined
}
export function useListenLibrary() {
  if (!session) {
    const scope = effectScope(true)
    const library = scope.run(()=>{
      watch(listeningNow,release)
      return createLibrary()
    })!
    session = { library, stop:()=>scope.stop() }
  }
  views++
  onScopeDispose(()=>{
    if (session) session.library.history.active.value=false
    views--
    release()
  })
  return session.library
}
