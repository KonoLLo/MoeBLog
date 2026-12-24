/** Jsoup :contains(text) is not native browser CSS.
 * Translate only this literal text predicate in an inert parsed document.
 * The substituted attributes are temporary, unpredictable, and removed
 * synchronously. No source expressions, URLs or JavaScript are evaluated.
 */
type TextPredicate={attribute:string;term:string}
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

function translate(selector:string) {
  let quote='',brackets=0,output=''
  const predicates:TextPredicate[]=[]
  for(let i=0;i<selector.length;i++){
    const c=selector[i]
    if(c==='\\'){output+=c+(selector[++i]??'');continue}
    if(quote){output+=c;if(c===quote)quote='';continue}
    if(c==='"'||c==="'"){quote=c;output+=c;continue}
    if(c==='[')brackets++
    else if(c===']')brackets--
    if(!brackets&&selector.slice(i,i+10).toLowerCase()===':contains('){
      const start=i+10,end=closingParen(selector,start)
      if(end<0||predicates.length>=16)throw Error('不支持的文本选择器')
      let term=selector.slice(start,end).trim()
      if((term.startsWith('"')&&term.endsWith('"'))||(term.startsWith("'")&&term.endsWith("'")))term=term.slice(1,-1)
      term=normalize(term.replace(/\\(.)/gs,'$1'))
      if(!term||term.length>512)throw Error('不支持的文本选择器')
      const attribute='data-moe-ct-'+(++serial)+'-'+crypto.randomUUID().replace(/-/g,'')
      predicates.push({attribute,term})
      output+='['+attribute+']'
      i=end
    }else output+=c
  }
  return {selector:output,predicates}
}

/** For elements supplied by DOMParser only. The standard selector engine
 * still decides combinators, :not, and selector groups. */
export function bookQueryAll(root:ParentNode,selector:string):Element[]{
  if(!/:contains\(/i.test(selector))return Array.from(root.querySelectorAll(selector))
  if(selector.length>8192)throw Error('文本选择器过长')
  const compiled=translate(selector)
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
    for(const node of nodes){
      const text=normalize(literalText(node))
      for(const {attribute,term} of compiled.predicates){
        if(!text.includes(term))continue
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
