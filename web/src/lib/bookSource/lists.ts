// 搜索与发现共用的列表字段解析和排序。
import { runtimeMediaKind, sourceMediaKind, isBookAddress } from '../legadoAddress'
import { isXPathRule, jsonPath } from '../legadoRules'
import { shencouCover } from '../shencouCover'
import { type RuleCtx, rememberBook, rowContext } from '../sigmaRuleContext'
import {
  ordinaryStaticTextRule,
  resolveStaticLegacyHybridList,
  isReadRule,
  splitRead,
  resolveStaticOrdinaryHref,
  cssSteps,
  READ_ATTRS,
} from '../sigmaStaticResolver'
import { abs, safeCover } from './request'
import {
  hybridSourceContext,
  ordinaryHybridRowText,
  hybridReadingTarget,
  recoveredJsonInterleave,
  ordinaryInterleaveRows,
  ordinaryInterleaveTarget,
} from './rowRecovery'
import { pickMetadata, pick, pickList, tocDirection } from './rules'
import type { BookItem, BookSource } from './types'

// 同一行的字段可以通过 @put/@get 传值，并行解析的其他行不能覆盖它。
export async function pickBooks(
  ctx: RuleCtx,
  list: any[],
  rules: { name?: string; author?: string; bookUrl?: string; coverUrl?: string },
  baseUrl: string,
  staticListOnly = false,
): Promise<BookItem[]> {
  const rows = await Promise.all(
    list.map(async (item) => {
      const row = rowContext(ctx,'book')
      const name = await pickMetadata(row, item, rules.name, baseUrl)
      row.book.metadata={name}
      const author = await pickMetadata(row, item, rules.author, baseUrl)
      row.book.metadata.author=author
      const url = abs((await pick(row, item, rules.bookUrl, baseUrl)).trim(), baseUrl)
      const cover = staticListOnly ? undefined : shencouCover(url, item)
      const coverUrl = safeCover(cover ?? abs(await pick(row, item, rules.coverUrl, baseUrl), baseUrl))
      const book:BookItem = {
        name,
        author,
        url,
        cover: coverUrl,
        ...(staticListOnly?{staticListOnly:true as const}:{}),
        ...(runtimeMediaKind(row.book.type)!=='text'||sourceMediaKind(ctx.src)!=='text'?{mediaKind:runtimeMediaKind(row.book.type)}:{}),
      }
      return {book,row}
    }),
  )
  // 无链接的占位行不可打开，也不能作为有效结果写入会话缓存。
  // 整批成功后再按列表顺序发布。重复地址取首次出现的一行。
  const books:BookItem[]=[]
  const seen=new Set<string>()
  for(const {book,row} of rows){
    if(!book.name.trim() || !isBookAddress(book.url))continue
    if(!seen.has(book.url)){
      rememberBook(row,book.url)
      seen.add(book.url)
    }
    books.push(book)
  }
  return books
}

function recoverHybridBooks(src:BookSource,root:any,rule:string|undefined,items:any[],fields:{name?:string;author?:string;bookUrl?:string;coverUrl?:string},base:string):BookItem[] {
  if(!hybridSourceContext(src,base)||!ordinaryStaticTextRule(fields.name)||fields.author&&!ordinaryStaticTextRule(fields.author)||
    Object.values(fields).some(v=>v&&/@(?:js|webjs|put|get):|<\/?js>|\{\{|##|&&|\|\||%%/i.test(v)))return []
  const restored=items.length?items:resolveStaticLegacyHybridList(root,rule)
  if(!restored?.length||restored.length>2048||restored.some(el=>el?.nodeType!==1))return []
  // With existing rows, only newly recoverable hybrid href fields qualify.
  if(items.length&&(!fields.bookUrl||!isReadRule(fields.bookUrl)||!splitRead(fields.bookUrl).path.some(p=>!isReadRule(p))))return []
  return restored.flatMap(el=>{
    const name=ordinaryHybridRowText(el,fields.name),url=hybridReadingTarget(resolveStaticOrdinaryHref(el,fields.bookUrl),base,src)
    return name&&url?[{name,author:ordinaryHybridRowText(el,fields.author),url,cover:'',staticListOnly:true as const}]:[]
  })
}

/** Original Legado direction on already fetched ordinary book lists. Signed
 * rules may previously have matched zero rows, so do not enable executable
 * row rules along with a newly recognized static list selector. */
export async function pickBookList(ctx:RuleCtx,root:any,rule:string|undefined,fields:{name?:string;author?:string;bookUrl?:string;coverUrl?:string},url:string):Promise<BookItem[]> {
  if(!/^https?:\/\//i.test(url)||!rule?.trim().match(/^[+-]/)){
    const items=await pickList(ctx,root,rule,url)
    if(!items.length&&sourceMediaKind(ctx.src)==='text'){
      const recovered=recoveredJsonInterleave(root,rule,Object.values(fields),url)
      // No automatic detail/cover request or newly rendered remote cover for
      // recovered rows; the existing user-selected ordinary detail path stays.
      if(recovered)return (await pickBooks(ctx,ordinaryInterleaveRows(recovered,fields.bookUrl,url),{...fields,coverUrl:undefined},url,true)).filter(book=>ordinaryInterleaveTarget(book.url,url))
    }
    const books=await pickBooks(ctx,items,fields,url)
    return books.length?books:recoverHybridBooks(ctx.src,root,rule,items,fields,url)
  }
  const signed=tocDirection(rule)
  for(const field of Object.values(fields)){
    if(!field?.trim())continue
    const clean=field.trim().replace(/^@(?:css|json):\s*/i,'')
    const invalid=()=>{throw Error('书籍列表方向前缀仅支持静态列表及静态字段规则')}
    if(clean.length>512||/@(?:js|put|get)\s*:|<\/?js\b|##|\{\{|\}\}|&&|\|\||%%|[<;{}\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/i.test(clean)||isXPathRule(clean))invalid()
    if(clean.startsWith('$.')||clean.startsWith('$[')){
      try{jsonPath({},clean,{strict:true})}catch{invalid()}
      continue
    }
    if(/^@json:/i.test(field))invalid()
    const steps=cssSteps(clean),last=steps.at(-1)||''
    const attr=READ_ATTRS.has(last)||/^data-[-\w]+$/.test(last)
    if(attr)steps.pop()
    else if(steps.length>1||clean.startsWith('@'))invalid()
    if(steps.length===1&&!steps[0]&&attr)steps.pop()
    if(steps.length)try{tocDirection('+'+steps.join('@'))}catch{invalid()}
    else if(!attr)invalid()
  }
  const items=await pickBooks(ctx,await pickList(ctx,root,signed.rule,url),fields,url,true)
  const seen=new Set<string>(),unique=items.filter(item=>{
    if(!/^https?:\/\//i.test(item.url)||seen.has(item.url))return false
    seen.add(item.url);return true
  })
  return signed.direction==='reverse'?unique.reverse():unique
}
