// 发现分类和分类书籍分页。
import { isLegadoDataAddress, sourceMediaKind } from './legadoAddress'
import { hashText, cacheDelete, cached, TTL } from '@/lib/sessionCache'
import { parseSigmaPage } from './sigmaPage'
import { ctxOf } from './sigmaRuleContext'
import { pickBookList } from './lists'
import { fetchBookList } from './listRequest'
import { fillUrl } from './request'
import { isJsRule, runJsExpr } from './rules'
import type { BookSource, BookFetchOptions, BookItem } from './types'

export interface ExploreCategory {
  name: string
  url: string
  ranked?: boolean
}

/** Sigma's ordinary text discovery format accepts && and line breaks.
 * Treat structured URL-option data as inert text; keep delimiters inside it
 * and query fragments unchanged. A label without an address is not a link. */
function splitExploreEntries(text:string):string[]{
  const rows:string[]=[]
  let start=0,depth=0,quote='',label=false,addressStarted=false
  type Segment={text:string;label:boolean;separator:string}
  const parts:Segment[]=[]
  for(let i=0;i<text.length;i++){
    const c=text[i]
    if(quote){
      if(c==='\\')i++
      else if(c===quote)quote=''
      continue
    }
    if(depth&& (c==='"'||c==="'")){quote=c;continue}
    if(addressStarted&&(c==='{'||c==='[')){depth++;continue}
    if((c==='}'||c===']')&&depth){depth--;continue}
    if(depth)continue
    if(!addressStarted&&c===':'&&text[i+1]===':'){label=true;addressStarted=true;i++;continue}
    if(c==='\n'||(c==='&'&&text[i+1]==='&')){
      const separator=c==='\n'?'\n':'&&'
      parts.push({text:text.slice(start,i),label,separator})
      if(separator==='&&')i++
      start=i+1;label=false
      addressStarted=separator==='&&'&&/^\s*[^\s&=:]+=/u.test(text.slice(start,start+256))
    }
  }
  parts.push({text:text.slice(start),label,separator:''})
  let current='',separator=''
  for(const p of parts){
    if(p.label){
      if(current)rows.push(current)
      current=p.text
    }else if(current&&separator==='&&'&&/^\s*[^\s&=]+=/u.test(p.text)){
      // An ordinary query value, rather than a new name::address category.
      current+='&&'+p.text
    }
    if(p.separator==='\n'){if(current)rows.push(current);current=''}
    separator=p.separator
  }
  if(current)rows.push(current)
  return rows
}

/** Older source exports can leave a final comma in JSON category arrays.
 * Normalize only commas outside JSON strings, then use the strict data parser.
 * This never evaluates expressions or changes addresses. */
function withoutTrailingJsonCommas(text:string):string {
  let output='', quoted=false, escaped=false
  for(let i=0;i<text.length;i++){
    const c=text[i]
    if(quoted){
      output+=c
      if(escaped)escaped=false
      else if(c==='\\')escaped=true
      else if(c==='"')quoted=false
      continue
    }
    if(c==='"')quoted=true
    if(c===','){
      let next=i+1
      while(next<text.length&&/\s/.test(text[next]))next++
      if(text[next]===']'||text[next]==='}')continue
    }
    output+=c
  }
  return output
}

export function parseStaticExploreText(raw: string): ExploreCategory[] {
  const text = String(raw ?? '').trim()
  if (!text) return []
  if (text.startsWith('[')) {
    try {
      let arr: unknown
      try { arr=JSON.parse(text) } catch { arr=JSON.parse(withoutTrailingJsonCommas(text)) }
      if (Array.isArray(arr)) {
        return arr
          .map((x: any) => {
            // Native text/buttons/toggles/selects are not navigable categories.
            if(x?.type != null && x.type!=='url')return null
            const label=x?.title ?? x?.name
            const name = typeof label==='string' ? label.trim() : ''
            const url = typeof x?.url==='string' ? x.url.trim() : ''
            return name && url ? { name, url, ...(typeof x.ranked === 'boolean' ? { ranked: x.ranked } : {}) } : null
          })
          .filter((x): x is ExploreCategory => x !== null)
      }
    } catch {
      // 不是合法 JSON，落到下面的文本格式
    }
  }
  return splitExploreEntries(text)
    .map((line) => {
      const i = line.indexOf('::')
      if (i < 0) return null
      const name = line.slice(0, i).trim()
      const url = line.slice(i + 2).trim()
      return name && url ? { name, url } : null
    })
    .filter((x): x is ExploreCategory => x !== null)
}

/**
 * 解析 exploreUrl。书源里有三种写法：
 *   文本：「分类名::地址」一行一个
 *   JSON：[{"title":"玄幻","url":"/xuanhuan/{{page}}.html"}]
 *   @js: 脚本（可调 java.ajax 取分类接口后返回 JSON 数组）
 * 只有地址的分类会被留下——地址为空的那些要配合 ruleExplore.url 再拼，这里不处理。
 */
export async function parseExploreUrl(
  src: BookSource,
  opts?: BookFetchOptions,
): Promise<ExploreCategory[]> {
  if (src.enabledExplore === false) return []
  const raw = String(src.exploreUrl ?? '').trim()
  if (!raw) return []
  if (/^@webjs:/i.test(raw)) throw Error('原生能力缺失，网页书源不支持 WebView 分类')
  if (!raw.startsWith('@js:') && !raw.startsWith('<js>')) return parseStaticExploreText(raw)
  const id = src.sourceId ?? src.bookSourceUrl
  const cacheKey = `book:categ:${id}:${hashText(raw)}`
  if (opts?.fresh) cacheDelete(cacheKey)
  return cached(
    cacheKey,
    TTL.static,
    async (signal) => {
      const code =
        raw.startsWith('@js:')
          ? raw.slice(4).trim()
          : raw.replace(/^<js>/, '').replace(/<\/js>$/, '').trim()
      return parseStaticExploreText(
        await runJsExpr(ctxOf(src, { signal, fresh: opts?.fresh }), code, '', src.bookSourceUrl),
      )
    },
    opts?.signal,
    (list) => list.length > 0,
  )
}

/** Static addresses without a page slot would repeat the same request. */
export function hasExplorePagination(src: BookSource, categoryUrl: string) {
  const template = categoryUrl || src.ruleExplore?.url || src.bookSourceUrl
  return isJsRule(template) || fillUrl(template, '', 1) !== fillUrl(template, '', 2)
}

async function exploreRaw(
  src: BookSource,
  categoryUrl: string,
  page: number,
  signal?: AbortSignal,
  fresh = false,
): Promise<BookItem[]> {
  const ctx = ctxOf(src, { signal, fresh })
  const re = src.ruleExplore || {}
  const template=categoryUrl || re.url || src.bookSourceUrl
  if (isJsRule(template) && template!==re.url) {
    const declared=src.exploreUrl?.trim() || ''
    if (isJsRule(declared) || !parseStaticExploreText(declared).some(item=>item.url===template))
      throw Error('不支持把动态分类地址作为脚本执行')
  }
  const {url,text}=await fetchBookList(ctx,template,'',page)
  const parsed=parseSigmaPage(text,isLegadoDataAddress(url))
  if(parsed.kind==='invalid_json')throw Error('源站返回的 JSON 解析不了')
  return pickBookList(ctx,parsed.root,re.bookList,{name:re.name,author:re.author,bookUrl:re.bookUrl,coverUrl:re.coverUrl},url)
}

/** 分类浏览：地址用分类里给的，解析规则走 ruleExplore。翻页靠分类地址里的 {{page}} */
export async function explore(
  src: BookSource,
  categoryUrl: string,
  page = 1,
  opts?: BookFetchOptions,
): Promise<BookItem[]> {
  if(sourceMediaKind(src)==='audio')return []
  const id = src.sourceId ?? src.bookSourceUrl
  const signed=src.ruleExplore?.bookList?.trim().match(/^[+-]/)
  const cacheKey = `book:explore:${/\b(shencou|wowenku)\.com/i.test(src.bookSourceUrl) ? 'v3' : 'v2'}${signed?':direction':''}:${id}:${hashText(signed?categoryUrl+'|'+src.ruleExplore?.bookList:categoryUrl)}:${page}`
  if (opts?.fresh) cacheDelete(cacheKey)
  const list=await cached(
    cacheKey,
    TTL.explore,
    (signal) => exploreRaw(src, categoryUrl, page, signal, !!opts?.fresh),
    opts?.signal,
    (list) => list.length > 0,
  )
  return list.filter(row=>row.mediaKind!=='audio')
}
