// A local, pure selector bridge for Legado rule JS. No network, live DOM,
// browser storage, source credentials, arbitrary scripts or regex evaluation.
import { combine, jsonPath, isXPathRule, xpath, readIndexes } from './legadoRules'
import { scanSigmaOperators, zipSigmaColumns } from './sigmaRuleCore'
import { isLegadoDataAddress } from './legadoAddress'

export type SelectionKind = 'texts' | 'elements'
export interface SelectionRequest {
  kind: SelectionKind
  rule: string
  input: string
  baseUrl: string
  isUrl: boolean
}
export interface SelectionResult {
  kind: 'values' | 'nodes'
  items: unknown[]
}
const MAX_INPUT = 128 * 1024
const MAX_OUTPUT = 128 * 1024
const MAX_ITEMS = 2048
const MAX_NODES = 6000
const MAX_RULE = 2048

export function selectionKey(req:SelectionRequest):string {
  return JSON.stringify([req.kind,req.rule,req.input,req.baseUrl,req.isUrl])
}

export function validateSelection(raw:unknown):SelectionRequest {
  if(!raw||typeof raw!=='object')throw Error('书源选择器参数无效')
  const o=raw as Partial<SelectionRequest>
  if((o.kind!=='texts'&&o.kind!=='elements')||typeof o.rule!=='string'||typeof o.input!=='string'||
    typeof o.baseUrl!=='string'||typeof o.isUrl!=='boolean'||o.rule.length>MAX_RULE||o.baseUrl.length>2048||
    o.input.length>MAX_INPUT||new TextEncoder().encode(o.input).length>MAX_INPUT)throw Error('书源选择器输入超出预算或无效')
  return {kind:o.kind,rule:o.rule,input:o.input,baseUrl:o.baseUrl,isUrl:o.isUrl}
}

// HTML parsed only as an inert template in a detached blank document.
// Never append the template or selected nodes to an active page/document.
function inertRoot(input:string):DocumentFragment {
  const detached=new DOMParser().parseFromString('<html><body></body></html>','text/html')
  const template=detached.createElement('template')
  template.innerHTML=input
  const root=template.content
  if(!root||typeof root.querySelectorAll!=='function')throw Error('当前浏览器不支持独立书源选择器')
  if(root.querySelectorAll('*').length>MAX_NODES)throw Error('书源选择器节点超出预算')
  return root
}
function ownText(el:Element):string {
  return [...el.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent??'').join('').trim()
}
function valueOf(el:Element,attr:string):string {
  if(attr==='text')return (el.textContent??'').trim()
  if(attr==='ownText')return ownText(el)
  if(attr==='textNodes')return [...el.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent??'').join('\n').trim()
  if(attr==='html')return el.innerHTML
  if(attr==='outerHtml')return el.outerHTML
  return (el.getAttribute(attr)??'').trim()
}
function urlValue(raw:string,base:string):string {
  if(!raw.trim())return ''
  if(isLegadoDataAddress(raw))return raw
  try{
    const url=base?new URL(raw,base):new URL(raw)
    return /^https?:$/.test(url.protocol)&&!url.username&&!url.password?url.href:''
  }catch{
    try{const url=new URL(raw);return /^https?:$/.test(url.protocol)&&!url.username&&!url.password?url.href:''}catch{return ''}
  }
}
function stringValue(x:unknown):string {
  if(x==null)return ''
  if(typeof x==='object')return JSON.stringify(x)
  return String(x)
}
function attrSteps(rule:string):string[] {
  let quote='',depth=0,start=0
  const parts:string[]=[]
  for(let i=0;i<rule.length;i++){
    const c=rule[i]
    if(c==='\\'){i++;continue}
    if(quote){if(c===quote)quote='';continue}
    if(c==="'"||c==='"')quote=c
    else if(c==='('||c==='[')depth++
    else if(c===')'||c===']')depth--
    else if(c==='@'&&!depth){parts.push(rule.slice(start,i).trim());start=i+1}
  }
  parts.push(rule.slice(start).trim())
  return parts
}
// Only inspect rules containing %% so legacy &&/|| evaluation is untouched.
// Ignore quotes, escaped delimiters and balanced CSS/JSON groups; reject a
// top-level mix or malformed/dangling interleave instead of guessing precedence.
function interleaveColumns(rule:string):string[]|undefined {
  if(!rule.includes('%%'))return
  const {parts,operators:ops,balanced}=scanSigmaOperators(rule)
  if(!ops.includes('%%')){
    if(!balanced)throw Error('书源 JS 交错列表分隔符不明确')
    return
  }
  if(!balanced||ops.some(op=>op!=='%%')||parts.length>8||parts.some(p=>!p))throw Error('书源 JS 交错列表规则无效、混合组合或超出预算')
  return parts
}
function isRuleSafe(rule:string):boolean {
  return !!rule&&rule.length<=MAX_RULE&&!/@js:|<\s*\/?\s*js\s*>|@(?:put|get):|\{\{|##/i.test(rule)
}
function css(rule:string):string {
  // Common Legado shorthand without index/range syntax; selectors with
  // more elaborate native behavior are intentionally not emulated here.
  const m=rule.match(/^(class|id|tag)\.([-\w]+)$/)
  if(m)return m[1]==='class'?'.'+m[2]:m[1]==='id'?'#'+m[2]:m[2]
  if(rule.length>512||/:has\s*\(|::|^(?:class|id|tag|text)\.|^children(?:\.|$)|:eq\s*\(/i.test(rule))throw Error('书源 JS 选择器暂不支持该 CSS 简写')
  return rule
}
// Indexed shorthand is applied to each parent's matches, not the flattened
// list. Only the same fixed class/tag/id/children grammar and numeric selection
// as the ordinary reader are accepted; no new selector engine or evaluation.
function indexedStep(step:string) {
  const m=/^(children|(?:class|id|tag)\.[-\w]+)(?:([.!])(-?\d+(?::-?\d+)*)|\[\s*(!?)([^\]]*)\])?$/.exec(step)
  if(!m)return null
  const [kind,name]=m[1].split('.')
  if(kind!=='children'&&m[3]==null&&m[5]==null)return null // original CSS shorthand
  const spec=m[3]!=null?m[3].replace(/:/g,','):m[5]
  const exclude=m[2]==='!'||m[4]==='!'
  if(spec!=null){
    const terms=spec.split(',')
    if(terms.length>64||terms.some(term=>{
      const fields=term.split(':').map(s=>s.trim())
      return fields.length>3||fields.some(f=>f!==''&&(!/^-?\d{1,7}$/.test(f)||Math.abs(Number(f))>1000000))||
        (fields.length===1&&!fields[0])||(fields.length===3&&fields[2]!==''&&Number(fields[2])===0)
    }))throw Error('书源 JS 选择器索引无效或超出预算')
  }
  return {kind,name,spec,exclude}
}
const ATTRS=new Set(['text','ownText','textNodes','html','outerHtml','href','src','title','alt','id','class','value'])
function safeNode(el:Element,budget:{nodes:number},depth=0):unknown {
  if(depth>64||++budget.nodes>MAX_NODES)throw Error('书源选择器序列化超出节点预算')
  const attrs:Record<string,string>=Object.create(null)
  for(const a of [...el.attributes])attrs[a.name]=a.value
  const children:unknown[]=[]
  for(const n of [...el.childNodes]){
    if(n.nodeType===3){if(++budget.nodes>MAX_NODES)throw Error('书源选择器序列化超出节点预算');children.push(n.textContent??'')}
    else if(n.nodeType===1)children.push(safeNode(n as Element,budget,depth+1))
  }
  return {tag:el.tagName.toLowerCase(),attrs,children}
}
// Project the already-inert template into an unnamespaced XML document
// created from a *constant* literal. No active HTML elements, DTDs or live
// document are created from untrusted data. This gives common browser XPath
// paths/axes/predicates a local context without attaching resource elements.
function xpathProjection(root:DocumentFragment):Document {
  const doc=new DOMParser().parseFromString('<html><body/></html>','application/xml')
  const body=doc.documentElement.firstElementChild
  if(!body||typeof doc.evaluate!=='function')throw Error('当前浏览器不支持书源 JS XPath')
  let count=0
  function copy(node:Node,parent:Node,depth=0){
    if(depth>64||++count>MAX_NODES)throw Error('书源 JS XPath 节点超出预算')
    if(node.nodeType===3){parent.appendChild(doc.createTextNode(node.textContent??''));return}
    if(node.nodeType!==1)return
    const el=node as Element
    const name=el.tagName.toLowerCase()
    if(!/^[a-z][a-z0-9_.-]*$/.test(name))return
    const next=doc.createElementNS(null,name)
    for(const a of [...el.attributes]){
      if(/^[a-z_][a-z0-9_.-]*$/i.test(a.name)&&a.name!=='xmlns')next.setAttribute(a.name,a.value)
    }
    parent.appendChild(next)
    for(const n of [...el.childNodes])copy(n,next,depth+1)
  }
  for(const n of [...root.childNodes])copy(n,body)
  return doc
}
function boundItems(items:unknown[]):unknown[] {
  if(items.length>MAX_ITEMS)throw Error('书源 JS 选择结果超出数量预算')
  return items
}
export function selectLocal(request:SelectionRequest, plainInterleave=false):SelectionResult {
  const req=validateSelection(request)
  const rule=req.rule.trim()
  if(!isRuleSafe(rule))throw Error('书源 JS 选择器仅支持纯规则，不执行脚本或正则')
  if(plainInterleave&&(req.kind!=='texts'||req.isUrl||!interleaveColumns(rule)))throw Error('正文交错仅支持静态文字列')
  const input=req.input.trim()
  let json:unknown,hasJson=false
  if(input.startsWith('{')||input.startsWith('[')){
    try{json=JSON.parse(input);hasJson=true}catch{/* HTML/text selector */}
  }
  let html:DocumentFragment|undefined
  const budget={nodes:0}
  let indexedScanned=0,interleaveScanned=0
  function spendInterleaveNodes(count:number){interleaveScanned+=count;if(interleaveScanned>MAX_NODES)throw Error('书源 JS 交错列表节点超出预算')}
  const interleaveBudget={remaining:50000}
  function one(raw:string,depth=0,strictColumn=false):SelectionResult {
    if(depth>16||!isRuleSafe(raw))throw Error('书源 JS 选择器规则超出预算或无效')
    const columns=interleaveColumns(raw)
    if(columns){
      if(strictColumn)throw Error('书源 JS 交错列表不支持嵌套组合')
      let total=0
      const lists=columns.map(column=>{
        const result=one(column,depth+1,true)
        total+=result.items.length
        if(total>MAX_ITEMS)throw Error('书源 JS 交错列表结果超出数量预算')
        return result
      })
      const kind=lists[0].kind
      if(lists.some(list=>list.kind!==kind))throw Error('书源 JS 交错列表结果类型不一致')
      // Original Legado drops empty text/JSON lists before choosing the first
      // anchor. JSoup getElements retains empty lists, including the first.
      const items=zipSigmaColumns(lists.map(list=>list.items),req.kind==='elements'&&!hasJson?'preserve':'skip')
      return {kind,items:boundItems(items)}
    }
    const pair=combine(raw,req.kind==='elements')
    if(pair){
      if(pair.op==='%%'||strictColumn)throw Error('书源 JS 交错列表规则无效')
      const left=one(pair.left.trim(),depth+1)
      if(pair.op==='||'){
        const found=req.kind==='texts'?left.items.some(x=>req.isUrl?!!urlValue(stringValue(x),req.baseUrl):!!stringValue(x)):left.items.length>0
        return found?left:one(pair.right.trim(),depth+1)
      }
      const right=one(pair.right.trim(),depth+1)
      if(!left.items.length)return right
      if(!right.items.length)return left
      if(left.kind!==right.kind)throw Error('书源 JS 选择器组合结果类型不一致')
      return {kind:left.kind,items:boundItems([...left.items,...right.items])}
    }
    const clean=raw.replace(/^@(?:json|css):\s*/i,'')
    const jsonRule=clean==='$'||clean.startsWith('$.')||clean.startsWith('$[')
    if(strictColumn&&(isXPathRule(clean)||hasJson!==jsonRule||hasJson&&/^@css:/i.test(raw)||!hasJson&&/^@json:/i.test(raw)))throw Error('书源 JS 交错列表仅支持同类纯 CSS 或 JSONPath')
    if(isXPathRule(clean)){
      if(hasJson)return {kind:'values',items:[]}
      if(clean.length>512||(clean.match(/\/\//g)?.length??0)>6||(clean.match(/\[/g)?.length??0)>8||
        /\b(?:count|sum|id)\s*\(/i.test(clean))throw Error('书源 JS XPath 规则超出安全子集')
      html??=inertRoot(req.input)
      const projected=xpathProjection(html)
      const list=boundItems(xpath(projected,clean))
      if(req.kind==='elements'&&list.every(x=>typeof x==='object'&&x!==null&&(x as Node).nodeType===1)){
        return {kind:'nodes',items:(list as Element[]).map(el=>safeNode(el,budget))}
      }
      return {kind:'values',items:list.map(x=>typeof x==='string'?x:(x as Node).textContent?.trim()??'')}
    }
    if(jsonRule){
      if(!hasJson)return {kind:'values',items:[]}
      const result=clean==='$'?json:jsonPath(json,clean,strictColumn?{strict:true,budget:interleaveBudget}:undefined)
      const list=Array.isArray(result)?result:result===''?[]:[result]
      if(plainInterleave&&list.some(value=>typeof value!=='string'))throw Error('正文交错仅支持字符串')
      return {kind:'values',items:boundItems(list)}
    }
    if(!hasJson&&/^@?text$/.test(clean)&&!input.startsWith('<')){
      if(strictColumn)throw Error('书源 JS 交错列表仅支持 CSS 或 JSONPath')
      return {kind:'values',items:input?[req.input]:[]}
    }
    if(hasJson){
      if(json&&typeof json==='object'&&!Array.isArray(json)&&Object.hasOwn(json,clean))return {kind:'values',items:[(json as Record<string,unknown>)[clean]]}
      return {kind:'values',items:[]}
    }
    if(!html){
      html=inertRoot(req.input)
      if(plainInterleave)html.querySelectorAll('script,style,iframe,object,embed,link,meta,noscript,template,svg,math,img,picture,source,video,audio,[hidden]').forEach(el=>el.remove())
    }
    const steps=attrSteps(clean)
    if(strictColumn&&steps.some(step=>!step))throw Error('书源 JS 交错列表 CSS 规则无效')
    const last=steps.at(-1)??''
    const attr=req.kind==='texts'&&(steps.length>1||ATTRS.has(last))?steps.pop()||'text':'text'
    if(plainInterleave&&(!['text','ownText','textNodes'].includes(attr)||!steps.length||steps.length>8))throw Error('正文交错仅支持文字属性')
    if(req.kind==='texts'&&(!/^[a-zA-Z][-\w:.]*$/.test(attr)||strictColumn&&!ATTRS.has(attr)&&!/^data-[-\w]+$/.test(attr)))throw Error('书源 JS 选择器属性无效')
    let els:Element[]=[]
    if(!steps.some(x=>x))els=Array.from(html.children)
    else {
      for(const step of steps){
        if(!step)continue
        const indexed=indexedStep(step)
        const ps=els.length?els:[html]
        let matched:Element[]=[]
        if(indexed){
          if(req.kind==='texts'&&!ATTRS.has(attr)&&!/^data-[-\w]+$/.test(attr))throw Error('书源 JS 索引选择器属性无效')
          const {kind,name,spec,exclude}=indexed
          for(const node of ps){
            const list=kind==='children'?Array.from(node.children):Array.from(node.querySelectorAll(kind==='class'?'[class~="'+name+'"]':kind==='id'?'[id="'+name+'"]':name))
            indexedScanned+=list.length
            if(strictColumn)spendInterleaveNodes(list.length)
            if(indexedScanned>MAX_NODES)throw Error('书源 JS 索引选择器节点超出预算')
            const selected=spec==null?list:readIndexes(list,spec,exclude)
            if(matched.length+selected.length>MAX_ITEMS)throw Error('书源 JS 选择结果超出数量预算')
            matched.push(...selected)
          }
        }else{
          const sel=css(step)
          if(strictColumn){
            for(const node of ps){
              let list:Element[]
              try{list=Array.from(node.querySelectorAll(sel))}catch{throw Error('书源 JS 交错列表 CSS 规则无效')}
              spendInterleaveNodes(list.length)
              if(matched.length+list.length>MAX_ITEMS)throw Error('书源 JS 交错列表结果超出数量预算')
              matched.push(...list)
            }
          }else try{matched=ps.flatMap(node=>Array.from(node.querySelectorAll(sel)))}catch{return {kind:req.kind==='elements'?'nodes':'values',items:[]}}
        }
        els=boundItems(matched) as Element[]
        if(!els.length)break
      }
    }
    return req.kind==='elements'
      ?{kind:'nodes',items:els.map(el=>safeNode(el,budget))}
      :{kind:'values',items:els.map(el=>valueOf(el,attr)).filter(Boolean)}
  }
  const selected=one(rule)
  if(req.kind==='texts'){
    selected.items=selected.items.map(stringValue).map(s=>req.isUrl?urlValue(s,req.baseUrl):s)
    selected.items=selected.items.filter(x=>x!=='')
  }
  if(new TextEncoder().encode(JSON.stringify(selected)).length>MAX_OUTPUT)throw Error('书源 JS 选择结果超出大小预算')
  return selected
}

/** Static text-only main-content interleave on a response already fetched by
 * the ordinary reader. Undefined leaves the legacy path untouched; empty
 * denotes a rejected/empty explicit static interleave, never a new URL rule. */
export function mainTextInterleave(rule:string|undefined,input:string):string|undefined {
  if(!rule?.includes('%%')||!isRuleSafe(rule.trim()))return undefined
  try{
    if(!interleaveColumns(rule.trim()))return undefined
    const result=selectLocal({kind:'texts',rule,input,baseUrl:'',isUrl:false},true)
    return result.items.join('\n')
  }catch{return ''}
}

// Text layout only. Generate markup from inert nodes instead of copying
// outerHTML: no attributes, network-capable elements or active DOM survive.
const TEXT_LAYOUT_TAGS=new Set(['p','div','span','br','h1','h2','h3','h4','strong','em','blockquote','ul','ol','li'])
const TEXT_LAYOUT_DROP='script,style,iframe,frame,frameset,object,embed,link,meta,base,noscript,template,svg,math,img,picture,source,video,audio,track,canvas,form,input,button,select,option,textarea,[hidden]'
function renderTextLayout(nodes:Node[]):string {
  let visited=0,size=0
  const chunks:string[]=[]
  const append=(value:string)=>{
    size+=value.length
    if(size>MAX_OUTPUT)throw Error('文字排版超出预算')
    chunks.push(value)
  }
  function visit(node:Node,depth:number){
    if(++visited>MAX_NODES||depth>64)throw Error('文字排版节点超出预算')
    if(node.nodeType===3){
      append((node.textContent??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'))
      return
    }
    if(node.nodeType!==1)return
    const el=node as Element
    if(el.matches(TEXT_LAYOUT_DROP))return
    const name=el.localName.toLowerCase()
    const tag=name==='b'?'strong':name==='i'?'em':name
    const keep=TEXT_LAYOUT_TAGS.has(tag)
    if(keep)append('<'+tag+'>')
    if(tag==='br')return
    for(const child of el.childNodes)visit(child,depth+1)
    if(keep)append('</'+tag+'>')
  }
  for(const node of nodes)visit(node,0)
  const out=chunks.join('')
  if(new TextEncoder().encode(out).length>MAX_OUTPUT)throw Error('文字排版超出预算')
  return out
}

/** Reapply the text-only layout boundary after the existing replace rule. */
export function textOnlyLayout(input:string):string {
  if(typeof input!=='string'||input.length>MAX_INPUT||new TextEncoder().encode(input).length>MAX_INPUT)return ''
  try{return renderTextLayout(Array.from(inertRoot(input).childNodes))}catch{return ''}
}

/** A narrow static CSS @all subset for already-fetched text chapter pages.
 * Other existing rules and any JS/regex are not enabled by this helper. */
export function mainTextAll(rule:string|undefined,input:string):string|undefined {
  if(!rule?.trim().endsWith('@all')||!isRuleSafe(rule.trim()))return undefined
  const raw=rule.trim(),clean=raw.replace(/^@css:\s*/i,'')
  if(raw.length>512||combine(raw,true)||raw.includes('%%')||isXPathRule(raw)||/^@json:/i.test(raw)||!input.trim().startsWith('<')||input.length>MAX_INPUT||new TextEncoder().encode(input).length>MAX_INPUT)return ''
  try{
    const steps=attrSteps(clean)
    if(steps.pop()!=='all'||!steps.length||steps.length>8||steps.some(step=>!step))return ''
    const root=inertRoot(input)
    root.querySelectorAll(TEXT_LAYOUT_DROP).forEach(el=>el.remove())
    let parents:(DocumentFragment|Element)[]=[root],scanned=0
    for(const step of steps){
      const selector=css(step),matches:Element[]=[]
      for(const parent of parents){
        const found=Array.from(parent.querySelectorAll(selector))
        scanned+=found.length
        if(scanned>MAX_NODES||matches.length+found.length>MAX_ITEMS)return ''
        matches.push(...found)
      }
      parents=Array.from(new Set(matches))
      if(!parents.length)return ''
    }
    return renderTextLayout(parents)
  }catch{return ''}
}

/** Bounded local text subContent, separate from any executable source rule. */
export function textSupplement(rule:unknown,input:string):string {
  const LIMIT=16*1024,MAX_LINES=64
  if(typeof rule!=='string'||typeof input!=='string'||rule.length>512||input.length>MAX_INPUT)return ''
  const raw=rule.trim(),data=input.trim()
  if(!isRuleSafe(raw)||combine(raw,true)||raw.includes('%%')||isXPathRule(raw)||!data||new TextEncoder().encode(input).length>MAX_INPUT)return ''
  try{
    const clean=raw.replace(/^@(?:css|json):\s*/i,'')
    let values:unknown[]
    const jsonRule=clean==='$'||clean.startsWith('$.')||clean.startsWith('$[')
    if(data.startsWith('{')||data.startsWith('[')){
      if(!jsonRule||/^@css:/i.test(raw))return ''
      const json=JSON.parse(data),result=clean==='$'?json:jsonPath(json,clean,{strict:true})
      values=Array.isArray(result)?result:[result]
    }else{
      if(jsonRule||/^@json:/i.test(raw)||!data.startsWith('<'))return ''
      const steps=attrSteps(clean),last=steps.at(-1)??''
      const textAttrs=['text','ownText','textNodes']
      const attr=textAttrs.includes(last)?steps.pop()!:'text'
      // Chained selectors must end in an explicit text extraction; never
      // interpret resource attributes, HTML output or actions as selectors.
      if(!steps.length||steps.length>8||steps.some(step=>!step)||attr==='text'&&steps.length>1&&!textAttrs.includes(last))return ''
      const root=inertRoot(input)
      root.querySelectorAll('script,style,iframe,object,embed,link,meta,noscript,template,svg,math,img,picture,source,video,audio,[hidden]').forEach(el=>el.remove())
      let parents:(DocumentFragment|Element)[]=[root],scanned=0
      for(const step of steps){
        const selector=css(step),matches:Element[]=[]
        for(const parent of parents){
          const found=Array.from(parent.querySelectorAll(selector));scanned+=found.length
          if(scanned>MAX_NODES||matches.length+found.length>MAX_ITEMS)return ''
          matches.push(...found)
        }
        parents=matches;if(!parents.length)return ''
      }
      values=parents.map(el=>valueOf(el as Element,attr))
    }
    if(!values.length||values.length>MAX_LINES||values.some(v=>typeof v!=='string'))return ''
    const lines:string[]=[]
    let size=0
    for(const value of values as string[]){
      if(value.length>LIMIT||/[<>\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)||/(?:[a-z][a-z0-9+.-]*:\/\/|(?:^|\s)\/\/|(?:https?|data|javascript|file|blob|mailto):)/i.test(value)||/^\s*\//.test(value))return ''
      size+=new TextEncoder().encode(value).length+(size?1:0)
      if(size>LIMIT)return ''
      for(const line of value.split(/\r\n?|\n|\u2028|\u2029/)){
        if(line.trim())lines.push(line.trim())
        if(lines.length>MAX_LINES)return ''
      }
    }
    return lines.join('\n')
  }catch{return ''}
}

/** Narrow chapter-title :matches compatibility. Compile only literal prefix,
 * an ASCII digit run, and literal suffix. This is a deterministic text check,
 * not user-supplied regex execution, and never used by the JS selector bridge. */
export function chapterTitleText(rule:string,input:string):string {
  if(!/:matches\(/i.test(rule))return textSupplement(rule,input)
  if(rule.length>512||!isRuleSafe(rule)||input.length>MAX_INPUT||new TextEncoder().encode(input).length>MAX_INPUT||!input.trim().startsWith('<'))return ''
  const group=/^(.+):matches\(([^()]*)\)@text$/i.exec(rule.trim().replace(/^@css:\s*/i,''))
  if(!group||/[:@]matches|:regex\(|@|&&|\|\||%%/i.test(group[1]))return ''
  const pattern=/^([\p{L}\p{N} _-]{1,32})(?:\[0-9\]|\\d)\+([\p{L} _-]{1,32})$/u.exec(group[2])
  if(!pattern)return ''
  const [,prefix,suffix]=pattern
  const matches=(value:string)=>{
    for(let i=value.indexOf(prefix);i>=0;i=value.indexOf(prefix,i+1)){
      const start=i+prefix.length
      let end=start
      while(end<value.length&&value.charCodeAt(end)>=48&&value.charCodeAt(end)<=57)end++
      if(end>start&&value.startsWith(suffix,end))return true
    }
    return false
  }
  try{
    const root=inertRoot(input)
    root.querySelectorAll(TEXT_LAYOUT_DROP).forEach(el=>el.remove())
    const nodes=Array.from(root.querySelectorAll(css(group[1])))
    if(nodes.length>MAX_ITEMS)return ''
    let found=''
    for(const node of nodes){
      const value=(node.textContent??'').replace(/\s+/g,' ').trim()
      if(!value||value.length>256||!matches(value))continue
      if(found)return '' // Ambiguous titles must not override the directory name.
      if(/[<>\x00-\x1f\x7f]/.test(value)||/(?:[a-z][a-z0-9+.-]*:\/\/|(?:https?|data|javascript|file|blob|mailto):)/i.test(value))return ''
      found=value
    }
    return found
  }catch{return ''}
}
