// 书籍详情预处理、字段解析和运行时上下文恢复。
import { sourceMediaKind, isLegadoDataAddress, runtimeMediaKind, runtimeType } from '../legadoAddress'
import { jsonPath } from '../legadoRules'
import { hashText, cacheDelete, cached, TTL } from '../sessionCache'
import { shencouCover } from '../shencouCover'
import { parseSigmaPage } from '../sigmaPage'
import { type RuleCtx, scriptRoot, ctxOf } from '../sigmaRuleContext'
import { isPlainObjectRoot, isReadRule, splitRead, resolveStaticOrdinaryHref } from '../sigmaStaticResolver'
import { resolveHeaders, bookPage, safeCover, abs } from './request'
import { hybridSourceContext, hybridReadingTarget } from './rowRecovery'
import { leadingScript, runJsRule, pick, pickList, pickMetadata } from './rules'
import type { BookSource, BookInfo, BookFetchOptions } from './types'

// 详情字段共用预处理结果，避免为每个字段重新运行同一脚本。
async function detailRoot(ctx: RuleCtx, root: any, rule: string, url: string) {
  const script = leadingScript(rule)
  if (script) {
    const data = scriptRoot(await runJsRule(ctx, root, script.code, url))
    if (data == null) return root
    if (!script.tail) return data
    root = data
    rule = script.tail
  }
  if (rule.startsWith('@js:')) return scriptRoot(await pick(ctx, root, rule, url)) ?? root
  const path = rule.replace(/^@json:\s*/i, '')
  if (path.startsWith('$')) {
    const value = jsonPath(root, path)
    return value && typeof value === 'object' ? value : root
  }
  return (await pickList(ctx, root, rule, url))[0] ?? root
}

/** 书籍详情：按 ruleBookInfo 解析，包含 tocUrl 供目录请求使用 */
async function bookInfoRaw(
  src: BookSource,
  bookUrl: string,
  signal?: AbortSignal,
  fresh = false,
): Promise<BookInfo> {
  const empty: BookInfo = {
    name: '',
    author: '',
    kind: '',
    intro: '',
    cover: '',
    lastChapter: '',
    updateTime: '',
    wordCount: '',
    tocUrl: '',
    ...(sourceMediaKind(src)!=='text'?{mediaKind:sourceMediaKind(src)}:{}),
  }
  const ri = src.ruleBookInfo
  if (!ri) return empty
  const ctx = ctxOf(src, { signal, fresh,bookUrl })
  const headers = await resolveHeaders(src, signal)
  const text = await bookPage(src, bookUrl, headers, signal, fresh)
  let root: any=parseSigmaPage(text,isLegadoDataAddress(bookUrl)).root
  const baseUrl = bookUrl
  if (ri.init?.trim()) root = await detailRoot(ctx, root, ri.init.trim(), baseUrl)
  ctx.typedRow=isPlainObjectRoot(root)
  const name=await pickMetadata(ctx,root,ri.name,baseUrl)
  ctx.book.metadata={name}
  const author=await pickMetadata(ctx,root,ri.author,baseUrl)
  ctx.book.metadata.author=author
  const kind=await pickMetadata(ctx,root,ri.kind,baseUrl)
  const intro=await pickMetadata(ctx,root,ri.intro,baseUrl)
  ctx.book.metadata.abstract=intro
  const cover=await pick(ctx,root,ri.coverUrl,baseUrl)
  const lastChapter=await pickMetadata(ctx,root,ri.lastChapter,baseUrl)
  const updateTime=await pickMetadata(ctx,root,ri.updateTime,baseUrl)
  const wordCount=await pickMetadata(ctx,root,ri.wordCount,baseUrl)
  let tocUrl=await pick(ctx,root,ri.tocUrl,baseUrl)
  // A missing directory entry may be recovered from an ordinary, already
  // read book detail page. It is still only a same-origin link: no fetch,
  // script, alternate address or pagination is added by this parser.
  if(!tocUrl&&hybridSourceContext(src,baseUrl)&&ri.tocUrl&&isReadRule(ri.tocUrl)&&splitRead(ri.tocUrl).path.some(p=>!isReadRule(p))&&
    !src.ruleToc?.catalogUrl&&Object.values(src.ruleToc??{}).every(v=>typeof v!=='string'||!/@(?:js|webjs|put|get):|<\/?js>|\{\{/i.test(v))){
    tocUrl=hybridReadingTarget(resolveStaticOrdinaryHref(root,ri.tocUrl),baseUrl,src)
  }
  return {
    name,
    author,
    kind,
    intro,
    cover: safeCover(shencouCover(bookUrl) || abs(cover,bookUrl)),
    lastChapter,
    updateTime,
    wordCount,
    tocUrl: tocUrl ? abs(tocUrl, bookUrl) : '',
    ...(runtimeMediaKind(ctx.book.type)!=='text'||sourceMediaKind(src)!=='text'?{mediaKind:runtimeMediaKind(ctx.book.type)}:{}),
  }
}

export async function bookInfo(
  src: BookSource,
  bookUrl: string,
  opts?: BookFetchOptions,
): Promise<BookInfo> {
  if(sourceMediaKind(src)==='audio')throw Error('不支持听书源')
  const id = src.sourceId ?? src.bookSourceUrl
  const cacheKey = `book:info:${id}:${hashText(bookUrl)}`
  if (opts?.fresh) cacheDelete(cacheKey)
  const info=await cached(
    cacheKey,
    TTL.detail,
    (signal) => bookInfoRaw(src, bookUrl, signal, !!opts?.fresh),
    opts?.signal,
    (info) => !!(info.name || info.intro || info.cover || info.tocUrl || info.author),
  )
  // A cache hit must hydrate the context just as a fresh detail does.
  const ctx=ctxOf(src,{...opts,bookUrl})
  ctx.book.metadata={name:info.name,author:info.author,abstract:info.intro}
  if(info.mediaKind&&runtimeMediaKind(ctx.book.type)!==info.mediaKind)ctx.book.type=runtimeType(info.mediaKind)
  return info
}
