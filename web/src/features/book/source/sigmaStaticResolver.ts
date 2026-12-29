/** Independent static reader rules. This module has no source context, fetch,
 * variables, script runner, storage, rendering, or new URL policy. Its
 * address resolver is the existing caller's explicitly supplied normalizer. */
import { jsonPath, isXPathRule, xpath, readIndexes } from './legadoRules'
import { bookOwnText, bookQueryAll } from './bookCssText'
type AddressResolver=(value:string,base:string)=>string
export const READ_ATTRS = new Set(['text', 'html', 'ownText', 'textNodes', 'href', 'src', 'title', 'alt', 'id', 'class', 'value'])

export const isReadRule = (r: string) => /^(?:(?:class|tag|id|text)\.|children(?:[.@!\[]|$))/.test(r)

// 仅在选择器顶层按 @ 分层，保留属性值、伪类参数和转义字符。
export function cssSteps(rule: string) {
  const parts: string[] = []
  let depth = 0, start = 0, quote = ''
  for (let i = 0; i < rule.length; i++) {
    const c = rule[i]
    if (c === '\\') { i++; continue }
    if (quote) {
      if (c === quote) quote = ''
    } else if (c === '"' || c === "'") quote = c
    else if (c === '[' || c === '(') depth++
    else if (c === ']' || c === ')') depth--
    else if (!depth && c === '@') {
      parts.push(rule.slice(start, i).trim())
      start = i + 1
    }
  }
  parts.push(rule.slice(start).trim())
  return parts
}

function cssNodes(root: any, steps: string[], ownTextSelector=false) {
  let nodes = [root]
  for (const step of steps) {
    if (!step) continue
    nodes = nodes.flatMap(node => {
      if (isReadRule(step)) return selectAll(node, step)
      if (/:eq\(|\.-?\d+$/.test(step)) {
        const one = queryAt(node, step, ownTextSelector)
        return one ? [one] : []
      }
      return bookQueryAll(node,step,ownTextSelector)
    })
    if (!nodes.length) break
  }
  return nodes
}

/** 「阅读」的 CSS 简写会在选择器末尾带序号：div.author.0 是第 0 个匹配 */
function queryAt(root: any, sel: string, ownTextSelector=false): any {
  const eq = sel.match(/^(.*?):eq\(\s*(-?\d+)\s*\)\s*$/)
  if (eq && eq[1]) {
    try {
      const list = bookQueryAll(root,eq[1],ownTextSelector)
      const n = Number(eq[2])
      return list[n < 0 ? list.length + n : n] ?? null
    } catch {
      return null
    }
  }
  if (sel.includes(':eq(')) {
    const replaced = sel.replace(/:eq\(\s*(\d+)\s*\)/g, (_m, n) => `:nth-child(${Number(n) + 1})`)
    try {
      return /:contains\(/i.test(replaced)||ownTextSelector&&/:containsOwn\(/i.test(replaced)
        ?bookQueryAll(root,replaced,ownTextSelector)[0]??null:root.querySelector(replaced)
    } catch {
      return null
    }
  }
  const m = sel.match(/^(.*)\.(-?\d+)$/)
  if (!m || !m[1]) {
    try {
      return /:contains\(/i.test(sel)||ownTextSelector&&/:containsOwn\(/i.test(sel)
        ?bookQueryAll(root,sel,ownTextSelector)[0]??null:root.querySelector(sel)
    } catch {
      return null
    }
  }
  try {
    const list = bookQueryAll(root,m[1],ownTextSelector)
    const i = Number(m[2])
    return list[i < 0 ? list.length + i : i] ?? null
  } catch {
    return null
  }
}

function selectAll(el: any, seg: string): any[] {
  const match = /^(children|(?:class|tag|id|text)\.[^.![]+)(?:([.!])(-?\d+(?::-?\d+)*)|\[\s*(!?)([^\]]*)\])?$/.exec(seg)
  if (!match) return []
  const [kind, name] = match[1].split('.')
  let list: any[]
  if (kind === 'class') list = [...el.getElementsByClassName(name)]
  else if (kind === 'tag') list = [...el.getElementsByTagName(name)]
  else if (kind === 'id') list = [...el.querySelectorAll(`[id="${name}"]`)]
  else if (kind === 'children') list = [...el.children]
  else if (kind === 'text') {
    // 阅读的 text.关键词 只匹配元素自身的文字，避免误选包裹链接的整块目录。
    const keyword = name.replace(/\s+/g, ' ').toLowerCase()
    list = []
    const matches = (node: any) => {
      if (/^(SCRIPT|STYLE)$/.test(node.tagName)) return
      const own = nodeValue(node, 'ownText', '', value=>value)
      if (own && own.replace(/\s+/g, ' ').toLowerCase().includes(keyword)) list.push(node)
    }
    if (el.nodeType === 1) matches(el)
    for (const node of el.querySelectorAll('*')) matches(node)
  }
  else return []
  if (match[3]) return readIndexes(list, match[3].replace(/:/g, ','), match[2] === '!')
  return match[5] == null ? list : readIndexes(list, match[5], match[4] === '!')
}

export function splitRead(rule: string): { path: string[]; attr: string } {
  const segs = rule.split('@').map((s) => s.trim()).filter(Boolean)
  const last = segs[segs.length - 1] ?? ''
  const isAttr = READ_ATTRS.has(last) || last.startsWith('data-')
  return isAttr ? { path: segs.slice(0, -1), attr: last } : { path: segs, attr: 'text' }
}

function plainValue(el: any, attr: string, baseUrl: string, address: AddressResolver) {
  let value: unknown = ''
  if (attr === 'text') value = el.text ?? el.textContent ?? el.title ?? el.name ?? ''
  else if (attr === 'html') value = el.html ?? el.innerHTML ?? ''
  else if (attr === 'ownText' || attr === 'textNodes') value = el.ownText ?? el.text ?? ''
  else if (Object.prototype.hasOwnProperty.call(el, attr)) value = el[attr]
  const text = String(value ?? '').trim()
  return attr === 'href' || attr === 'src' ? address(text, baseUrl) : text
}

function nodeValue(el: any, attr: string, baseUrl: string, address: AddressResolver) {
  if (!el) return ''
  if (typeof el !== 'object' && typeof el !== 'function') {
    return attr === 'text' ? String(el).trim() : ''
  }
  const isDom = typeof el.getAttribute === 'function' || typeof el.querySelectorAll === 'function' || el.nodeType != null
  if (!isDom) return plainValue(el, attr, baseUrl, address)
  if (attr === 'text') return (el.textContent || '').trim()
  if (attr === 'html') return (el.innerHTML || '').trim()
  if (attr === 'ownText' || attr === 'textNodes') {
    const direct=[...(el.childNodes || [])].filter((n:any)=>n.nodeType===3).map((n:any)=>String(n.textContent??''))
    return attr==='textNodes'
      ? direct.map(s=>s.trim()).filter(Boolean).join('\n')
      : direct.join('').replace(/\s+/g,' ').trim()
  }
  const value = (typeof el.getAttribute === 'function' ? el.getAttribute(attr) || '' : '').trim()
  return attr === 'href' || attr === 'src' ? address(value, baseUrl) : value
}

function pickRead(root: any, rule: string, baseUrl: string, multiple: boolean, address: AddressResolver): string {
  const { path, attr } = splitRead(rule)
  let nodes = [root]
  for (const seg of path) {
    nodes = nodes.flatMap(node => selectAll(node, seg))
    if (!nodes.length) return ''
  }
  if (!multiple) nodes.length = Math.min(1, nodes.length)
  return nodes.map(node => nodeValue(node,attr,baseUrl,address)).filter(Boolean).join('\n')
}

/** 列表规则：逐级收集所有匹配，最后一段在每个父节点下都取全 */
function pickListRead(root: any, rule: string): any[] {
  for (const one of rule.split('&&')) {
    const { path } = splitRead(one.trim())
    if (!path.length) continue

    let parents: any[] = [root]
    for (const seg of path.slice(0, -1)) {
      const next: any[] = []
      for (const p of parents) next.push(...selectAll(p, seg))
      parents = next
      if (!parents.length) break
    }
    if (!parents.length) continue

    const last = path[path.length - 1]
    const list: any[] = []
    for (const p of parents) list.push(...selectAll(p, last))

    if (list.length) return list
  }
  return []
}

export function isPlainObjectRoot(root: any): boolean {
  return !!root && typeof root === 'object' && !Array.isArray(root)
    && root.nodeType == null && typeof root.querySelectorAll !== 'function' && typeof root.getAttribute !== 'function'
}

/** Primitive JSONPath text results, bounded separately from URL and row extraction. */
export function resolveStaticJsonTextValues(root:unknown,rule:string,budget?:{remaining:number}):string[]|undefined {
  const path=rule.trim().replace(/^@json:\s*/i,'')
  if(!/^(?:\$[.[]|\$$)/.test(path)||path.length>4096||/@(?:js|webjs|put|get):|<\/?js>|\{\{|##/i.test(path))return
  if(!(Array.isArray(root)||isPlainObjectRoot(root)))return
  try{
    const result=jsonPath(root,path,{strict:true,logicalFilters:true,budget})
    const values=Array.isArray(result)?result:[result]
    if(values.length>2048)return
    const text:string[]=[]
    let length=0
    for(const value of values){
      if(value!==null&&!['string','number','boolean'].includes(typeof value))return
      const item=String(value)
      if((length+=item.length+1)>128*1024)return
      text.push(item)
    }
    return text
  }catch{return}
}

export function legacyMetadataIndexes(rule:string):string{
  // The original legacy notation permits a bare bracket index as shorthand
  // for selecting children. Restrict this translation to text extraction,
  // not explicit CSS, arbitrary attribute/address or script rules.
  if(/^@css:/i.test(rule)||/&&|\|\|/.test(rule))return rule
  const steps=cssSteps(rule)
  const attr=steps.at(-1)
  const index=(s:string)=>/^\[\s*!?[\d:,\s-]+\]$/.test(s)&&/[\d:]/.test(s)
  if(!attr||!['text','ownText','textNodes'].includes(attr))return rule
  if(!steps.slice(0,-1).every(s=>index(s)||isReadRule(s)))return rule
  return steps.map(s=>index(s)?'children'+s:s).join('@')
}
/** Jsoup selector indexes are zero-based sibling indexes, not positions
 * in the global match list (https://jsoup.org/apidocs/org/jsoup/select/Selector).
 * Opt in from textual metadata only; existing address/list paths stay intact. */
export function sigmaJsoupIndexSelectors(rule:string):string {
  let quote='',brackets=0,output=''
  for(let i=0;i<rule.length;i++){
    const c=rule[i]
    if(c==='\\'){output+=c+(rule[++i]??'');continue}
    if(quote){output+=c;if(c===quote)quote='';continue}
    if(c==='"'||c==="'"){quote=c;output+=c;continue}
    if(c==='[')brackets++
    else if(c===']')brackets--
    const match=!brackets&&c===':'?rule.slice(i).match(/^:(eq|lt|gt)\(\s*(-?\d{1,7})\s*\)/i):null
    if(!match){output+=c;continue}
    const n=Number(match[2]),kind=match[1].toLowerCase()
    if(kind==='eq')output+=n<0?':not(*)':':nth-child('+(n+1)+')'
    else if(kind==='lt')output+=n<=0?':not(*)':':nth-child(-n+'+n+')'
    else output+=':nth-child(n+'+Math.max(1,n+2)+')'
    i+=match[0].length-1
  }
  return output
}

/** Ordinary Jsoup-style text: ignore data nodes, normalize whitespace,
 * retain inline adjacency and insert boundaries between blocks. Preformatted
 * descendants retain their text. Bounded and used for metadata only. */
function normalizedDomText(root:any):string {
  const block=/^(?:address|article|aside|blockquote|br|caption|dd|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|tbody|td|th|thead|tr|ul)$/i
  const preserve=/^(?:pre|textarea|title|plaintext)$/i
  let value='',space=false,nodes=0
  function boundary(){if(value&&!/\s$/.test(value))space=true}
  function append(text:string,keep:boolean){
    if(value.length+text.length>128*1024)throw Error('静态文字超出上限')
    if(keep){
      if(space&&value&&!/\s$/.test(value)&&text&&!/^\s/.test(text))value+=' '
      space=false;value+=text;return
    }
    for(const c of text){
      if(/\s/u.test(c)){boundary();continue}
      if(space){value+=' ';space=false}
      value+=c
    }
  }
  function visit(node:any,depth=0,keep=false){
    if(++nodes>20000||depth>64)throw Error('静态文字超出上限')
    if(node.nodeType===3){append(String(node.nodeValue??node.textContent??''),keep);return}
    if(node.nodeType!==1&&node.nodeType!==9&&node.nodeType!==11)return
    const name=String(node.tagName??'')
    if(/^(?:script|style)$/i.test(name))return
    const isBlock=block.test(name)
    if(isBlock)boundary()
    for(const child of node.childNodes||[])visit(child,depth+1,keep||preserve.test(name))
    if(isBlock)boundary()
  }
  visit(root)
  return value.trim()
}

/** Original Jsoup getStringList for an already fetched ordinary text atom.
 * This intentionally has no address/HTML/JS path. A caller may use the
 * individual values for interleave without guessing at newline boundaries. */
export function resolveStaticDomTextValues(root:any,rule:string):string[]|undefined {
  if(!root?.querySelectorAll||!rule||rule.length>512||/@(?:js|webjs|put|get):|<\/?js>|\{\{|##|&&|\|\||%%/i.test(rule))return
  const clean=legacyMetadataIndexes(rule.trim()).replace(/^@css:\s*/i,'')
  if(!clean||isXPathRule(clean)||/^@json:|^\$[.[]/.test(clean))return
  const textAttrs=new Set(['text','textNodes','ownText','alt','title'])
  let nodes:any[],attr:string
  try{
    if(isReadRule(clean)){
      const steps=cssSteps(clean).filter(Boolean)
      const last=steps.at(-1)??''
      attr=READ_ATTRS.has(last)||last.startsWith('data-')?steps.pop()!:'text'
      if(!textAttrs.has(attr))return
      nodes=[root]
      // The original legacy selector path may mix legacy shorthand and
      // ordinary CSS atoms. In text metadata only, keep the same bounded
      // selector functions and allow the CSS atom at an intermediate step.
      for(const step of steps){
        nodes=nodes.flatMap(node=>isReadRule(step)?selectAll(node,step):cssNodes(node,[step],true))
        if(nodes.length>2048)return
      }
    }else{
      const steps=cssSteps(clean)
      attr=steps.length>1||READ_ATTRS.has(clean)||clean.startsWith('data-') ? steps.pop()||'text':'text'
      if(!textAttrs.has(attr))return
      nodes=cssNodes(root,steps,true)
    }
    if(nodes.length>2048)return
    return nodes.map(node=>{
      if(attr==='text')return normalizedDomText(node)
      if(attr==='ownText')return bookOwnText(node)
      if(attr==='textNodes')return metadataTextNodes(node)
      return nodeValue(node,attr,'',value=>value)
    }).filter(Boolean)
  }catch{return}
}

function metadataTextNodes(node:Node):string {
  if(node.childNodes.length>20000)throw Error('静态文字超出上限')
  const values:string[]=[]
  let chars=0
  for(const child of node.childNodes){
    if(child.nodeType!==3)continue
    const raw=child.nodeValue??''
    if((chars+=raw.length+1)>128*1024)throw Error('静态文字超出上限')
    const value=raw.replace(/\s+/gu,' ').trim()
    if(value)values.push(value)
  }
  return values.join('\n')
}

/** Pure body-text opt-in for a legacy/CSS hybrid. Not used in address/list
 * extraction, script selection, HTML output or media pages. */
export function resolveStaticHybridText(root:any,rule:string|undefined):string|undefined {
  const raw=rule?.trim()??''
  if(!isReadRule(raw)||/@(?:js|webjs|put|get):|<\/?js>|\{\{|##|&&|\|\||%%/i.test(raw))return
  const {path,attr}=splitRead(raw)
  if(!['text','ownText','textNodes'].includes(attr)||!path.some(step=>!isReadRule(step)))return
  const values=resolveStaticDomTextValues(root,raw)
  return values?.length?values.join('\n'):undefined
}

/** Evaluate an already isolated static text atom. */
export function resolveStaticText(root:any,clean:string,baseUrl:string,multiple:boolean,address:AddressResolver):string {
  if (isXPathRule(clean)) {
    const values=xpath(root,clean).map(x=>{
      if(typeof x==='string') return x
      const value=x.textContent?.trim() ?? ''
      return value && /^(?:href|src)$/i.test(x.nodeName) ? address(value,baseUrl) : value
    })
    return values.join('\n')
  }
  if (isReadRule(clean)) {
    if (!root?.querySelectorAll) return ''
    return pickRead(root, clean, baseUrl, multiple, address)
  }

  if (clean.startsWith('$.') || clean.startsWith('$[')) {
    const v = jsonPath(root, clean, multiple?{logicalFilters:true}:undefined)
    const s = multiple && Array.isArray(v) ? v.join('\n') : String(v ?? '')
    return s
  }

  // 目录 JS 规则返回的对象列表：bookName/text/href 这类字段直接按属性取
  if (isPlainObjectRoot(root) && /^[A-Za-z_$][\w$-]*$/.test(clean) && Object.prototype.hasOwnProperty.call(root, clean)) {
    return nodeValue(root,clean,baseUrl,address)
  }

  // 「@text」表示取当前元素自身，没有选择器；直接写 href/src/text 时也按当前节点的属性取
  const steps = cssSteps(clean)
  const attr = steps.length > 1 || READ_ATTRS.has(clean) || clean.startsWith('data-') ? steps.pop() || 'text' : 'text'

  try {
    // 只有正文需要收集多段。书名、作者、下一页链接仍保留单值语义。
    const nodes = multiple || steps.length > 1
      ? cssNodes(root, steps)
      : [steps[0] ? queryAt(root, steps[0]) : root]
    if (!multiple) nodes.length = Math.min(1, nodes.length)
    return nodes.map(el => nodeValue(el,attr,baseUrl,address)).filter(Boolean).join('\n')
  } catch {
    return ''
  }
}

export function normalizeListItem(item: any): any {
  if (typeof item === 'string') {
    const s = item.trim()
    if (/^[\s]*[[{]/.test(s)) {
      try {
        const parsed = JSON.parse(s)
        if (parsed && typeof parsed === 'object') return parsed
      } catch {
        // 保持原字符串
      }
    }
    return s
  }
  return item
}

/** Evaluate a static list atom without a source runtime. */
export function resolveStaticList(root:any,raw:string,cleaned:string):any[]{
  if (isXPathRule(raw)) return xpath(root,raw)
  const r = cleaned.replace(/^@json:/i,'').replace(/^@css:\s*/i, '')
  if (!r) return []

  if (isReadRule(r)) return pickListRead(root, r)

  if (r.startsWith('$.') || r.startsWith('$[') || r === '$') {
    const v = r === '$' ? root : jsonPath(root, r)
    if (Array.isArray(v)) return v.map(normalizeListItem)
    return []
  }

  // 有些书源写的不是合法 CSS 选择器，抛错就当没有
  try {
    return cssNodes(root, cssSteps(r))
  } catch {
    return []
  }
}

/** Narrow, bounded static path grammar for newly recoverable ordinary reading
 * links. This does not call script selectors, evaluate regex or normalize URLs. */
function ordinaryStaticSteps(path:readonly string[]):boolean {
  if(path.length>8)return false
  const shorthand=/^(?:children|(?:class|tag|id)\.[\p{L}\p{N}_-]{1,80})(?:\.-?\d{1,2}|\[-?\d{1,2}\])?$/u
  const cssAtom=/^(?:[a-zA-Z][a-zA-Z0-9_-]*|[.#][\p{L}\p{N}_-]+)(?:[.#][\p{L}\p{N}_-]+)*(?:\.-?\d{1,2})?$/u
  return path.every(step=>step.length<=128&&(isReadRule(step)?shorthand.test(step):cssAtom.test(step)))
}
function ordinaryStaticPath(rule:string):string[]|undefined {
  const raw=rule.trim().replace(/^@css:\s*/i,'')
  if(!raw||raw.length>512||/@(?:js|webjs|put|get):|<\/?js>|\{\{|##|&&|\|\||%%|[<>;\x00-\x1f\x7f]/i.test(raw))return
  const steps=cssSteps(raw)
  if(/^@css:/i.test(rule.trim())&&steps.some(isReadRule))return
  return steps
}
function ordinaryStaticNodes(root:any,path:readonly string[]):Element[]|undefined {
  if(typeof root?.querySelectorAll!=='function'||!ordinaryStaticSteps(path))return
  try{
    if(root.querySelectorAll('*').length>6000)return
    let nodes:any[]=[root]
    for(const step of path){
      const next:any[]=[]
      for(const node of nodes){
        const selected=isReadRule(step)?selectAll(node,step):cssNodes(node,[step])
        if(next.length+selected.length>2048)return
        next.push(...selected)
      }
      nodes=next
    }
    return nodes.every(node=>node?.nodeType===1)?nodes:undefined
  }catch{return}
}
/** Only previously unsupported legacy-first, CSS-intermediate list paths. */
export function resolveStaticLegacyHybridList(root:any,rule:string|undefined):Element[]|undefined {
  if(typeof rule!=='string')return
  const path=ordinaryStaticPath(rule)
  if(!path||path.length<2||!isReadRule(path[0])||!path.some(p=>!isReadRule(p))||path.some(p=>READ_ATTRS.has(p)&&p!=='html'))return
  return ordinaryStaticNodes(root,path)
}
/** A unique raw href, without URL transformation or evaluating source code.
 * Caller must still validate its origin, policy and context before use. */
export function resolveStaticOrdinaryRawAttribute(root:any,rule:string|undefined,attribute:'href'|'src'):string|undefined {
  if(typeof rule!=='string'||!['href','src'].includes(attribute))return
  const path=ordinaryStaticPath(rule)
  if(!path||path.pop()!==attribute)return
  if(path.length===1&&path[0]==='')path.pop()
  const nodes=ordinaryStaticNodes(root,path)
  if(!nodes?.length)return
  const values=[...new Set(nodes.map(node=>node.getAttribute(attribute)??'').filter(Boolean))]
  return values.length===1?values[0]:undefined
}
export function resolveStaticOrdinaryHref(root:any,rule:string|undefined):string|undefined {
  return resolveStaticOrdinaryRawAttribute(root,rule,'href')
}
export function ordinaryStaticTextRule(rule:string|undefined):boolean {
  if(!rule?.trim())return false
  const path=ordinaryStaticPath(rule)
  if(!path||!['text','ownText','textNodes','alt','title'].includes(path.pop()??''))return false
  if(path.length===1&&path[0]==='')path.pop()
  return ordinaryStaticSteps(path)
}
