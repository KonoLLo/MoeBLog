/** Pure in-memory reader rule context and message data preparation.
 * The actual sandbox runtime, its network bridge, and its permission checks
 * remain in the existing modules. This file cannot execute source code. */
import type { BookSource } from './bookSource'
import type { SandboxState, SandboxBookState, SandboxChapterState } from './bookSourceSandbox'
import { runtimeType, sourceMediaKind } from './legadoAddress'
import { isPlainObjectRoot } from './sigmaStaticResolver'

export interface SourceRuntime {
  state: SandboxState
  books: Map<string,SandboxBookState>
}

const runtimes = new WeakMap<BookSource, SourceRuntime>()

export function runtimeOf(src: BookSource): SourceRuntime {
  let rt = runtimes.get(src)
  if (!rt) {
    rt = { state: { variable: '' }, books:new Map() }
    runtimes.set(src, rt)
  }
  return rt
}

export interface RuleCtx {
  src: BookSource
  rt: SourceRuntime
  signal?: AbortSignal
  fresh?: boolean
  book: SandboxBookState
  chapter?: SandboxChapterState
  nextChapterUrl?: string
  bookUrl?: string
  typedRow?: boolean
}

export function ctxOf(src: BookSource, opts?: {bookUrl?:string;signal?:AbortSignal;fresh?:boolean}): RuleCtx {
  const rt=runtimeOf(src)
  const key=opts?.bookUrl
  let book=key?rt.books.get(key):undefined
  if(!book){
    book={type:runtimeType(sourceMediaKind(src)),values:{}}
    if(key){
      if(rt.books.size>=32){const first=rt.books.keys().next().value;if(first!==undefined)rt.books.delete(first)}
      rt.books.set(key,book)
    }
  }
  return {src,rt,book,bookUrl:opts?.bookUrl,signal:opts?.signal,fresh:opts?.fresh}
}

export function rowContext(ctx: RuleCtx, kind: 'chapter' | 'book' = 'chapter'): RuleCtx {
  const state = ctx.rt.state
  return {
    ...ctx, typedRow:true,
    rt:{ ...ctx.rt, state:{ ...state, sourceValues:{...state.sourceValues}, ruleCache:{...state.ruleCache} } },
    book:{type:ctx.book.type,values:{...ctx.book.values},metadata:{...ctx.book.metadata}},
    chapter:kind==='chapter' ? {values:{}} : undefined,
  }
}

// 变量随源实例、书籍和章节隔离。不给列表和阅读记录增加可序列化的私有字段。
export function rememberBook(ctx:RuleCtx, url:string) {
  if (!url || ctx.signal?.aborted) return
  const target = ctxOf(ctx.src,{bookUrl:url}).book
  // 重搜同一本书时保留详情页独有的值，列表新写入的变量优先。
  const merged = {...ctx.book.values}
  let count = Object.keys(merged).length
  for (const [key,value] of Object.entries(target.values)) {
    if (count>=64) break
    if (!Object.hasOwn(merged,key)) { merged[key]=value; count++ }
  }
  target.values = merged
  target.metadata = {...ctx.book.metadata,...target.metadata}
}

const chapterFields = new WeakMap<SandboxBookState, Map<string,Record<string,string>>>()

export function rememberChapter(book:SandboxBookState,url:string,values?:Record<string,string>) {
  let entries = chapterFields.get(book)
  if (!values || url.length>4096 || JSON.stringify(values).length>4096) {
    entries?.delete(url)
    return
  }
  if (!entries) chapterFields.set(book, entries = new Map())
  if (entries.size>=512 && !entries.has(url)) entries.delete(entries.keys().next().value!)
  entries.set(url, {...values})
}

export function beginChapter(ctx:RuleCtx,url:string,chapter?:{name:string;index?:number},nextChapterUrls?:readonly string[]) {
  ctx.chapter = {
    title:chapter?.name,index:chapter?.index,
    values:{...chapterFields.get(ctx.book)?.get(url)},
  }
  ctx.nextChapterUrl = nextChapterUrls?.[0]
}

/** `<js>` 规则里的 result：整页取文档的 HTML，节点取自身 outerHTML，JSON 对象取序列化文本 */
export function jsInput(root: any): string {
  if (typeof root === 'string') return root
  if (root?.documentElement) return root.documentElement.outerHTML
  if (root?.outerHTML !== undefined) return root.outerHTML
  if (root?.innerHTML !== undefined) return root.innerHTML
  if (root && typeof root === 'object') {
    try {
      return JSON.stringify(root)
    } catch {
      return ''
    }
  }
  return String(root ?? '')
}

/**
 * 跑书源里的一段 JS，返回它算出的文本。result 是上游取到的值，baseUrl 是当前页面/书源地址。
 * 代码只发往独立的沙箱 Worker，不接触 window、Cookie、DOM 或后台接口；主线程只收字符串结果。
 * 三种写法依次尝试：单个表达式（`return (code)`）、带顶层 return 的语句块、
 * 以及「最后一个表达式的值就是结果」（阅读的规则常常不写 return，用 eval 取完成值）。
 */
function readAttrs(el: any): Record<string, string> {
  const out: Record<string, string> = Object.create(null)
  const attrs = el?.attributes
  if (!attrs) return out
  for (let i = 0; i < attrs.length; i++) {
    const a = attrs[i]
    if (a?.name) out[a.name] = String(a.value ?? '')
  }
  return out
}

/** 目录 JS 规则拿到的 result 是元素列表，序列化后交给沙箱里的轻量元素包装。 */
export function serializeElements(elements: any[]): unknown[] {
  let budget = 6000
  const walk = (node: any, depth=0): any => {
    if (!node) return null
    if(budget<=0||depth>64)throw Error('书源元素超过上限，未能完整解析')
    if (typeof node === 'string') {
      budget -= 1
      return node
    }
    if (node.nodeType === 3) {
      budget -= 1
      return String(node.textContent ?? '')
    }
    if (!node.tagName || node.nodeType !== 1) return null
    budget -= 1
    const children: unknown[] = []
    for (const child of node.childNodes || []) {
      const item = walk(child,depth+1)
      if (item !== null) children.push(item)
    }
    return { tag: String(node.tagName).toLowerCase(), attrs: readAttrs(node), children }
  }
  return elements.map(node=>walk(node)).filter((node) => node !== null)
}


export function typedRuleValue(ctx:RuleCtx,root:unknown,input:string):unknown {
  if(!ctx.typedRow||!isPlainObjectRoot(root)||input.length>65536)return undefined
  try{
    if(new TextEncoder().encode(input).length>65536)return undefined
    const value=JSON.parse(input)
    return isPlainObjectRoot(value)?value:undefined
  }catch{return undefined}
}

// 脚本只在沙箱运行。后续规则来自书源定义，绝不把返回的页面当作规则执行。
export function scriptRoot(value: string): any {
  const text = value.trim()
  if (!text) return null
  if (/^[\s]*[[{]/.test(text)) {
    try { return JSON.parse(text) } catch { return null }
  }
  if (text.startsWith('<')) return new DOMParser().parseFromString(text, 'text/html')
  return text
}
