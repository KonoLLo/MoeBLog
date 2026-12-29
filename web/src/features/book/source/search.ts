// 搜索地址与规则回退、直达书匹配及搜索结果缓存。
import { isLegadoDataAddress, sourceMediaKind } from './legadoAddress'
import { hashText, cacheDelete, cached, TTL } from '@/lib/sessionCache'
import { parseSigmaPage } from './sigmaPage'
import { ctxOf } from './sigmaRuleContext'
import { pickBooks, pickBookList } from './lists'
import { abs, fillUrl, HAS_KEY_SLOT, rememberDirectPage, splitUrlOptions } from './request'
import { fetchBookList } from './listRequest'
import { isJsRule, pickList } from './rules'
import type { BookItem, BookSource, BookFetchOptions } from './types'

// 有些站会把精确搜索直接重定向到小说详情。仅识别明确的书籍元数据。
function directBook(doc: Document, base: string, query: string): BookItem | undefined {
  const meta = (key: string) => doc.querySelector(`meta[property="${key}"]`)?.getAttribute('content')?.trim() || ''
  const bookName = meta('og:novel:book_name')
  if (!bookName && !/^(novel|book)$/i.test(meta('og:type'))) return
  const name = bookName || meta('og:title')
  const normalize = (s: string) => s.normalize('NFKC').replace(/\s/g, '').toLowerCase()
  if (!name || normalize(name) !== normalize(query)) return
  const address = meta('og:novel:read_url') || doc.querySelector('link[rel="canonical"]')?.getAttribute('href') || meta('og:url')
  if (!address) return
  try {
    const url = new URL(address, base)
    if (url.origin !== new URL(base).origin || url.username || url.password || url.href === base) return
    const cover = abs(meta('og:image'), url.href)
    return { name, url: url.href, author: meta('og:novel:author'), cover: /^https?:\/\//i.test(cover) ? cover : '' }
  } catch {
    return
  }
}

function searchTemplate(src: BookSource) {
  const fallback = src.ruleExplore?.url
  return src.ruleSearch?.url || src.searchUrl || (fallback && HAS_KEY_SLOT.test(fallback) ? fallback : '')
}

// 缺搜索地址的源仍可浏览。不能要求必须有列表规则，精确搜索也可能直达详情。
export function canSearchBook(src: BookSource) {
  const tpl = searchTemplate(src)
  return typeof tpl === 'string' && !!tpl.trim() && !/^@webjs:/i.test(tpl.trim()) && sourceMediaKind(src) !== 'audio'
}

// 静态地址和 POST 正文都不随页码变化时，第二页只会重复第一条请求。
export function hasSearchPagination(src: BookSource) {
  const { url, opts } = splitUrlOptions(searchTemplate(src))
  return isJsRule(url) || fillUrl(url, '', 1) !== fillUrl(url, '', 2) ||
    fillUrl(opts.body, '', 1) !== fillUrl(opts.body, '', 2)
}

async function searchRaw(
  src: BookSource,
  key: string,
  page: number,
  signal?: AbortSignal,
  fresh = false,
): Promise<BookItem[]> {
  const ctx = ctxOf(src, { signal, fresh })
  const rs = src.ruleSearch || {}
  const re = src.ruleExplore || {}

  // 「阅读」的书源有几套写法：搜索地址可能在 ruleSearch.url，也可能是旧版的顶层 searchUrl；
  // 还有些书源没单独配搜索，直接复用发现页的地址和规则
  const urlTpl = searchTemplate(src)
  if (!urlTpl) throw new Error('这个书源没有配置搜索地址')

  // 规则同理：搜索规则优先，缺的字段用发现规则补
  const bookList = rs.bookList || re.bookList
  const nameRule = rs.name || re.name
  const authorRule = rs.author || re.author
  const bookUrlRule = rs.bookUrl || re.bookUrl
  const coverRule = rs.coverUrl || re.coverUrl

  const {url,text}=await fetchBookList(ctx,urlTpl,key,page)
  const baseUrl = url
  const parsed=parseSigmaPage(text,isLegadoDataAddress(url))
  if(parsed.kind==='data')return pickBooks(ctx,await pickList(ctx,parsed.root,bookList,baseUrl),{name:nameRule,author:authorRule,bookUrl:bookUrlRule,coverUrl:coverRule},baseUrl)
  if(parsed.kind==='invalid_json')throw Error('源站返回的 JSON 解析不了')
  const fields={name:nameRule,author:authorRule,bookUrl:bookUrlRule,coverUrl:coverRule}
  if(parsed.kind==='json')return pickBookList(ctx,parsed.root,bookList,fields,baseUrl)
  const doc=parsed.root
  const direct = directBook(doc, baseUrl, key)
  if (direct) {
    if (page !== 1) return []
    rememberDirectPage(src, direct.url, text)
    return [direct]
  }
  return pickBookList(
    ctx, doc, bookList,
    { name: nameRule, author: authorRule, bookUrl: bookUrlRule, coverUrl: coverRule },
    baseUrl,
  )
}

export async function search(
  src: BookSource,
  key: string,
  page = 1,
  opts?: BookFetchOptions,
): Promise<BookItem[]> {
  if(sourceMediaKind(src)==='audio')return []
  const id = src.sourceId ?? src.bookSourceUrl
  const signed=(src.ruleSearch?.bookList||src.ruleExplore?.bookList)?.trim().match(/^[+-]/)
  const cacheKey = `book:search:${signed?'v2:direction':'v2'}:${id}:${hashText(`${key}|${page}${signed?'|'+(src.ruleSearch?.bookList||src.ruleExplore?.bookList):''}`)}`
  if (opts?.fresh) cacheDelete(cacheKey)
  const list=await cached(
    cacheKey,
    TTL.search,
    (signal) => searchRaw(src, key, page, signal, !!opts?.fresh),
    opts?.signal,
    (list) => list.length > 0,
  )
  return list.filter(row=>row.mediaKind!=='audio')
}
