import { computed, nextTick, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { hashText } from '@/lib/sessionCache'
import { toast } from '@/lib/toast'
import { readingLine } from './paragraphPosition'
import { annotationKey, noteDirectory, readAnnotations, storeAnnotations, type Annotation } from './bookAnnotations'
import { indexText, type TextAnchor } from './textAnchor'
import { useBodySearch, type SearchHit } from './useBodySearch'
import type { BookPage } from './useBookPage'
import type { useChapterCleanup } from './useChapterCleanup'

const UNDERLINE='book-underline'
const FOCUS='book-match'
const stale='正文已变化或位置不唯一，无法精确定位。原摘录和笔记已保留。'
type AnchorPoint={anchor:TextAnchor;fingerprint:string}
function find(index:ReturnType<typeof indexText>,fingerprint:string,point:AnchorPoint) {
  const {anchor}=point
  if (fingerprint===point.fingerprint && index.text.slice(anchor.start,anchor.start+anchor.quote.length)===anchor.quote)
    return index.rangeAt(anchor.start,anchor.quote.length)
  return index.locate(anchor)
}

export function useBookAnnotations(model:BookPage['reader'],cleanup:ReturnType<typeof useChapterCleanup>) {
  const {nav,detail,session,layout,reader,library,directory}=model
  const {stream}=reader
  const {curChapter,html,pageBox}=session
  const {annotating}=nav
  const search=useBodySearch(model,cleanup)
  const key=computed(()=>annotationKey(library.ownerProgress.active.value))
  const book=computed(()=>cleanup.context.value.keys.book)
  const catalog=computed(()=>noteDirectory(directory.chapters.value,ch=>reader.sourceFor(ch)?.sourceId))
  const marks=shallowRef<Annotation[]>([])
  const tab=ref<'marks'|'search'>('marks')
  const draft=shallowRef<Annotation>()
  const note=ref('')
  const deleting=ref('')
  const issue=ref('')
  const loading=ref(false)
  const missing=ref(new Set<string>())
  const supported=typeof Highlight!=='undefined' && typeof CSS!=='undefined' && !!CSS.highlights
  const resolved=computed(()=>marks.value.map(mark=>({mark,chapter:catalog.value.resolve(mark)})))
  const records=computed(()=>resolved.value.map(({mark,chapter})=>({
    mark,problem:!chapter?'未找到对应章节':missing.value.has(mark.id)?'正文有变，无法精确定位':'',
  })))
  let token=0
  let timer:number|undefined
  function refresh(){
    try {
      marks.value=readAnnotations(key.value).filter(row=>row.books.includes(book.value))
        .sort((a,b)=>b.updated-a.updated)
    } catch {
      marks.value=[]
      issue.value='无法读取本机笔记，请检查浏览器存储'
    }
  }
  function close(){
    token++
    loading.value=false
    annotating.value=false
    draft.value=undefined
    deleting.value=note.value=issue.value=''
  }
  watch([book,key],()=>{close();refresh()},{immediate:true})
  const storage=(e:StorageEvent)=>{if (e.key===key.value || !e.key) refresh()}
  window.addEventListener('storage',storage)
  function clearFocus(){
    clearTimeout(timer)
    if (supported) CSS.highlights.delete(FOCUS)
  }
  onScopeDispose(()=>{
    close()
    window.removeEventListener('storage',storage)
    clearFocus()
    if (supported) CSS.highlights.delete(UNDERLINE)
  })

  function bodies() {
    const root=pageBox.value
    if (!root || !curChapter.value || !html.value) return []
    if (!stream.enabled.value) return [{box:root,chapter:curChapter.value}]
    const boxes=root.querySelectorAll<HTMLElement>('.stream-chapter .prose')
    return stream.rows.value.flatMap((row,i)=>{
      const box=boxes[i]
      return box ? [{box,chapter:row.chapter}] : []
    })
  }
  function renderMarks() {
    const ranges:Range[]=[]
    const lost=new Set<string>()
    for(const {box,chapter} of bodies()) {
      const here=resolved.value.filter(row=>row.chapter?.url===chapter.url)
      if (!here.length) continue
      const index=indexText(box)
      const fingerprint=hashText(index.text)
      for(const {mark} of here) {
        const range=find(index,fingerprint,mark)
        if (!range) lost.add(mark.id)
        else if(mark.kind==='highlight') ranges.push(range)
      }
    }
    missing.value=lost
    if (!supported) return
    if (ranges.length) CSS.highlights.set(UNDERLINE,new Highlight(...ranges))
    else CSS.highlights.delete(UNDERLINE)
  }
  watch([resolved,cleanup.display,cleanup.streamDisplay,pageBox,curChapter],renderMarks,{flush:'post'})
  watch([curChapter,cleanup.display,pageBox],clearFocus,{flush:'post'})

  function open(view:'marks'|'search'='marks'){
    if (!html.value) return
    issue.value=''
    refresh()
    tab.value=view
    annotating.value=true
  }

  function persist(item:Annotation,remove=false) {
    try {
      const all=readAnnotations(key.value)
      const next=all.filter(m=>m.id!==item.id)
      if (!remove) next.unshift(item)
      storeAnnotations(key.value,next)
      refresh()
      return true
    } catch {
      issue.value='保存失败，请检查本机存储空间。原记录未修改。'
      if(!annotating.value) toast(issue.value,'err')
      return false
    }
  }
  function edit(item:Annotation) {
    draft.value=item
    note.value=item.note
    issue.value=deleting.value=''
    annotating.value=true
  }
  function save(){
    if (!draft.value) return
    const item={...draft.value,note:note.value.trim(),updated:Date.now()}
    if (persist(item)) {
      close()
      toast(item.kind==='bookmark'?'书签已保存':'划线已保存','ok')
    }
  }
  function remove(item:Annotation) {
    if (deleting.value!==item.id) {deleting.value=item.id;return}
    if(persist(item,true)) deleting.value=''
  }

  function create(kind:Annotation['kind'],immediate=false) {
    const current=curChapter.value
    const sel=window.getSelection()
    const selected=kind==='highlight'
    const target=bodies().find(row=>selected
      ? sel?.rangeCount && row.box.contains(sel.anchorNode) && row.box.contains(sel.focusNode)
      : row.chapter===current)
    if (!target || !book.value || !detail.book.value) return toast('请选择本章内的文字','info')
    const index=indexText(target.box)
    const anchor=selected && sel ? index.fromRange(sel.getRangeAt(0)) :
      index.visible(layout.readerPaged.value,readingLine()+1)
    if (!anchor) return toast('没有可记录的正文，请移动到文字处重试','info')
    if (anchor.quote.length>2000) return toast('一次最多划线 2000 字','info')
    const now=Date.now()
    const info=catalog.value.describe(target.chapter)
    const fingerprint=hashText(index.text)
    const existing=resolved.value.find(r=>r.chapter===target.chapter && r.mark.kind===kind &&
      r.mark.anchor.start===anchor.start && r.mark.anchor.quote===anchor.quote && r.mark.fingerprint===fingerprint)
    const src=reader.sourceFor(target.chapter)
    const source=stream.rows.value.find(row=>row.chapter===target.chapter)?.temporary ||
      (target.chapter===current ? reader.currentSourceName.value : src?.bookSourceName||src?.name||'')
    const item=existing?.mark??{
      ...info,id:crypto.getRandomValues(new Uint32Array(4)).join('-'),kind,books:marks.value[0]?.books??[book.value],
      title:detail.book.value.name,source,position:target.chapter===current ? layout.capturePosition() : anchor.start/index.text.length,
      anchor,fingerprint,note:'',created:now,updated:now,
    }
    if (immediate) {
      if (!existing && !persist(item)) return
      toast(existing?'这段文字已划线':'已划线','ok')
    } else edit(item)
    sel?.removeAllRanges()
    cleanup.selection.value=''
  }
  async function copy() {
    const text=cleanup.selection.value
    if (!text) return
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text)
      else if(!document.execCommand('copy')) throw Error()
      window.getSelection()?.removeAllRanges()
      toast('已复制','ok')
    } catch { toast('浏览器未允许复制，请使用系统复制菜单','info') }
  }

  function focusRange(range:Range,box:HTMLElement) {
    const rect=range.getClientRects()[0]
    if (!rect) return false
    if (layout.readerPaged.value) {
      const x=box.scrollLeft+rect.left-box.getBoundingClientRect().left
      layout.jumpPage(1+Math.floor((x+1)/Math.max(1,box.clientWidth)))
    } else {
      window.scrollBy({top:rect.top-readingLine()-12,behavior:'instant'})
      layout.updateReading()
    }
    clearFocus()
    if (supported) {
      CSS.highlights.set(FOCUS,new Highlight(range))
      timer=window.setTimeout(clearFocus,4500)
    } else {
      const selection=window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
    }
    return true
  }

  async function jump(target:Annotation|SearchHit) {
    if (loading.value) return
    const saved='id' in target
    const chapter=saved ? catalog.value.resolve(target) : target.chapter
    if (!chapter || detail.chapterKind(chapter)!=='text') {
      issue.value='未找到对应章节，原记录已保留。'
      return
    }
    const own=++token
    issue.value=''
    loading.value=true
    try {
      if (curChapter.value?.url!==chapter.url || !html.value) {
        if (saved) await reader.read(chapter,true)
        else {
          const row=await search.lookup(chapter)
          if (token!==own) return
          if (!row) {
            issue.value='本机正文已失效，请重新查找'
            return
          }
          layout.resetPosition()
          await reader.showPrepared(chapter,{...row,images:[],sourceName:row.temporary||''},0,!!row.temporary)
        }
      }
      await nextTick()
      if (token!==own) return
      if (!html.value || curChapter.value?.url!==chapter.url) {
        issue.value='没有载入对应章节，请稍后重试'
        return
      }
      const box=stream.content()
      if (!box) return
      const index=indexText(box)
      const range=find(index,hashText(index.text),target)
      if (!range) {
        issue.value=saved?stale:'正文显示已变化，请重新查找'
        return
      }
      close()
      await nextTick()
      if (box.isConnected && !focusRange(range,box)) toast('文字暂时不可见，请重试','info')
    } catch {
      if (token===own) issue.value='无法定位，请检查本机正文或稍后重试'
    } finally {
      if (token===own) loading.value=false
    }
  }
  return {records,tab,draft,note,deleting,issue,loading,search,supported,
    open,close,create,copy,edit,save,remove,jump}
}
export type BookAnnotations=ReturnType<typeof useBookAnnotations>
