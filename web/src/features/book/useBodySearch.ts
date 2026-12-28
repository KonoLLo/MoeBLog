import { onScopeDispose, ref, shallowRef, watch } from 'vue'
import { cachedBody, cachedBodyKeys, chapterContentTitle, sanitize, type Chapter } from '@/lib/bookSource'
import { chapterUrls, isReadableChapter, readable } from '@/lib/chapterChoice'
import { offline, savedChapter } from '@/lib/readerLocal'
import { cleanChapter } from './cleanChapter'
import { ruleKeys } from './cleanupRules'
import type { BookPage } from './useBookPage'
import type { useChapterCleanup } from './useChapterCleanup'
import { indexText, type TextAnchor } from './textAnchor'
import { hashText } from '@/lib/sessionCache'

export type SearchHit = { chapter:Chapter; anchor:TextAnchor; fingerprint:string }
type Cleanup = ReturnType<typeof useChapterCleanup>
const LIMIT=200

export function useBodySearch(model:BookPage['reader'], cleanup:Cleanup) {
  const { reader, directory, session, detail, registry, nav }=model
  const { stream, sourceFor, bodyKey }=reader
  const scope=ref<'chapter'|'local'>('chapter')
  const query=ref('')
  const results=shallowRef<SearchHit[]>([])
  const status=ref('')
  const busy=ref(false)
  let job=0

  function reset() {
    job++
    busy.value=false
    results.value=[]
    status.value=''
  }
  watch([scope,query,nav.annotating,detail.book,cleanup.ready],reset,{flush:'sync'})
  onScopeDispose(reset)

  // The only two data sources here are IndexedDB and the existing in-memory cache.
  // A miss must never fall through to the network loader.
  async function localBody(chapter:Chapter,saved:Set<string>) {
    const src=sourceFor(chapter)
    if (!src) return
    const live=stream.rows.value.find(row=>row.chapter.url===chapter.url)
    if (live) return live
    const key=chapterUrls(chapter).map(url=>bodyKey(chapter,url)).find(k=>saved.has(k))
    if (key) {
      const text=await savedChapter(key)
      const html=text && sanitize(text.html)
      if (html && readable(html)) return {chapter,html,title:'',sourceId:src.sourceId}
    }
    const next=src.ruleContent?.nextContentUrl ? directory.trail.boundary(chapter,directory.chapters.value) : []
    const html=cachedBody(src,chapter,next)
    if (html && readable(html)) return {chapter,html,title:chapterContentTitle(src,chapter,html,next),sourceId:src.sourceId}
  }

  function detached(html:string) {
    const template=document.createElement('template')
    template.innerHTML=html
    const box=template.content.ownerDocument.createElement('div')
    box.append(template.content)
    return indexText(box)
  }

  async function start() {
    reset()
    const word=query.value.trim()
    const current=session.curChapter.value
    const body=stream.content()
    if (!current || !body || !word) return
    const token=job
    busy.value=true
    const found:SearchHit[]=[]
    let searched=0,skipped=0,truncated=false,issue=''
    const scan=(chapter:Chapter,index:ReturnType<typeof indexText>)=>{
      searched++
      const fingerprint=hashText(index.text)
      let offset=0
      while (offset<index.text.length) {
        const start=index.text.indexOf(word,offset)
        if (start<0) break
        if (found.length>=LIMIT) { truncated=true;break }
        const anchor=index.at(start,word.length)
        if (anchor) found.push({chapter,anchor,fingerprint})
        offset=start+word.length
      }
    }
    try {
      scan(current,indexText(body))
      if (scope.value==='local' && !truncated) {
        const saved=await offline('list').then(rows=>new Set(rows.map(row=>row.key))).catch(()=>{
          issue=' · 无法读取已保存章节'
          return new Set<string>()
        })
        if (job!==token) return
        const keys=cachedBodyKeys()
        const loaded=new Set(stream.rows.value.map(row=>row.chapter.url))
        let last=performance.now()
        for (const ch of directory.chapters.value) {
          if (job!==token || truncated) break
          if (performance.now()-last>14) {
            status.value='已查找 '+searched+' 章'
            await new Promise(resolve=>setTimeout(resolve,0))
            if (job!==token) return
            last=performance.now()
          }
          if (!isReadableChapter(ch) || ch.url===current.url || detail.chapterKind(ch)!=='text') continue
          if (!loaded.has(ch.url) && !chapterUrls(ch).some(url=>{
            const k=bodyKey(ch,url)
            return saved.has(k)||keys.has(k)
          })) continue
          try {
            const row=await localBody(ch,saved)
            if (job!==token) return
            if (!row) { skipped++;continue }
            const titles=[row.title||ch.name,ch.name]
            const context={titles,keys:ruleKeys(registry.curSource.value?.sourceId,detail.book.value?.url||'',row.sourceId)}
            const html=cleanup.ready.value ? cleanChapter(row.html,cleanup.settings.value,context).html : row.html
            scan(ch,detached(html))
          } catch { skipped++ }
        }
      }
      if (token!==job) return
      results.value=found
      status.value='已查找 '+searched+' 章 · '+(truncated?'仅显示前 '+LIMIT+' 处':found.length+' 处匹配')+
        (skipped?' · '+skipped+' 章不可用':'')+issue
    } catch {
      if (job===token) status.value='正文查找失败，请重试'
    } finally {
      if (job===token) busy.value=false
    }
  }

  async function lookup(chapter:Chapter) {
    const saved=await offline('list').catch(()=>[])
    return localBody(chapter,new Set(saved.map(row=>row.key)))
  }
  return {scope,query,results,busy,status,start,reset,lookup}
}
