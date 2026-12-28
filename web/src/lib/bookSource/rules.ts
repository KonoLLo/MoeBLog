// 单值、元数据和列表规则求值。脚本交给原有的独立沙箱执行。
import { throwIfAborted } from '../abort'
import { requestLane } from '../requestBudget'
import { bookQueryAll } from '../bookCssText'
import { evalBookSourceJs } from '../bookSourceSandbox'
import { combine, isXPathRule, jsonPath } from '../legadoRules'
import { looksLikeJson } from '../sigmaPage'
import { type RuleCtx, serializeElements, jsInput, typedRuleValue, scriptRoot } from '../sigmaRuleContext'
import {
  compileSigmaUniform,
  executeSigmaUniform,
  zipSigmaColumns,
  scanSigmaOperators,
  compileSigmaTextTree,
  executeSigmaTextTree,
} from '../sigmaRuleCore'
import {
  resolveStaticText,
  sigmaJsoupIndexSelectors,
  resolveStaticDomTextValues,
  resolveStaticJsonTextValues,
  isPlainObjectRoot,
  legacyMetadataIndexes,
  normalizeListItem,
  resolveStaticList,
  cssSteps,
  isReadRule,
  splitRead,
} from '../sigmaStaticResolver'
import { applyMetadataRegex, applyRegex, splitRuleRegex } from '../sigmaTextRules'
import { splitAssignments, replaceVariables, storeVariable, readVariable } from './variables'
import { resolveSigmaXPathMetadata } from '../sigmaXPathText'
import { bridgeNet, abs } from './request'

export const isJsRule = (r: string) => r.startsWith('<js>') || r.startsWith('@js:')

/**
 * 规则尾部常挂一段 <js>…</js>（繁简转换、去广告之类）。
 * 整条规则都是 <js> 的情况由 runJsRule 处理；这里剥掉的是尾巴上的，
 * 剩下的选择器通常还能用，顶多拿到原始文本——比整条规则作废强。
 */
function stripJs(rule: string): string {
  return rule.replace(/<js>[\s\S]*?<\/js>/g, '').trim()
}

function scriptOptions(ctx: RuleCtx): import('../bookSourceSandbox').EvalOptions {
  return {
    lib: ctx.src.jsLib || '',
    state: ctx.rt.state,
    net: requestLane(ctx.signal)?.offline ? undefined : (req, signal) => bridgeNet(ctx, req, signal),
    signal: ctx.signal,
    sourceKey: ctx.src.bookSourceUrl,
    sourceName:ctx.src.bookSourceName??ctx.src.name??'',
    sourceHeader: String(ctx.src.header ?? ''),
    book:ctx.book,chapter:ctx.chapter,
    nextChapterUrl:ctx.nextChapterUrl,
  }
}

export async function runJsExpr(ctx: RuleCtx, code: string, result: string, baseUrl: string, jsonValue?:unknown): Promise<string> {
  throwIfAborted(ctx.signal)
  return evalBookSourceJs(code, result, baseUrl, {...scriptOptions(ctx),jsonValue})
}

async function runJsElements(ctx: RuleCtx, code: string, elements: any[], baseUrl: string): Promise<string> {
  if (!code) return ''
  throwIfAborted(ctx.signal)
  return evalBookSourceJs(code, '', baseUrl, {
    ...scriptOptions(ctx),
    elements: serializeElements(elements),
  })
}

export async function runJsRule(ctx: RuleCtx, root: any, code: string, baseUrl = ''): Promise<string> {
  const input=jsInput(root)
  const value=typedRuleValue(ctx,root,input)
  return runJsExpr(ctx, code, input, baseUrl,value)
}

export function leadingScript(rule: string) {
  if (!rule.startsWith('<js>')) return
  const end = rule.indexOf('</js>', 4)
  if (end < 0) return
  return { code: rule.slice(4, end).trim(), tail: rule.slice(end + 5).trim() }
}

async function interpolate(ctx: RuleCtx, root: any, text: string, baseUrl: string): Promise<string> {
  const re = /\{\{(@get:\{[^{}]+\}|[^}]+)\}\}/gi
  let out = ''
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    out += replaceVariables(ctx,text.slice(last, m.index))
    const part=m[1].trim()
    const get=part.match(/^java\.get\(\s*(['"])([^'"]+)\1\s*\)$/)
    if(get) out+=readVariable(ctx,get[2])
    else if(part==='book.name') out+=ctx.book.metadata?.name ?? ''
    else if(part==='chapter.title'||part==='title') out+=ctx.chapter?.title ?? ''
    else if(part==='baseUrl') out+=baseUrl
    else out+=await pick(ctx, root, part, baseUrl)
    last = m.index + m[0].length
  }
  return out + replaceVariables(ctx,text.slice(last))
}

// 只读取书源声明的赋值前缀。取值结果是数据，不能再次当作可执行规则。
async function prepareRule(ctx:RuleCtx,root:unknown,rule:string,baseUrl:string) {
  throwIfAborted(ctx.signal)
  let raw=rule.trim().replace(/^@@/,'').trim()
  for(let i=0; /^@put:/i.test(raw); i++){
    const block=splitAssignments(raw)
    if(!block || i>=8) throw Error('书源变量规则格式无效')
    for(const [key,expression] of block.entries) {
      if(typeof expression==='string' && !/^@put:/i.test(expression.trim()))
        storeVariable(ctx,key,await pick(ctx,root,expression,baseUrl))
    }
    raw=block.tail
  }
  if (/^@webjs:|^<webjs>/i.test(raw)) throw Error('原生能力缺失，网页书源不支持 WebView 脚本')
  return raw
}

/** 规则形如「选择器@属性」，属性可以是 text / html / href / src 等；末尾可以挂 ##正则##替换 或 <js> */
export async function pick(ctx: RuleCtx, root: any, rule: string | undefined, baseUrl: string, multiple = false): Promise<string> {
  if (!rule) return ''
  const raw=await prepareRule(ctx,root,String(rule),baseUrl)
  if (!raw) return ''
  if (/^@get:\{[^{}]+\}$/i.test(raw)) return readVariable(ctx,raw.slice(6,-1))
  if (!/##|@js:|<js>/.test(raw)) {
    const uniform=compileSigmaUniform(raw,['&&','||'])
    if(uniform){
      const values=await executeSigmaUniform(uniform,async rule=>{
        const text=await pick(ctx,root,rule,baseUrl,multiple)
        return text?[text]:[]
      })
      return values.join('\n')
    }
    const pair=combine(raw)
    if (pair) {
      const first=await pick(ctx,root,pair.left,baseUrl, multiple)
      if(first && pair.op==='||') return first
      const second=await pick(ctx,root,pair.right,baseUrl, multiple)
      return [first,second].filter(Boolean).join('\n')
    }
  }

  // 脚本后的 ## 只清理脚本输出，不把脚本内的正则当作选择器。
  const cleanup = raw.match(/^(.*<\/js>)\s*##([\s\S]*)$/s)
  if (cleanup) {
    const [pattern, ...replacement] = cleanup[2].split('##')
    return applyRegex(await pick(ctx, root, cleanup[1], baseUrl, multiple), pattern, replacement.join('##'))
  }

  const script = leadingScript(raw)
  if (script) {
    const value = await runJsRule(ctx, root, script.code, baseUrl)
    if (!script.tail) return value
    const data = scriptRoot(value)
    return data == null ? '' : pick(ctx, data, script.tail, baseUrl, multiple)
  }

  /**
   * 「选择器@属性@js:表达式」是「阅读」的两段式：先按前半截取值，再交给 JS 改写。
   * 书本地址常藏在这一步——阅友小说埋在 onclick 里，爱丽丝书屋用 id 拼出来。
   */
  const jsAt = raw.indexOf('@js:')
  if (jsAt >= 0) {
    const head = raw.slice(0, jsAt).trim()
    const expr = raw.slice(jsAt + 4).trim()
    // Reuse the existing bounded typed-row path for a standalone expression.
    // The script receives the same JSON data, not new host capabilities.
    if(!head)return runJsRule(ctx,root,expr,baseUrl)
    const got = await pick(ctx, root, head, baseUrl, multiple)
    // An explicit empty script result is meaningful (e.g. a filtered row).
    // Do not silently restore the raw selector value.
    return runJsExpr(ctx, expr, got, baseUrl)
  }

  // 选择器后挂 <js>…</js>：先取选择器的值，再作为 result 交给 JS 改写（得奇封面地址就是这样算的）
  const tailJs = raw.match(/^([\s\S]*?)<js>([\s\S]*?)<\/js>\s*$/)
  if (tailJs) {
    const head = tailJs[1].trim()
    const code = tailJs[2].trim()
    const got = head ? await pick(ctx, root, head, baseUrl, multiple) : jsInput(root)
    return runJsExpr(ctx, code, got, baseUrl)
  }

  const r = stripJs(raw)
  if (!r) return ''

  if (isJsRule(r)) return ''

  const [head, re = '', ...rest] = splitRuleRegex(r)
  const rep = rest.join('##')
  // 新版书源的规则带 @css: 前缀（`@css:#hotcontent .item`），剥掉就是普通选择器
  const clean = head.trim().replace(/^@json:/i,'').replace(/^@css:\s*/i, '')

  // 带 {{}} 的规则不是选择器，是拼字符串：每个占位符换成它自己那条规则算出来的值
  // （酷我小说的书籍/章节地址就是这么拼的：/novels/api/book/{{$.book_id}}/chapters/{{$.chapter_id}}）
  if (clean.includes('{{') || /@get:\{/i.test(clean)) {
    const joined = await interpolate(ctx, root, clean, baseUrl)
    return applyRegex(joined, re, rep)
  }

  return applyRegex(resolveStaticText(root,clean,baseUrl,multiple,abs),re,rep)
}

/** Sigma's ordinary text getString joins matches with newlines, whereas
 * getString0 is used for a URL. Only change already-supported static textual
 * metadata; keep URL, script and variable rules on their existing path. */
export async function pickMetadata(ctx:RuleCtx,root:any,rule:string|undefined,baseUrl:string):Promise<string> {
  if (!rule) return ''
  rule=await prepareRule(ctx,root,rule,baseUrl)
  if (!/@(?:js|webjs):|<js>|\{\{/i.test(rule) && rule.includes('##')) {
    const [selector,pattern,replacement='',...flags]=splitRuleRegex(rule)
    if(pattern && selector.trim()) return applyMetadataRegex(
      await pickMetadata(ctx,root,selector,baseUrl),pattern,replacement,flags.length>0,
    )
  }
  let raw=rule?.trim().replace(/^@json:\s*/i,'')||''
  if(typeof root?.querySelectorAll==='function'&&raw&&!/@(?:js|webjs|put|get):|<js>|\{\{/i.test(raw)){
    const [head,...replacement]=splitRuleRegex(raw)
    const converted=sigmaJsoupIndexSelectors(head)
    if(converted!==head){
      raw=[converted,...replacement].join('##')
      rule=raw
    }
  }
  const isJSON=isPlainObjectRoot(root)||Array.isArray(root)
  const budget={remaining:50000}
  const column=(part:string)=>isJSON
    ? resolveStaticJsonTextValues(root,part,budget)
    : resolveStaticDomTextValues(root,part)
  const interleave=compileSigmaUniform(raw,['%%'])
  if(interleave){
    // Jsoup getStringList discards empty text columns. Preserve the existing
    // URL and script paths; no previously unreachable address is enabled.
    const lists:string[][]=[]
    let count=0,valid=true
    for(const part of interleave.parts){
      const values=column(part)
      if(!values||(count+=values.length)>2048){valid=false;break}
      lists.push(values)
    }
    if(valid)return zipSigmaColumns(lists,'skip').join('\n')
  }
  const staticRule=!!raw&&!/@(?:js|webjs|put|get):|<js>|\{\{|##|%%/i.test(raw)
  const jsonStructure=scanSigmaOperators(raw)
  if(staticRule&&typeof root?.querySelectorAll==='function'&&isXPathRule(raw)){
    const value=resolveSigmaXPathMetadata(root,raw)
    if(value!==undefined)return value
  }
  if(staticRule&&jsonStructure.operators.length){
    const tree=compileSigmaTextTree(raw,part=>isJSON?/^(?:@json:\s*)?\$[.[]/i.test(part):!isXPathRule(part))
    if(tree){
      const result=executeSigmaTextTree(tree,part=>column(part)?.join('\n'))
      if(result!==undefined)return result
    }
  }
  const staticJson=isJSON&&/^(?:\$\.|\$\[)/.test(raw)&&jsonStructure.balanced&&!jsonStructure.operators.length
  if(staticRule&&staticJson){
    const values=column(raw)
    if(values!==undefined)return values.join('\n')
  }
  const staticDom=typeof root?.querySelectorAll==='function'&&!isXPathRule(raw)
  if(staticRule&&staticDom&&!jsonStructure.operators.length){
    const text=resolveStaticDomTextValues(root,raw)
    if(text!==undefined)return text.join('\n')
  }
  const selection=staticRule&&staticDom?legacyMetadataIndexes(raw):rule
  return pick(ctx,root,selection,baseUrl,staticRule&&(staticJson||staticDom))
}

function parseListText(text: string): any[] {
  const t = String(text || '').trim()
  if (!t) return []
  if (looksLikeJson(t)) {
    try {
      const v = JSON.parse(t)
      if (Array.isArray(v)) return v.map(normalizeListItem)
      if (v && typeof v === 'object') return [v]
    } catch {
      return []
    }
  }
  return []
}

export async function pickList(ctx: RuleCtx, root: any, rule: string | undefined, baseUrl: string): Promise<any[]> {
  if (!rule) return []
  const raw=await prepareRule(ctx,root,String(rule),baseUrl)
  if(!raw)return []
  const script = leadingScript(raw)
  if (script) {
    const value = await runJsRule(ctx, root, script.code, baseUrl)
    if (!script.tail) return parseListText(value)
    const data = scriptRoot(value)
    return data == null ? [] : pickList(ctx, data, script.tail, baseUrl)
  }
  const jsAt = raw.indexOf('@js:')
  if (jsAt >= 0) {
    const head = raw.slice(0, jsAt).trim()
    const expr = raw.slice(jsAt + 4).trim()
    if (head) {
      const elements = await pickList(ctx, root, head, baseUrl)
      return parseListText(await runJsElements(ctx, expr, elements, baseUrl))
    }
    return parseListText(await runJsRule(ctx, root, expr, baseUrl))
  }
  const uniform=compileSigmaUniform(raw,['&&','||','%%'])
  // Keep the existing ordinary-reader anchor rule here. Recovery of a
  // previously empty JSON anchor remains behind its independent static
  // same-origin gate below; a generic algebra change must not bypass it.
  if(uniform)return executeSigmaUniform(uniform,rule=>pickList(ctx,root,rule,baseUrl),'preserve')
  const pair=combine(raw, true)
  if (pair?.op === '%%') {
    // 阅读按第一列行数交错取各列。三列以上也必须一次合并。
    const columns: any[][] = []
    let part: ReturnType<typeof combine> = pair
    while (part?.op === '%%') {
      columns.push(await pickList(ctx, root, part.left, baseUrl))
      const rest = part.right
      part = combine(rest, true)
      if (part?.op !== '%%') columns.push(await pickList(ctx, root, rest, baseUrl))
    }
    return zipSigmaColumns(columns,'preserve')
  }
  if(pair){
    const first=await pickList(ctx,root,pair.left,baseUrl)
    if(first.length && pair.op==='||')return first
    return first.concat(await pickList(ctx,root,pair.right,baseUrl))
  }
  return resolveStaticList(root,raw,stripJs(raw))
}

export function ruleTrue(value:string) {return /^(?:true|1|yes)$/i.test(value.trim())}

/**
 * Legado prefix signs are directory direction, not part of the selector.
 * Enable only an explicitly static, unambiguous selector: never turn a
 * previously invalid signed rule into a new executable script.
 */
export function tocDirection(rule:string|undefined):{rule:string|undefined;direction?:'forward'|'reverse'}{
  if(typeof rule!=='string')return {rule}
  const text=rule.trim()
  if(!/^[+-]/.test(text))return {rule}
  const direction=text[0]==='-'?'reverse':'forward'
  const body=text.slice(1).trim()
  const invalid=()=>{throw Error('目录方向前缀仅支持明确的静态 CSS / JSONPath 选择器')}
  if(!body||body.length>512||/^[+-]/.test(body)||/<\/?js\b|@js\s*:|##|\{\{|\}\}|&&|\|\||%%|[<;{}\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/i.test(body)||isXPathRule(body))return invalid()
  // JSONPath's existing strict grammar validates without traversing a real response.
  const json=body.replace(/^@json:\s*/i,'')
  if(json==='$'||json.startsWith('$.')||json.startsWith('$[')){
    if(/^@css:/i.test(body))return invalid()
    try{jsonPath({},json,{strict:true})}catch{return invalid()}
    return {rule:json,direction}
  }
  if(/^@json:/i.test(body))return invalid()
  const css=body.replace(/^@css:\s*/i,'')
  if(!css||css.startsWith('@')||css.startsWith('/')||/^[+-]/.test(css))return invalid()
  const steps=cssSteps(css)
  if(steps.length>8||steps.some(step=>!step||/^[+@/$-]/.test(step)))return invalid()
  // Validate normal CSS using an inert empty document, without fetching or
  // executing content. The existing static Legado shorthand/index grammar is
  // accepted only as an entire segment, with no attribute extraction/actions.
  const legacyPattern=/^(children|(?:class|tag|id|text)\.[^.![]+)(?:([.!])(-?\d+(?::-?\d+)*)|\[\s*(!?)([\d,:\s-]*)\])?$/
  const read=isReadRule(css)
  if(read&&splitRead(css).path.length!==steps.length)return invalid()
  try{
    const empty=new DOMParser().parseFromString('<html><body></body></html>','text/html')
    for(const step of steps){
      if(isReadRule(step)){if(!legacyPattern.test(step))return invalid();continue}
      if(read)return invalid()
      const selector=step.replace(/:eq\(\s*-?\d+\s*\)$/,'').replace(/:eq\(\s*(\d+)\s*\)/g,(_m,n)=>':nth-child('+(Number(n)+1)+')').replace(/\.-?\d+$/,'')
      if(!selector)return invalid()
      bookQueryAll(empty,selector)
    }
  }catch{return invalid()}
  return {rule:css,direction}
}
