/** Ordinary static XPath text metadata only. No element/address list, HTML,
 * source runtime or network path is changed by these pure operations. */
import { isXPathRule, xpath } from './legadoRules'
import { compileSigmaTextTree, executeSigmaTextTree } from './sigmaRuleCore'

const textAttribute=/^(?:alt|title|id|class|value)$/i
const textResult=/(?:\/text\(\)|\/\s*@(?:alt|title|id|class|value)|\/\s*attribute::(?:alt|title|id|class|value))$/i

/** JsoupXpath unions concatenate text results in operand order, including
 * repeated nodes. Native XPath instead returns a deduplicated document order.
 * Split only top-level single pipes, never quoted/predicate contents. */
export function splitSigmaXPathTextUnion(rule:string):string[]|undefined {
  const raw=rule.trim().replace(/^@xpath:\s*/i,'')
  if(!raw||raw.length>4096||/@(?:js|webjs|put|get):|<\/?js>|\{\{|##/i.test(raw))return
  const stack:string[]=[],parts:string[]=[]
  let quote='',start=0
  for(let i=0;i<raw.length;i++){
    const c=raw[i]
    if(quote){if(c===quote)quote='';continue}
    if(c==='"'||c==="'"){quote=c;continue}
    if(c==='['||c==='('){stack.push(c==='['?']':')');continue}
    if(c===']'||c===')'){if(stack.pop()!==c)return;continue}
    if(!stack.length&&c==='|'){
      parts.push(raw.slice(start,i).trim());start=i+1
      if(parts.length>=16)return
    }
  }
  if(quote||stack.length)return
  parts.push(raw.slice(start).trim())
  if(parts.some(p=>!isXPathRule(p)||!textResult.test(p)))return
  return parts
}

export function evaluateSigmaXPathText(rule:string,evaluate:(part:string)=>readonly string[]|undefined):string|undefined {
  const parts=splitSigmaXPathTextUnion(rule)
  if(!parts)return
  const result:string[]=[]
  let length=0
  for(const part of parts){
    const values=evaluate(part)
    if(values===undefined||result.length+values.length>2048)return
    for(const value of values){
      length+=value.length+1
      if(length>128*1024)return
      result.push(value)
    }
  }
  return result.join('\n')
}

/** Only textual metadata on an already parsed ordinary document uses the
 * compatibility layer. The actual XPath evaluator is still the existing
 * native one; all other call sites remain untouched. */
export function resolveSigmaXPathMetadata(root:Node,rule:string):string|undefined {
  const doc=root.ownerDocument??(root as Document)
  if(typeof doc.evaluate!=='function')return
  const tree=compileSigmaTextTree(rule,part=>splitSigmaXPathTextUnion(part)!==undefined)
  const parts=tree?undefined:splitSigmaXPathTextUnion(rule)
  if(!tree&&(!parts||parts.length<2))return
  let evaluated=0,totalNodes=0
  function atom(part:string){
    return evaluateSigmaXPathText(part,p=>{
      if(++evaluated>32)return undefined
      const nodes=xpath(root,p)
      if(nodes.length+totalNodes>2048)return undefined
      totalNodes+=nodes.length
      const values:string[]=[]
      for(const node of nodes){
        if(typeof node==='string'||node.nodeType!==3&&node.nodeType!==4&&
          !(node.nodeType===2&&textAttribute.test(node.nodeName)))return undefined
        values.push(node.textContent?.trim()??'')
      }
      return values
    })
  }
  return tree?executeSigmaTextTree(tree,atom):atom(rule)
}

/** Element-shaped results in text chapters may preserve paragraph boundaries,
 * but must not reproduce active/resource-bearing HTML. The caller supplies the
 * existing inert text-layout formatter and retains its final layout boundary. */
export function resolveSigmaXPathElementLayout(root:Node,rule:string|undefined,format:(html:string)=>string):string|undefined {
  const raw=rule?.trim()??''
  if(!raw||raw.length>512||!isXPathRule(raw)||/@(?:js|webjs|put|get):|<\/?js>|\{\{|##|&&|\|\||%%|\|/.test(raw))return
  const expr=raw.replace(/^@xpath:\s*/i,'')
  // Do not reinterpret text or attribute results or scalar expressions.
  if(!/^\.?\/\//.test(expr)||/\/[@]|\/text\(\)/i.test(expr))return
  const doc=root.ownerDocument??(root as Document)
  if(typeof doc.evaluate!=='function')return
  const nodes=xpath(root,raw)
  if(!nodes.length||nodes.length>2048)return
  const fragments:string[]=[]
  let size=0
  for(const node of nodes){
    if(typeof node==='string'||node.nodeType!==1)return
    const fragment=(node as Element).outerHTML
    if(typeof fragment!=='string'||(size+=fragment.length)>128*1024)return
    fragments.push(fragment)
  }
  const output=format(fragments.join('\n'))
  return output||undefined
}
