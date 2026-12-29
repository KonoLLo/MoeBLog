/** Translate Jsoup's literal text predicates in an inert parsed document.
 * The substituted attributes are temporary, unpredictable, and removed
 * synchronously. No source expressions, URLs or JavaScript are evaluated.
 */
type TextPredicate={attribute:string;term:string;own:boolean}
let serial=0
const normalize=(s:string)=>s.replace(/\s+/gu,' ').trim().toLowerCase()
const blockTag=/^(?:address|article|aside|blockquote|br|caption|dd|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|tbody|td|th|thead|tr|ul)$/i

function closingParen(selector:string,start:number){
  let depth=1,quote=''
  for(let i=start;i<selector.length;i++){
    const c=selector[i]
    if(c==='\\'){i++;continue}
    if(quote){if(c===quote)quote='';continue}
    if(c==='"'||c==="'"){quote=c;continue}
    if(c==='(')depth++
    else if(c===')'&&--depth===0)return i
  }
  return -1
}

/** Direct text separated by line breaks uses the same boundaries as Jsoup ownText. */
export function bookOwnText(node:Node):string {
  if(node.childNodes.length>20000)throw Error('静态文字超出上限')
  let text=''
  for(const child of node.childNodes){
    if(child.nodeType===3)text+=child.nodeValue??''
    else if(child.nodeType===1&&(child as Element).localName==='br')text+=' '
    if(text.length>128*1024)throw Error('静态文字超出上限')
  }
  return text.replace(/\s+/gu,' ').trim()
}

function translate(selector:string,allowOwn:boolean) {
  let quote='',brackets=0,output=''
  const predicates:TextPredicate[]=[]
  for(let i=0;i<selector.length;i++){
    const c=selector[i]
    if(c==='\\'){output+=c+(selector[++i]??'');continue}
    if(quote){output+=c;if(c===quote)quote='';continue}
    if(c==='"'||c==="'"){quote=c;output+=c;continue}
    if(c==='[')brackets++
    else if(c===']')brackets--
    const predicate=!brackets&&c===':'?selector.slice(i,i+13).match(/^:contains(Own)?\(/i):null
    if(predicate&&(!predicate[1]||allowOwn)){
      const start=i+predicate[0].length,end=closingParen(selector,start)
      if(end<0||predicates.length>=16)throw Error('不支持的文本选择器')
      let term=selector.slice(start,end).trim()
      if((term.startsWith('"')&&term.endsWith('"'))||(term.startsWith("'")&&term.endsWith("'")))term=term.slice(1,-1)
      term=normalize(term.replace(/\\(.)/gs,'$1'))
      if(!term||term.length>512)throw Error('不支持的文本选择器')
      const attribute='data-moe-ct-'+(++serial)+'-'+crypto.randomUUID().replace(/-/g,'')
      predicates.push({attribute,term,own:!!predicate[1]})
      output+='['+attribute+']'
      i=end
    }else output+=c
  }
  return {selector:output,predicates}
}

/** For elements supplied by DOMParser only. The standard selector engine
 * still decides combinators, :not, and selector groups. */
export function bookQueryAll(root:ParentNode,selector:string,allowOwn=false):Element[]{
  if(!(allowOwn?/:contains(?:own)?\(/i:/:contains\(/i).test(selector))return Array.from(root.querySelectorAll(selector))
  if(selector.length>8192)throw Error('文本选择器过长')
  const compiled=translate(selector,allowOwn)
  if(!compiled.predicates.length)return Array.from(root.querySelectorAll(compiled.selector))
  const nodes=Array.from(root.querySelectorAll('*'))
  if((root as Node).nodeType===1)nodes.unshift(root as Element)
  // Fail rather than returning a partial match for abnormally large documents.
  if(nodes.length>20000)throw Error('文本选择器文档过大')
  const marks:Array<[Element,string]>=[]
  const texts=new WeakMap<Node,string>()
  let textBudget=0
  function literalText(node:Node):string{
    const hit=texts.get(node)
    if(hit!==undefined)return hit
    let value=''
    if(node.nodeType===3)value=node.nodeValue||''
    else if(node.nodeType===1&&!/^(script|style|template|noscript)$/i.test((node as Element).tagName)){
      value=Array.from(node.childNodes).map(literalText).join('')
      if(blockTag.test((node as Element).tagName))value=' '+value+' '
    }
    textBudget+=value.length
    if(textBudget>8_000_000)throw Error('文本选择器文档过大')
    texts.set(node,value)
    return value
  }
  try{
    const hasOwn=compiled.predicates.some(predicate=>predicate.own)
    const hasFull=compiled.predicates.some(predicate=>!predicate.own)
    for(const node of nodes){
      const text=hasFull?normalize(literalText(node)):''
      const own=hasOwn&&!/^(script|style|template|noscript)$/.test(node.localName)?bookOwnText(node).toLowerCase():''
      textBudget+=own.length
      if(textBudget>8_000_000)throw Error('文本选择器文档过大')
      for(const {attribute,term,own:direct} of compiled.predicates){
        if(!(direct?own:text).includes(term))continue
        if(node.hasAttribute(attribute))throw Error('文本选择器标记冲突')
        node.setAttribute(attribute,'')
        marks.push([node,attribute])
      }
    }
    return Array.from(root.querySelectorAll(compiled.selector))
  }finally{
    for(const [node,attribute] of marks)node.removeAttribute(attribute)
  }
}
