/** Pure rule structure and list algebra; no DOM, host capabilities, network,
 * source execution or URL handling. A separate caller owns every limit and
 * the policy for whether a selector may be evaluated at all. */
export type SigmaOperator = '&&' | '||' | '%%'
export interface OperatorScan {
  parts:string[]
  operators:SigmaOperator[]
  balanced:boolean
}

/** Scan only top-level operators, respecting quotes, escape and nested
 * groups. Return malformed boundaries explicitly rather than guessing. */
export function scanSigmaOperators(rule:string):OperatorScan {
  const stack:string[]=[],parts:string[]=[],operators:SigmaOperator[]=[]
  const close:Record<string,string>={'(':')','[':']','{':'}'}
  let quote='',start=0,invalid=false
  for(let i=0;i<rule.length;i++){
    const c=rule[i]
    if(c==='\\'){i++;continue}
    if(quote){if(c===quote)quote='';continue}
    if(c==='"'||c==="'"){quote=c;continue}
    if(Object.hasOwn(close,c)){stack.push(close[c]);continue}
    if(')]}'.includes(c)){if(stack.pop()!==c)invalid=true;continue}
    if(stack.length)continue
    const op=rule.slice(i,i+2)
    if(op==='&&'||op==='||'||op==='%%'){
      parts.push(rule.slice(start,i).trim());operators.push(op)
      i++;start=i+1
    }
  }
  parts.push(rule.slice(start).trim())
  return {parts,operators,balanced:!invalid&&!quote&&!stack.length}
}

export type SigmaUniformChain={operator:SigmaOperator;parts:string[]}
/** Only the proven homogeneous, ordinary-data subset goes through the new
 * engine. Do not select or reinterpret executable or ambiguous rules. */
export function compileSigmaUniform(rule:string,allowed:readonly SigmaOperator[]):SigmaUniformChain|undefined{
  if(!rule||rule.length>8192||/@(?:js|webjs|put|get):|<\/?js>|\{\{|##/i.test(rule))return
  const scan=scanSigmaOperators(rule)
  const operator=scan.operators[0]
  if(!operator||!allowed.includes(operator)||!scan.balanced||scan.parts.length>32||
      scan.parts.some(p=>!p)||scan.operators.some(op=>op!==operator))return
  return {operator,parts:scan.parts}
}

/** Jsoup getElements retains empty columns. JSON/XPath list and scalar
 * string-list behavior can discard empty columns before choosing the anchor.
 * The caller supplies the already established policy; no row is discovered. */
export function zipSigmaColumns<T>(columns:readonly (readonly T[])[],empty:'preserve'|'skip'):T[]{
  const lists=empty==='skip'?columns.filter(c=>c.length):columns
  const output:T[]=[]
  for(let i=0;i<(lists[0]?.length??0);i++){
    for(const column of lists)if(i<column.length)output.push(column[i])
  }
  return output
}

/** Preserve ordering and OR short-circuit; an operation callback is supplied
 * only by the existing caller. Never evaluate later fallback branches. */
export async function executeSigmaUniform<T>(chain:SigmaUniformChain,
  evaluate:(rule:string)=>Promise<T[]>,empty:'preserve'|'skip'='preserve'):Promise<T[]>{
  const columns:T[][]=[]
  for(const part of chain.parts){
    const value=await evaluate(part)
    if(chain.operator==='||'&&value.length)return value
    columns.push(value)
  }
  if(chain.operator==='%%')return zipSigmaColumns(columns,empty)
  return chain.operator==='||'?[]:columns.flat()
}

export type SigmaTextTree = {rule:string}|{operator:'&&'|'||';children:SigmaTextTree[]}
/** JSONPath/XPath getString selects the first top-level operator and splits
 * all occurrences of that operator before recursively handling subgroups.
 * Limited to ordinary textual metadata; no list, address or runtime caller. */
export function compileSigmaTextTree(rule:string,acceptAtom:(rule:string)=>boolean):SigmaTextTree|undefined {
  if(!rule||rule.length>8192||/@(?:js|webjs|put|get):|<\/?js>|\{\{|##/i.test(rule))return
  const scan=scanSigmaOperators(rule)
  if(!scan.balanced||!scan.operators.length||scan.parts.length>32||scan.operators.includes('%%')||scan.parts.some(p=>!p||!acceptAtom(p)))return
  function build(start:number,end:number):SigmaTextTree {
    if(start===end)return {rule:scan.parts[start]}
    const operator=scan.operators[start] as '&&'|'||'
    const children:SigmaTextTree[]=[]
    let left=start
    for(let i=start;i<end;i++)if(scan.operators[i]===operator){children.push(build(left,i));left=i+1}
    children.push(build(left,end))
    return {operator,children}
  }
  return build(0,scan.parts.length-1)
}

/** A successful fallback short-circuits even when later branches are composite.
 * undefined means the text evaluator could not safely resolve an atom. */
export function executeSigmaTextTree(tree:SigmaTextTree,evaluate:(rule:string)=>string|undefined):string|undefined {
  if('rule'in tree)return evaluate(tree.rule)
  const values:string[]=[]
  let length=0
  for(const child of tree.children){
    const value=executeSigmaTextTree(child,evaluate)
    if(value===undefined)return undefined
    if(value){
      if(tree.operator==='||')return value
      length+=value.length+1
      if(length>128*1024)return undefined
      values.push(value)
    }
  }
  return values.join('\n')
}
