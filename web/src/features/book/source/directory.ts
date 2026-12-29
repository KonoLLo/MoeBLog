// 目录行、分页、去重、分卷和阅读顺序。
import { throwIfAborted, isAbortError, abortError } from '@/lib/abort'
import { type Chapter, pairChapters, reverseChapterGroups, isReadableChapter } from '../chapterChoice'
import { runtimeMediaKind, sourceMediaKind, isLegadoDataAddress } from './legadoAddress'
import { hashText, cacheDelete, cached, TTL } from '@/lib/sessionCache'
import { parseSigmaPage, looksLikeJson } from './sigmaPage'
import { type RuleCtx, rememberChapter, rowContext, ctxOf } from './sigmaRuleContext'
import {
  ordinaryStaticTextRule,
  resolveStaticLegacyHybridList,
  isReadRule,
  splitRead,
  resolveStaticOrdinaryHref,
} from './sigmaStaticResolver'
import { PageLinks, PAGE_LIMIT } from './pagination'
import { abs, resolveHeaders, request, bookPage, getText } from './request'
import {
  hybridSourceContext,
  ordinaryHybridRowText,
  hybridReadingTarget,
  recoveredJsonInterleave,
  ordinaryInterleaveRows,
  ordinaryInterleaveTarget,
} from './rowRecovery'
import { ruleTrue, pick, pickMetadata, pickList, tocDirection } from './rules'
import type { BookSource, BookFetchOptions } from './types'

function recoverHybridDirectory(src:BookSource,doc:Document,items:any[],base:string):Chapter[] {
  const rt=src.ruleToc
  // Do not recover automatic pagination, volume/paid flags, or scripted rows.
  if(!rt||!hybridSourceContext(src,base)||rt.nextTocUrl||rt.catalogUrl||rt.isVolume||rt.isVip||rt.isPay||!ordinaryStaticTextRule(rt.chapterName)||
    /@(?:js|webjs|put|get):|<\/?js>|\{\{|##|&&|\|\||%%/i.test(rt.chapterUrl??''))return []
  const restored=items.length?items:resolveStaticLegacyHybridList(doc,rt.chapterList)
  if(!restored?.length||restored.length>2048||restored.some(el=>el?.nodeType!==1))return []
  if(items.length&&(!rt.chapterUrl||!isReadRule(rt.chapterUrl)||!splitRead(rt.chapterUrl).path.some(p=>!isReadRule(p))))return []
  return restored.flatMap(el=>{
    const name=ordinaryHybridRowText(el,rt.chapterName),url=hybridReadingTarget(resolveStaticOrdinaryHref(el,rt.chapterUrl),base,src)
    return name&&url?[{name,url}]:[]
  })
}

/** 有些站把完整目录单独放一页，书籍页只留一个入口。阅友写的是「查看目录」，最初没进名单 ⇒ 只显示试读 3 章 */
const TOC_ENTRY = /全部章[节節]|完整目录|完整章节|查看全部|查看目录|查看所有|章节列表|全部目录|更多章节/

/** 锚点里常挂「免费／VIP／新书」这类角标 span，规则写 text 就会把角标一起带进章节名 */
function chapterLabel(el: any, raw: string): string {
  const own = el?.childNodes
    ? [...el.childNodes]
        .filter((n: Node) => n.nodeType === 3)
        .map((n: Node) => n.textContent)
        .join('')
        .replace(/\s+/g, ' ')
        .trim()
    : ''
  return own || raw
}

function chapterAddress(raw: string, pageUrl: string) {
  // 仅移除独立的 WebView 标志，保留网址内的逗号和其他请求参数。
  const address = raw.replace(/,\s*\{\s*(['"])webView\1\s*:\s*(?:true|false)\s*\}\s*$/, '')
  return abs(address, pageUrl)
}

async function chapterFlags(ctx:RuleCtx,root:any,baseUrl:string){
  const rt=ctx.src.ruleToc||{}
  const flags={...(rt.isVip?{isVip:ruleTrue(await pick(ctx,root,rt.isVip,baseUrl))}:{}),
    ...(rt.isPay?{isPay:ruleTrue(await pick(ctx,root,rt.isPay,baseUrl))}:{}),
    ...(rt.isVolume?{isVolume:ruleTrue(await pick(ctx,root,rt.isVolume,baseUrl))}:{})}
  const mediaKind=runtimeMediaKind(ctx.book.type)
  return {...flags,...(mediaKind!=='text'||sourceMediaKind(ctx.src)!=='text'?{mediaKind}:{})}
}

// 只在目录成功返回后发布入选行，取消、重复页或未采用的试读目录不覆盖旧变量。
const pendingFields = new WeakMap<Chapter, Record<string,string>>()

/** Preserve existing rule evaluation order, but a marked volume is metadata only. */
async function readChapterRow(row:RuleCtx,root:any,name:string,pageUrl:string,anchorUrl?:string):Promise<Chapter>{
  if (row.chapter) row.chapter.title = name
  const rawUrl=anchorUrl ?? await pick(row,root,row.src.ruleToc?.chapterUrl,pageUrl)
  const flags=await chapterFlags(row,root,pageUrl)
  if(flags.isVolume)return {name:name.trim().slice(0,256),url:'',isVolume:true}
  const url = chapterAddress(rawUrl, pageUrl)
  const chapter = {name,url,...flags}
  if (row.chapter && name && url && Object.keys(row.chapter.values).length)
    pendingFields.set(chapter,row.chapter.values)
  return chapter
}

function directoryRow(c:Chapter){return !!c.name&&(c.isVolume||!!c.url)}

function appendDirectory(out:Chapter[],seen:Set<string>,list:Chapter[]){
  let activeVolume: string | undefined
  const previousVolume = new Map<string, string>()
  if (list.some(chapter => chapter.isVolume)) {
    for (const chapter of out) {
      if (chapter.isVolume) activeVolume = chapter.name
      else if (activeVolume) previousVolume.set(chapter.url, activeVolume)
    }
  }
  for(const [index,c] of list.entries()){
    if(c.isVolume){
      // An overlapping row after the same heading identifies a repeated page
      // seam. Two genuine volumes can have identical names.
      const following = list[index + 1]
      const sameHeading = index === 0 && out.at(-1)?.isVolume && out.at(-1)?.name === c.name
      if (sameHeading) continue
      if (following && previousVolume.get(following.url) === c.name) {
        if (activeVolume === c.name) continue
        let end = index + 1
        while (end < list.length && !list[end]!.isVolume && seen.has(list[end]!.url)) end++
        if (end === list.length || list[end]!.isVolume) continue
      }
      if(c.name)out.push({...c,url:'',volumeKey:String(out.length)})
      activeVolume = c.name
      continue
    }
    if(!c.url||seen.has(c.url))continue
    seen.add(c.url);out.push(c)
  }
}

async function readChapters(ctx: RuleCtx, doc: Document, pageUrl: string): Promise<Chapter[]> {
  const rt = ctx.src.ruleToc || {}
  const items = await pickList(ctx, doc, tocDirection(rt.chapterList).rule, pageUrl)
  // Avoid a sandbox round trip per chapter when the source already supplied canonical links.
  if(/^https:\/\/www\.sudugu\.cc\//.test(pageUrl)&&rt.chapterList==='#list li a'&&
    !rt.isVolume&&rt.chapterName==='@text'&&rt.chapterUrl?.includes('href')&&rt.chapterUrl.includes('data-enc')&&
    items.length&&items.every(a=>/^https:\/\/www\.sudugu\.cc\/\d+\/\d+\.html$/.test(a.getAttribute?.('href')||''))){
    return items.map(a=>({name:a.textContent.trim(),url:a.getAttribute('href')})).filter(c=>c.name)
  }
  const list = await Promise.all(
    items.map(async (el) => {
      const row = rowContext(ctx)
      // Jsoup 的 a@text / a@href 也匹配目录行本身。浏览器只查找后代。
      // 只恢复普通同源章节链接，章节名后接的净化规则仍只执行一次。
      const anchor = el?.localName === 'a' && /^(?:@css:\s*)?a@href$/i.test(rt.chapterUrl?.trim() ?? '')
      const nameRule = anchor ? rt.chapterName?.replace(/^(?:@css:\s*)?a@(?=(?:text|title)(?:$|@js:|<js>|##))/i, '@') : rt.chapterName
      const raw = await pickMetadata(row, el, nameRule, pageUrl)
      const name=/^(?:@?text)?$/i.test(rt.chapterName?.trim() || '') ? chapterLabel(el, raw) : raw
      let anchorUrl
      if (anchor) {
        const href = el.getAttribute('href')?.trim() ?? ''
        const url = abs(href,pageUrl)
        anchorUrl = href && !href.startsWith('#') && ordinaryInterleaveTarget(url,pageUrl) ? url : ''
      }
      return readChapterRow(row,el,name,pageUrl,anchorUrl)
    }),
  )
  const valid=list.filter(directoryRow)
  return valid.length?valid:recoverHybridDirectory(ctx.src,doc,items,pageUrl)
}

const CHAPTER_NO = /^\s*(?:第\s*([0-9]+)\s*章|([0-9]+))/

const chapterNo = (name: string) => {
  const m = name.match(CHAPTER_NO)
  if (!m) return Number.NaN
  const n = Number(m[1] ?? m[2])
  return Number.isFinite(n) ? n : Number.NaN
}

async function tocRaw(
  src: BookSource,
  bookUrl: string,
  tocUrl: string | undefined,
  signal?: AbortSignal,
  fresh = false,
): Promise<BookTocResult> {
  const direction=tocDirection(src.ruleToc?.chapterList).direction
  const result = await readToc(src, bookUrl, tocUrl, signal, fresh)
  throwIfAborted(signal)
  const {book} = ctxOf(src,{bookUrl})
  for (const chapter of result.chapters) {
    if (chapter.url) rememberChapter(book,chapter.url,pendingFields.get(chapter))
  }
  const list = pairChapters(result.chapters.map(c=>({...c,bookUrl,mediaKind:c.mediaKind??sourceMediaKind(src)})))
  const finish=(chapters:Chapter[]):BookTocResult=>({...result,chapters})
  // Explicit original prefix takes precedence over number heuristics and the
  // Moe-specific reverse flag; perform direction exactly once after remote pages.
  if(direction)return finish(direction==='reverse'?reverseChapterGroups(list):list)
  /**
   * 站点给的目录顺序并不统一：同一个站在不同书上都能一个倒序一个正序，
   * 靠一个 reverse 开关治不了。章节名里带序号的直接按序号排最稳；
   * 认不出序号的源再退回 reverse 开关。
   */
  if(list.some(c=>c.isVolume))return finish(src.ruleToc?.reverse?reverseChapterGroups(list):list)
  if(list.some(c=>c.mediaKind&&c.mediaKind!=='text'))return finish(src.ruleToc?.reverse?list.slice().reverse():list)
  const nums = list.map((c) => chapterNo(c.name))
  const numberedCount = nums.filter((n) => Number.isFinite(n)).length
  if (numberedCount >= list.length * 0.7 && list.length > 1) {
    let ordered = true
    let prev = -Infinity
    for (const n of nums) {
      if (!Number.isFinite(n)) continue
      if (n < prev) {
        ordered = false
        break
      }
      prev = n
    }
    if (!ordered) {
      const indexed = list.map((c, i) => ({ c, n: Number.isFinite(nums[i]) ? nums[i] : Number.MAX_SAFE_INTEGER }))
      indexed.sort((a, b) => a.n - b.n)
      return finish(indexed.map((x) => x.c))
    }
    return finish(list)
  }

  return finish(src.ruleToc?.reverse ? list.slice().reverse() : list)
}

export type BookTocResult = {chapters:Chapter[];warning?:string}

export async function tocResult(
  src: BookSource,
  bookUrl: string,
  tocUrl?: string,
  opts?: BookFetchOptions,
): Promise<BookTocResult> {
  if(sourceMediaKind(src)==='audio')return {chapters:[]}
  const id = src.sourceId ?? src.bookSourceUrl
  const parsedDirection=tocDirection(src.ruleToc?.chapterList)
  const directionKey=parsedDirection.direction?JSON.stringify([parsedDirection.direction,parsedDirection.rule]):''
  const cacheKey = `book:toc:v3:${id}:${hashText(`${bookUrl}|${tocUrl || ''}${directionKey}`)}`
  if (opts?.fresh) cacheDelete(cacheKey)
  const result=await cached(
    cacheKey,
    TTL.detail,
    (signal) => tocRaw(src, bookUrl, tocUrl, signal, !!opts?.fresh),
    opts?.signal,
    (r) => !r.warning && r.chapters.some(isReadableChapter),
  )
  return {...result,chapters:result.chapters.map((chapter,index)=>({...chapter,index})).filter(ch=>ch.mediaKind!=='audio')}
}

export async function toc(src:BookSource,bookUrl:string,tocUrl?:string,opts?:BookFetchOptions):Promise<Chapter[]> {
  const result=await tocResult(src,bookUrl,tocUrl,opts)
  if(result.warning)throw Error(result.warning)
  return result.chapters
}

/** 部分站点的目录分页条只写在脚本模板里（DOM 为空），静态取出模板 HTML，不执行站点脚本 */
function scriptListPageHtml(doc: Document): string {
  for (const s of doc.querySelectorAll('script')) {
    const text = s.textContent || ''
    const re = /(?:var|let|const)\s+listpageHTML\s*=\s*(`|'|")([\s\S]*?)\1/g
    let m: RegExpExecArray | null
    while ((m = re.exec(text))) {
      const html = m[2]
      if (html && html.includes('<')) return html.replace(/\\`/g, '`')
    }
  }
  return ''
}

async function chaptersOf(
  src: BookSource,
  text: string,
  pageUrl: string,
  signal?: AbortSignal,
  fresh = false,
  bookUrl?:string,
  follow = true,
  contextSource = src,
): Promise<{ list: Chapter[]; next: string }> {
  const ctx = {...ctxOf(contextSource, { signal, fresh,bookUrl }), src}
  const rt = src.ruleToc || {}
  const nextRule = follow ? rt.nextTocUrl : undefined
  const parsed=parseSigmaPage(text,isLegadoDataAddress(pageUrl))
  if(parsed.kind==='invalid_json')throw Error('目录响应 JSON 解析失败')
  if(parsed.kind!=='html'){
    const data=parsed.root
    const rule=tocDirection(rt.chapterList).rule
    // Recovery never starts/extends automatic TOC paging or a dynamic
    // catalog request; ordinary existing pagination stays unchanged.
    const original=await pickList(ctx,data,rule,pageUrl)
    const recovered=!original.length&&sourceMediaKind(src)==='text'&&!rt.nextTocUrl&&!rt.catalogUrl?
      recoveredJsonInterleave(data,rule,[rt.chapterName,rt.chapterUrl,rt.isVip,rt.isPay,rt.isVolume],pageUrl):undefined
    const items = recovered?ordinaryInterleaveRows(recovered,rt.chapterUrl,pageUrl,rt.isVolume):original
    const list = await Promise.all(
      items.map(async (item) => {
        const row = rowContext(ctx)
        const raw = await pickMetadata(row, item, rt.chapterName, pageUrl)
        return readChapterRow(row,item,raw,pageUrl)
      }),
    )
    return { list: list.filter(chapter=>directoryRow(chapter)&&(!recovered||chapter.isVolume||ordinaryInterleaveTarget(chapter.url,pageUrl))), next: await pick(ctx, data, nextRule, pageUrl, true) }
  }
  const doc=parsed.root
  const list = await readChapters(ctx, doc, pageUrl)
  let next = await pick(ctx, doc, nextRule, pageUrl, true)
  if (!next && nextRule) {
    const template = scriptListPageHtml(doc)
    if (template) {
      const frag = new DOMParser().parseFromString(template, 'text/html')
      next = await pick(ctx, frag, nextRule, pageUrl, true)
    }
  }
  return { list, next }
}

async function readToc(
  src: BookSource,
  bookUrl: string,
  tocUrl?: string,
  signal?: AbortSignal,
  fresh = false,
): Promise<BookTocResult> {
  throwIfAborted(signal)
  const headers = await resolveHeaders(src, signal)
  const rt=src.ruleToc
  if(rt?.catalogUrl){
    const bookId=new URL(bookUrl).pathname.split('/').filter(Boolean).pop()||''
    if(!/^[a-z0-9_-]+$/i.test(bookId))throw Error('书籍编号无效')
    const fill=(s:string)=>s.replaceAll('{{bookId}}',bookId)
    const rules={...src,ruleToc:{...rt,chapterUrl:fill(rt.chapterUrl||'')}}
    const out:Chapter[]=[]
    const unique=new Set<string>()
    let offset=0
    for(let i=0;i<PAGE_LIMIT;i++){
      const url=abs(fill(rt.catalogUrl).replaceAll('{{offset}}',String(offset)),bookUrl)
      const body=rt.catalogPost?fill(rt.catalogPost):undefined
      const text=await request(url,bookUrl,{method:body?'POST':'GET',body,headers},src.sourceId,src.bookSourceUrl,signal,fresh)
      const {list}=await chaptersOf(rules,text,url,signal,fresh,bookUrl,false,src)
      const before=out.length
      appendDirectory(out,unique,list)
      if(!rt.catalogUrl.includes('{{offset}}'))break
      const data=JSON.parse(text)
      if(!Array.isArray(data.rows)||out.length===before)throw Error('目录分页异常，请刷新重试')
      offset+=data.rows.length
      if(offset>=Number(data.total))break
      if(i===PAGE_LIMIT-1)throw Error('目录过长，未能完整载入')
    }
    return {chapters:out}
  }
  const firstUrl = tocUrl ? abs(tocUrl, bookUrl) : bookUrl
  const text = await bookPage(src, firstUrl, headers, signal, fresh)

  const first = await chaptersOf(src, text, firstUrl, signal, fresh,bookUrl)
  let list = first.list
  let next = first.next
  let lastUrl = firstUrl
  let warning:string|undefined

  // 章节这么少，多半是书籍页只放了个入口，真正的目录在另一页
  const previewCount = list.filter(isReadableChapter).length
  if (previewCount <= 5 && !isLegadoDataAddress(firstUrl) && !looksLikeJson(text)) {
    const doc = new DOMParser().parseFromString(text, 'text/html')
    const entry = [...doc.querySelectorAll('a')].find((a) => {
      const href = abs(a.getAttribute('href') || '', firstUrl)
      return TOC_ENTRY.test((a.textContent || '').trim()) && href && href !== bookUrl && href !== firstUrl
    })
    const entryUrl = entry ? abs(entry.getAttribute('href') || '', firstUrl) : ''
    if (entryUrl) {
      try {
        const more = await chaptersOf(
          src,
          await getText(entryUrl, src.bookSourceUrl, headers, src.sourceId, src.bookSourceUrl, signal, fresh),
          entryUrl,
          signal,
          fresh,
          bookUrl,
        )
        const fullCount = more.list.filter(isReadableChapter).length
        if (fullCount && (fullCount >= previewCount || more.next)) {
          list = more.list
          next = more.next
          lastUrl = entryUrl
        } else {
          warning = fullCount ? '完整目录返回的章节少于试读目录' : '完整目录没有返回可用章节'
        }
      } catch (e) {
        if (isAbortError(e) || signal?.aborted) throw abortError()
        warning = '完整目录加载失败，未能完整载入'
      }
    }
  }

  // 目录翻页：nextTocUrl 给出下一页地址，一页页追加
  const links = new PageLinks([bookUrl, firstUrl, lastUrl])
  links.add(next, lastUrl)
  const uniq: Chapter[] = []
  const urls = new Set<string>()
  appendDirectory(uniq, urls, list)
  for (let page = 1; links.remaining && page < PAGE_LIMIT; page++) {
    throwIfAborted(signal)
    const url = links.take()!

    let pageText: string
    try {
      pageText = await getText(url, src.bookSourceUrl, headers, src.sourceId, src.bookSourceUrl, signal, fresh)
    } catch (e) {
      if (isAbortError(e) || signal?.aborted) throw abortError()
      warning='目录后续页加载失败，未能完整载入'
      break
    }
    let more: Awaited<ReturnType<typeof chaptersOf>>
    try{more=await chaptersOf(src,pageText,url,signal,fresh,bookUrl,links.follow)}
    catch(e){
      if(isAbortError(e)||signal?.aborted)throw abortError()
      warning='目录后续页解析失败，未能完整载入'
      break
    }
    if(!more.list.length){
      warning='目录分页中途没有有效章节，未能完整载入'
      break
    }
    appendDirectory(uniq, urls, more.list)
    links.add(more.next, url)
  }

  if (links.remaining && !warning) warning='目录超过单次加载上限，未能完整载入'
  if (!warning && uniq.filter(isReadableChapter).length < previewCount && lastUrl!==firstUrl)
    warning='完整目录返回的章节少于试读目录'
  return {chapters:uniq,...(warning?{warning}:{})}
}
