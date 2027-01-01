import { shallowRef } from 'vue'
import { service, listenApi } from './service'
import { toast } from '@/lib/toast'
import { mediaId, sourceId, type ListenBook, type ListenDetail, type ListenChapter } from '@shared/media/listen'
import { listenTo, narration, type Narration } from '@/features/music/player'

export type Mark = { book: ListenBook; chapter: ListenChapter; batch: number; seconds: number; ended: boolean }
const SAVED = 'moeblog.listen.shelf.v1'
const RECENT = 'moeblog.listen.recent.v1'
export function key(book: Pick<ListenBook,'source'|'id'>) { return book.source + ':' + book.id }

function valid(book?: ListenBook) {
  return !!book && typeof book.source==='string' && sourceId.test(book.source) &&
    typeof book.id==='string' && mediaId.test(book.id) && typeof book.title==='string'
}
function read<T>(name:string,check:(row:T)=>boolean):T[] {
  try {
    const rows = JSON.parse(localStorage.getItem(name) || '[]')
    return Array.isArray(rows) ? rows.filter(check) : []
  } catch { return [] }
}
let warned = false
function save(name:string,rows:unknown[]) {
  try { localStorage.setItem(name,JSON.stringify(rows)) }
  catch {
    if (!warned) toast('浏览器无法保存听书记录，关闭后进度会丢失','err')
    warned = true
  }
}

export const shelf = shallowRef(read<ListenBook>(SAVED,valid))
export const history = shallowRef(read<Mark>(RECENT,r=>valid(r?.book) && !!r.chapter && Number.isFinite(r.seconds)))
export function toggleShelf(book:ListenBook) {
  const rest = shelf.value.filter(b=>key(b)!==key(book))
  if (rest.length===shelf.value.length) rest.unshift(book)
  shelf.value=rest
  save(SAVED,rest)
}
export function forget(book?:ListenBook) {
  // 清空后暂停、离页不应立即把当前记录写回来，下一次播放再开始记进度。
  const active=narration.value
  if (active && (!book || key(active)===key(book))) active.skipSave=true
  history.value=book ? history.value.filter(r=>key(r.book)!==key(book)) : []
  save(RECENT,history.value)
}
export function detail(book: Pick<ListenBook,'source'|'id'>,batch=1,signal?:AbortSignal) {
  return listenApi<ListenDetail>(book.source,'book/'+book.id+'?batch='+batch,signal).then(info=>{
    if(info.book.source!==book.source || info.book.id!==book.id || !info.chapters?.length ||
      info.chapters.some(ch=>!mediaId.test(ch.id))) throw Error('书籍目录无效')
    return info
  })
}

function queue(data:ListenDetail):Narration {
  const {book,chapters,batch,batches}=data
  const id=key(book)
  return {
    source:book.source, origin:service.value.origin, id:book.id, batch, chapterIds:chapters.map(c=>c.id), hasNext:batch<batches, hasPrev:batch>1,
    songs:chapters.map(ch=>({
      name:ch.title,artist:book.title,pic:book.cover,lrc:'',
      url:'/api/listen/'+book.source+'/play/'+book.id+'/'+ch.id,
    })),
    save(index,time,ended){
      const chapter=chapters[index]
      if (!chapter || !Number.isFinite(time)) return
      const mark={book,chapter,batch,seconds:Math.floor(time),ended}
      history.value=[mark,...history.value.filter(r=>key(r.book)!==id)].slice(0,100)
      save(RECENT,history.value)
    },
    async adjacent(delta,signal){
      return queue(await detail(book,batch+delta,signal))
    },
  }
}
export function startBook(data:ListenDetail,chapter:ListenChapter,seconds=0) {
  const index=data.chapters.findIndex(row=>row.id===chapter.id)
  if (index<0) return
  listenTo(queue(data),index,seconds)
}
export function position(mark:Mark) {
  const time=Math.floor(mark.seconds/60)+':'+String(mark.seconds%60).padStart(2,'0')
  return '第 '+mark.chapter.number+' 章 · '+(mark.ended?'已听完':time)
}
