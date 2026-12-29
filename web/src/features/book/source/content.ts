// 正文翻页、章节边界、备选地址和正文缓存。
import { throwIfAborted } from '@/lib/abort'
import { requestLane } from '@/lib/requestBudget'
import {
  type Chapter,
  chapterBoundaryUrls,
  readable,
  chapterUrls,
  isReadableChapter,
  loadChapter,
} from '../chapterChoice'
import {
  sourceMediaKind,
  runtimeMediaKind,
  isLegadoDataAddress,
  decodeLegadoDataAddress,
  publicImagePages,
} from './legadoAddress'
import { isXPathRule } from './legadoRules'
import {
  chapterTitleText,
  textSupplement,
  mainTextInterleave,
  mainTextAll,
  textOnlyLayout,
} from './legadoSelection'
import { cacheDelete, cached, TTL, cacheGet, cachedKeys } from '@/lib/sessionCache'
import { parseSigmaPage } from './sigmaPage'
import { beginChapter, ctxOf } from './sigmaRuleContext'
import { resolveStaticHybridText } from './sigmaStaticResolver'
import { purify } from './sigmaTextRules'
import { resolveSigmaXPathElementLayout } from './sigmaXPathText'
import { PageLinks, PAGE_LIMIT, joinContentPages } from './pagination'
import { fetchChapterText } from './chapterRequest'
import { pollutedBookRaw, POLLUTED_BOOK_ERROR, sanitize, pollutedBookText } from './markup'
import { resolveHeaders, bookPage } from './request'
import { leadingScript, pick } from './rules'
import type { BookSource, BookFetchOptions } from './types'

/**
 * 有些书源的正文规则（尤其是 `<js>` 那种）把换行留成 \n、不带任何标签，
 * 直接塞进页面会挤成一大段，首行缩进和段间距也都没处生效。
 * 这里按 \n 拆成 <p>；已经有块级标签的正文原样返回。
 */
function paragraphs(text: string): string {
  const t = String(text || '').trim()
  if (!t) return ''
  if (/<(p|div|br|h[1-6]|ul|ol|blockquote)\b/i.test(t)) return t

  const doc = new DOMParser().parseFromString('<body></body>', 'text/html')
  for (const line of t.split(/\n+/)) {
    const s = line.trim()
    if (!s) continue
    const p = doc.createElement('p')
    // 用 innerHTML 赋值，实体（&nbsp; 之类）照常解析；非法标签后面还有 sanitize 兜底
    p.innerHTML = s
    doc.body.appendChild(p)
  }
  return doc.body.innerHTML
}

// Legado's ruleContent.title is metadata from the chapter's first response.
// Limit this new behavior to the existing bounded, inert CSS/JSON text
// subset. It never runs source code or requests another page.
function chapterTitleRule(src:BookSource):string {
  const raw=src.ruleContent?.title
  if(typeof raw!=='string'||raw.length>512)return ''
  const rule=raw.trim()
  return rule&&!/@js:|<\s*\/?\s*js\s*>|@(?:put|get):|\{\{|##|%%|&&|\|\|/i.test(rule)&&!isXPathRule(rule)?rule:''
}

function validChapterTitle(value:unknown):string {
  if(typeof value!=='string'||!value.trim()||value.length>256||/[<>\x00-\x1f\x7f\u2028-\u202e\u2066-\u2069]/.test(value))return ''
  return value.trim()
}

// 简单 CSS 正文规则明确要求纯文字。保留段内换行，防止转义后的标签
// 在分段时重新成为 HTML。复杂选择器和 @html 仍使用原有解析器。
function cssParagraphs(doc:Document, rule:string|undefined) {
  const selector = rule?.trim().match(/^@css:\s*([.#][a-z_][\w-]*)@text$/i)?.[1]
  if (!selector || selector.length > 128) return
  const rows = doc.querySelectorAll(selector)
  if (rows.length > 2048) return
  const hidden = '[hidden],script,style,noscript,template'
  const lines:string[] = []
  for (const row of rows) {
    if (row.closest(hidden) || row.parentElement?.closest(selector)) continue
    if (!row.childElementCount) {
      lines.push(row.textContent?.trim() ?? '')
      continue
    }
    const copy = row.cloneNode(true) as Element
    copy.querySelectorAll(hidden).forEach(el => el.remove())
    copy.querySelectorAll('br').forEach(br => br.replaceWith('\n'))
    lines.push(copy.textContent?.trim() ?? '')
  }
  return lines.filter(Boolean).join('\n')
}

// 只优化整段脚本自行按章节地址请求正文的情况。分页、依赖原文或外部库时仍先取页面。
function usesChapterAddressOnly(src: BookSource) {
  const rc = src.ruleContent
  if (!rc?.content || rc.nextContentUrl || src.jsLib) return false
  const script = leadingScript(rc.content.trim())
  if (!script || script.tail) return false
  const code = script.code.replace(/\\u(?:\{([0-9a-f]+)\}|([0-9a-f]{4}))/gi,
    (_, braced, plain) => String.fromCharCode(parseInt(braced || plain, 16)))
  return /\bbaseUrl\b/.test(code) && /\bjava\.ajax\s*\(/.test(code) &&
    !/\b(?:result|arguments|eval|Function|constructor)\b/.test(code)
}

async function contentRaw(
  src: BookSource,
  chapterUrl: string,
  signal?: AbortSignal,
  fresh = false,
  meta?: { polluted?: boolean; title?:string },
  bookUrl?:string,
  chapter?:Pick<Chapter,'name'|'index'>,
  nextChapterUrls?:readonly string[],
): Promise<string> {
  throwIfAborted(signal)
  const ctx = ctxOf(src, { signal, fresh,bookUrl })
  beginChapter(ctx, chapterUrl, chapter, nextChapterUrls)
  const rc = src.ruleContent || {}
  // 用户手动重试时走完整路径，兼容需要先访问章节页的源。
  if (!fresh && usesChapterAddressOnly(src)) {
    const raw = await pick(ctx, '', rc.content, chapterUrl, true)
    throwIfAborted(signal)
    const polluted = pollutedBookRaw(raw)
    if (meta) meta.polluted = polluted
    if (polluted) throw new Error(POLLUTED_BOOK_ERROR)
    return sanitize(paragraphs(purify(raw, rc.replaceRegex)))
  }
  const headers = await resolveHeaders(src, signal)
  const parts: string[] = []
  const links = new PageLinks([chapterUrl], chapterBoundaryUrls(nextChapterUrls))
  let url: string | undefined = chapterUrl
  let polluted = false
  let supplement = ''
  let plainInterleave = false
  let staticAll = false

  let page = 0
  for (; url && page < PAGE_LIMIT; page++) {
    throwIfAborted(signal)

    const fetched = await fetchChapterText(url, src, headers, signal, fresh)
    const text = fetched.text
    if (fetched.polluted || pollutedBookRaw(text)) polluted = true
    if(/<title[^>]*>\s*(?:Loading\.{3}|Just a moment\.\.\.)\s*<\/title>/i.test(text))
      throw Error('源站要求浏览器验证，请前往原站阅读或更换书源。')
    if(page===0&&meta&&!polluted&&/^https?:\/\//i.test(url)){
      const rule=chapterTitleRule(src)
      if(rule){
        const title=validChapterTitle(chapterTitleText(rule,text))
        if(title&&!pollutedBookText(title))meta.title=title
      }
    }
    // Only the first response already obtained by the ordinary text reader.
    // Do not alter the address-only optimization or fetch any supplemental URL.
    if (page === 0 && rc.subContent && !polluted && /^https?:\/\//i.test(url)) {
      const value = textSupplement(rc.subContent,text)
      if (value && !pollutedBookText(value)) supplement=value
    }
    let html = ''
    let next = ''
    const baseUrl: string = url
    const nextRule = links.follow ? rc.nextContentUrl : undefined
    const interleaved=rc.content?.includes('%%')&&/^https?:\/\//i.test(url)?mainTextInterleave(rc.content,text):undefined
    if(interleaved!==undefined)plainInterleave=true
    const all=sourceMediaKind(src)==='text'&&runtimeMediaKind(ctx.book.type)==='text'&&rc.content?.trim().endsWith('@all')&&/^https?:\/\//i.test(url)?mainTextAll(rc.content,text):undefined
    if(all!==undefined){
      staticAll=true
      html=all
      // Without an existing pagination rule, there is no reason to parse
      // resource-bearing HTML outside the inert text selector.
      if(nextRule){
        const root=parseSigmaPage(text).root
        next=await pick(ctx,root,nextRule,baseUrl,true)
      }
    } else {
      const parsed=parseSigmaPage(text,isLegadoDataAddress(url))
      if(parsed.kind==='data'){
        html=await pick(ctx,parsed.root,rc.content,baseUrl,true)
        next=await pick(ctx,parsed.root,nextRule,baseUrl,true)
      } else if(parsed.kind==='json'||parsed.kind==='invalid_json'){
      const data=parsed.root
      // A static JSON root of primitive paragraphs is ordinary text only.
      // Keep selectors used for addresses, images and scripts unchanged.
      const rootText=sourceMediaKind(src)==='text'&&runtimeMediaKind(ctx.book.type)==='text'
        &&/^(?:@json:\s*)?\$$/i.test(rc.content?.trim()||'')
        &&Array.isArray(data)&&data.every(v=>v===null||['string','number','boolean'].includes(typeof v))
        ?data.map(v=>v==null?'':String(v)).join('\n'):undefined
      if(rootText!==undefined)plainInterleave=true
      html = rootText ?? interleaved ?? await pick(ctx, data, rc.content, baseUrl, true)
      next = await pick(ctx, data, nextRule, baseUrl,true)
      } else {
        const doc=parsed.root
        const ordinaryText = sourceMediaKind(src)==='text' && runtimeMediaKind(ctx.book.type)==='text' && /^https?:\/\//i.test(url)
        const xpathLayout=ordinaryText ? resolveSigmaXPathElementLayout(doc,rc.content,textOnlyLayout) : undefined
        if(xpathLayout!==undefined)staticAll=true
        const plainText=ordinaryText ? resolveStaticHybridText(doc,rc.content) ?? cssParagraphs(doc,rc.content) : undefined
        if (plainText!==undefined) plainInterleave=true
        html=interleaved??xpathLayout??plainText??await pick(ctx,doc,rc.content,baseUrl,true)
        next=await pick(ctx,doc,nextRule,baseUrl,true)
      }
    }
    if (html && pollutedBookText(html)) polluted = true
    links.add(next, baseUrl)
    if (!readable(html) && (page > 0 || links.remaining))
      throw Error('正文分页中途没有有效内容，未能完整载入')
    if (html) parts.push(html)
    url = links.take()
  }

  throwIfAborted(signal)
  if (url) throw Error('正文超过单次加载上限，未能完整载入')
  const joined=purify(joinContentPages(parts), rc.replaceRegex)
  // Newly supported pure text cannot become image/link markup, even after
  // applying the reader's existing replacement rule.
  const out = staticAll?paragraphs(textOnlyLayout(joined)):sanitize(paragraphs(plainInterleave?joined.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'):joined))
  if (pollutedBookText(out)) polluted = true
  if (meta) meta.polluted = polluted
  if (polluted) throw new Error(POLLUTED_BOOK_ERROR)
  // Keep the primary replacement/sanitizer and alternate detection unchanged.
  // The supplement cannot restore a missing primary body or create links/images.
  if (!supplement || !readable(out)) return out
  const plain = supplement.split('\n').map(line=>'<p>'+line.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')+'</p>').join('')
  // Both fields can select the same body or tail. Compare complete paragraphs.
  if (out.endsWith(plain)) return out
  return out+plain
}

const contentPrefix='book:content:v3:'
function contentKey(src: BookSource, url: string, opts?: BookFetchOptions) {
  // Scripts can depend on chapter metadata and on which of the two next
  // addresses is primary. Use the same identity for title, body and alternate.
  return contentPrefix+JSON.stringify([src.sourceId ?? src.bookSourceUrl, url,
    opts?.bookUrl, opts?.chapter?.name, opts?.chapter?.index, opts?.nextChapterUrls?.slice(0, 2) ?? [],
    src.ruleContent?.subContent, chapterTitleRule(src)])
}

interface CachedChapter {
  html: string
  polluted: boolean
  title?:string
}

function cachedChapterHtml(hit: unknown): string | undefined {
  if (typeof hit === 'string') return pollutedBookText(hit) ? undefined : hit
  if (hit && typeof hit === 'object' && typeof (hit as CachedChapter).html === 'string') {
    const value = hit as CachedChapter
    return value.polluted || pollutedBookText(value.html) ? undefined : value.html
  }
  return undefined
}

// Only a candidate list. Verify the whole cache key, including pagination boundaries, before reading.
export function cachedBodyKeys() {
  return new Set(cachedKeys(contentPrefix).map(key=>{
    const [source,url]=JSON.parse(key.slice(contentPrefix.length))
    return JSON.stringify([String(source),url])
  }))
}
export function cachedBody(src:BookSource,chapter:Chapter,nextChapterUrls:readonly string[]) {
  for (const url of chapterUrls(chapter)) {
    const key=contentKey(src,url,{chapter,bookUrl:chapter.bookUrl,nextChapterUrls})
    const hit=cachedChapterHtml(cacheGet(key))
    if (hit) return hit
  }
}

export async function content(
  src: BookSource,
  chapterUrl: string,
  opts?: BookFetchOptions,
): Promise<string> {
  if(sourceMediaKind(src)!=='text')throw Error('该书源不是文字正文类型')
  const cacheKey = contentKey(src, chapterUrl, opts)
  if (opts?.fresh) cacheDelete(cacheKey)
  const result = await cached<CachedChapter>(
    cacheKey,
    TTL.content,
    async (signal) => {
      const meta:{polluted:boolean;title?:string} = { polluted: false }
      const html = await contentRaw(src, chapterUrl, signal, !!opts?.fresh, meta,opts?.bookUrl,opts?.chapter,opts?.nextChapterUrls)
      return { html, polluted: !!meta.polluted,...(meta.title?{title:meta.title}:{}) }
    },
    opts?.signal,
    (value) => readable(value.html) && !value.polluted && !pollutedBookText(value.html),
  )
  if (result.polluted || pollutedBookText(result.html)) {
    cacheDelete(cacheKey)
    throw new Error(POLLUTED_BOOK_ERROR)
  }
  return result.html
}

/** Display metadata comes only from a successfully cached body that matches
 * the body currently shown (including alternate/cache/prefetch paths).
 * The directory chapter object and its stable reading-position key stay intact. */
export function chapterContentTitle(src:BookSource,chapter:Chapter,html:string,nextChapterUrls?:readonly string[]):string {
  if(!chapterTitleRule(src)||!readable(html))return ''
  for(const url of chapterUrls(chapter)){
    const hit=cacheGet<CachedChapter>(contentKey(src,url,{chapter,bookUrl:chapter.bookUrl,nextChapterUrls}))
    if(hit&&typeof hit==='object'&&!hit.polluted&&hit.html===html&&readable(hit.html)){
      const title=validChapterTitle(hit.title)
      if(title&&!pollutedBookText(title))return title
    }
  }
  return ''
}

export async function chapterContent(src: BookSource, chapter: Chapter, opts?: BookFetchOptions) {
  throwIfAborted(opts?.signal)
  if(!isReadableChapter(chapter))throw Error('分卷标题或空地址不是可阅读章节')
  if((chapter.mediaKind??sourceMediaKind(src))!=='text')throw Error('该章节不是文字正文，请使用对应媒体浏览器')
  // 主地址为空时只会缓存备用正文。回看时直接复用，避免重复等待无效地址。
  const options = {...opts,bookUrl:chapter.bookUrl,chapter}
  if (chapter.alternate && !opts?.fresh && !requestLane(opts?.signal)) {
    const hit = cachedChapterHtml(cacheGet<unknown>(contentKey(src, chapter.url,options))) ??
      cachedChapterHtml(cacheGet<unknown>(contentKey(src, chapter.alternate,options)))
    if (hit) return hit
  }
  return loadChapter(chapter, url => content(src, url, options), opts?.signal)
}

/** Resolve a rule only for the explicitly selected media chapter. */
async function chapterMediaValue(src:BookSource,chapter:Chapter,opts:BookFetchOptions|undefined,multiple:boolean):Promise<string>{
  throwIfAborted(opts?.signal)
  const ctx=ctxOf(src,{...opts,bookUrl:chapter.bookUrl})
  beginChapter(ctx,chapter.url,chapter,opts?.nextChapterUrls)
  const rule=src.ruleContent?.content
  let value=chapter.url
  if(rule){
    const direct=decodeLegadoDataAddress(chapter.url)
    const payload=direct!==null?direct:await bookPage(src,chapter.url,await resolveHeaders(src,opts?.signal),opts?.signal,opts?.fresh)
    const parsed=parseSigmaPage(payload,direct!==null)
    if(parsed.kind==='invalid_json')throw Error('媒体章节响应格式无效')
    value=await pick(ctx,parsed.root,rule,chapter.url,multiple)
  }
  throwIfAborted(opts?.signal)
  return value.trim()
}

/** Strict direct public image pages; return metadata only, no image bytes or
 * cached media URLs. The reader fetches visible pages anonymously. */
export async function chapterImageResources(src:BookSource,chapter:Chapter,opts?:BookFetchOptions):Promise<{kind:'image';urls:string[]}>{
  throwIfAborted(opts?.signal)
  if((chapter.mediaKind??sourceMediaKind(src))!=='image')throw Error('该章节不是已识别的图片类型')
  if(chapter.isVip||chapter.isPay||chapter.isVolume)throw Error('会员、付费或分卷章节暂不支持直接阅读')
  return {kind:'image',urls:publicImagePages(await chapterMediaValue(src,chapter,opts,true))}
}
