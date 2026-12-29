/** JSONPath 常用子集。过滤器严格解析字面量，不运行脚本。 */
type FilterComparison={kind:'filter';fields:Array<{kind:'field';key:string;index?:number}>;op:string;value:unknown}
type LiteralPredicate=FilterComparison|{kind:'and'|'or';children:LiteralPredicate[]}
type JsonSelector =
  | { kind:'field'; key:string; index?:number }
  | { kind:'wildcard' }
  | { kind:'union'; fields:Array<Extract<JsonSelector,{kind:'field'}>> }
  | { kind:'slice'; start?:number; end?:number; step:number }
  | FilterComparison
  | {kind:'logicalFilter';predicate:LiteralPredicate}
type JsonToken = { selector:JsonSelector; recursive:boolean }

function quoted(raw:string):string|undefined {
  const quote=raw[0]
  if((quote!=="'"&&quote!=='"')||raw.at(-1)!==quote)return
  if(quote==='"'){
    try{const v=JSON.parse(raw);return typeof v==='string'?v:undefined}catch{return}
  }
  let out=''
  for(let i=1;i<raw.length-1;i++){
    const c=raw[i]
    if(c===quote)return
    if(c!=='\\'){out+=c;continue}
    const x=raw[++i]
    if(i>=raw.length-1)return
    if(x==="'"||x==='"'||x==='\\'||x==='/')out+=x
    else if(x==='u'){
      const h=raw.slice(i+1,i+5)
      if(!/^[\da-f]{4}$/i.test(h))return
      out+=String.fromCharCode(parseInt(h,16));i+=4
    }else {
      const esc:Record<string,string>={n:'\n',r:'\r',t:'\t',b:'\b',f:'\f'}
      if(!Object.hasOwn(esc,x))return
      out+=esc[x]
    }
  }
  return out
}

function fieldSelector(raw:string,allowLegacyDotKey=false):Extract<JsonSelector,{kind:'field'}>|undefined {
  const text=raw.trim()
  if(!text)return
  if(text[0]==="'"||text[0]==='"'){
    const key=quoted(text)
    return key===undefined?undefined:{kind:'field',key}
  }
  if(/^-?\d+$/.test(text)){
    const index=Number(text)
    return Number.isSafeInteger(index)?{kind:'field',key:text,index}:undefined
  }
  if(!allowLegacyDotKey&&/[\s'"\[\],:*?()]/.test(text))return
  return {kind:'field',key:text}
}

/** Locate the matching closing bracket without treating quoted ] or
 * the nested brackets in a filter path as the end of the selector. */
function endBracket(path:string,start:number):number {
  let depth=0,quote=''
  for(let i=start;i<path.length;i++){
    const c=path[i]
    if(quote){
      if(c==='\\')i++
      else if(c===quote)quote=''
      continue
    }
    if(c==='"'||c==="'"){quote=c;continue}
    if(c==='[')depth++
    else if(c===']'&&--depth===0)return i
  }
  return -1
}

function commaParts(raw:string):string[] {
  const parts:string[]=[]
  let quote='',start=0
  for(let i=0;i<raw.length;i++){
    const c=raw[i]
    if(quote){
      if(c==='\\')i++
      else if(c===quote)quote=''
    }else if(c==="'"||c==='"')quote=c
    else if(c===','){parts.push(raw.slice(start,i));start=i+1}
  }
  parts.push(raw.slice(start))
  return parts
}

function filterSelector(raw:string):FilterComparison|undefined {
  if(!raw.startsWith('?(')||!raw.endsWith(')'))return
  const text=raw.slice(2,-1).trim()
  let quote='',depth=0,at=-1,op=''
  for(let i=0;i<text.length;i++){
    const c=text[i]
    if(quote){
      if(c==='\\')i++
      else if(c===quote)quote=''
      continue
    }
    if(c==="'"||c==='"'){quote=c;continue}
    if(c==='[')depth++
    if(c===']')depth--
    if(!depth){
      const m=text.slice(i).match(/^(==|!=|>=|<=|>|<)/)
      if(m){at=i;op=m[0];break}
    }
  }
  if(at<1)return
  const lhs=text.slice(0,at).trim(),rhs=text.slice(at+op.length).trim()
  if(!lhs.startsWith('@'))return
  const tokens=tokenize('$'+lhs.slice(1),false)
  if(!tokens||tokens.some(t=>t.recursive||t.selector.kind!=='field'))return
  let value:unknown
  if(rhs.startsWith('"')||rhs.startsWith("'")){
    value=quoted(rhs)
    if(value===undefined)return
  }else if(/^(?:true|false|null|-?\d+(?:\.\d+)?)$/.test(rhs)){
    try{value=JSON.parse(rhs)}catch{return}
  }else return
  return {kind:'filter',fields:tokens.map(t=>t.selector as Extract<JsonSelector,{kind:'field'}>),op,value}
}

/** Understand only literal data predicates. No script, regex, helper
 * invocation or dynamic path evaluation. Enabled explicitly by the ordinary
 * static text resolver, not the existing sandbox/required-field caller. */
function literalLogicalFilter(raw:string):JsonSelector|undefined {
  if(!raw.startsWith('?(')||!raw.endsWith(')')||raw.length>2048)return
  let nodes=0
  function parse(input:string,depth:number):LiteralPredicate|undefined {
    if(depth>8||++nodes>64)return
    const text=input.trim()
    if(!text)return
    let quote='',invalid=false
    const stack:string[]=[],ors:number[]=[],ands:number[]=[]
    let outerEnd=-1
    for(let i=0;i<text.length;i++){
      const c=text[i]
      if(quote){
        if(c==='\\')i++
        else if(c===quote)quote=''
        continue
      }
      if(c==='"'||c==="'"){quote=c;continue}
      if(c==='('||c==='['){stack.push(c=== '('?')':']');continue}
      if(c===')'||c===']'){
        if(stack.pop()!==c)invalid=true
        if(!stack.length&&text[0]==='('&&outerEnd<0)outerEnd=i
        continue
      }
      if(stack.length)continue
      const op=text.slice(i,i+2)
      if(op==='||'||op==='&&'){(op==='||'?ors:ands).push(i);i++}
    }
    if(invalid||quote||stack.length)return
    if(outerEnd===text.length-1)return parse(text.slice(1,-1),depth+1)
    const separators=ors.length?ors:ands
    if(!separators.length)return filterSelector('?('+text+')')
    const children:LiteralPredicate[]=[]
    let start=0
    for(const end of [...separators,text.length]){
      const child=parse(text.slice(start,end),depth+1)
      if(!child)return
      children.push(child);start=end+2
    }
    return {kind:ors.length?'or':'and',children}
  }
  const predicate=parse(raw.slice(2,-1),0)
  return predicate?{kind:'logicalFilter',predicate}:undefined
}

function bracketSelector(raw:string,filters:boolean,logical=false):JsonSelector|undefined {
  const text=raw.trim()
  if(text==='*')return {kind:'wildcard'}
  if(text.startsWith('?('))return filters?(filterSelector(text)??(logical?literalLogicalFilter(text):undefined)):undefined
  const slice=text.match(/^(-?\d+)?\s*:\s*(-?\d+)?\s*(?::\s*(-?\d+)?\s*)?$/)
  if(slice){
    const nums=slice.slice(1).map(n=>n===undefined?undefined:Number(n))
    if(nums.some(n=>n!==undefined&&!Number.isSafeInteger(n))||nums[2]===0)return
    return {kind:'slice',start:nums[0],end:nums[1],step:nums[2]??1}
  }
  const parts=commaParts(text)
  if(parts.length>1){
    const fields=parts.map(part=>fieldSelector(part))
    if(fields.length>64||fields.some(f=>!f))return
    return {kind:'union',fields:fields as Array<Extract<JsonSelector,{kind:'field'}>>}
  }
  return fieldSelector(text)
}

function tokenize(path:string,filters=true,logical=false):JsonToken[]|undefined {
  const text=path.trim()
  if(text.length>8192)return
  let i=text.startsWith('$')?1:0
  const tokens:JsonToken[]=[]
  while(i<text.length){
    if(tokens.length>=128)return
    const recursive=text.startsWith('..',i)
    if(recursive)i+=2
    else if(text[i]==='.')i++
    else if(text[i]!=='[')return
    let selector:JsonSelector|undefined
    if(text[i]==='['){
      const end=endBracket(text,i)
      if(end<0)return
      selector=bracketSelector(text.slice(i+1,end),filters,logical)
      i=end+1
    }else{
      const start=i
      while(i<text.length&&text[i]!=='.'&&text[i]!=='[')i++
      const key=text.slice(start,i).trim()
      selector=key==='*'?{kind:'wildcard'}:fieldSelector(key,true)
    }
    if(!selector)return
    tokens.push({selector,recursive})
  }
  return tokens
}

// Strict mode is used only by the bounded local interleave bridge: malformed
// or over-budget operand must not silently turn into an empty column. A shared
// budget keeps all columns within the existing single-evaluation JSONPath cap.
export function jsonPath(root:any,path:string,options?:{strict?:boolean;budget?:{remaining:number};requirePath?:boolean;logicalFilters?:boolean}):any {
  const tokens=tokenize(path,true,options?.logicalFilters===true&&!options?.requirePath)
  if(!tokens){if(options?.strict)throw Error('JSONPath rule invalid');return ''}
  let nodes=[root],many=false
  const budget=options?.budget??{remaining:50000}
  const spend=(count=1)=>{budget.remaining-=count;if(budget.remaining<0)throw Error('JSONPath budget')}
  const children=(node:any):any[]=>{
    if(!node||typeof node!=='object')return []
    const keys=Object.keys(node)
    spend(keys.length)
    return keys.map(k=>node[k])
  }
  const field=(node:any,sel:Extract<JsonSelector,{kind:'field'}>):any[]=>{
    const key=Array.isArray(node)&&sel.index!==undefined?String(sel.index<0?node.length+sel.index:sel.index):sel.key
    if(options?.requirePath&&(!node||typeof node!=='object'||Array.isArray(node)!==(sel.index!==undefined)||!Object.hasOwn(node,key)))throw Error('JSONPath required field missing')
    return node!=null&&Object.hasOwn(node,key)?[node[key]]:[]
  }
  function matches(child:any,selector:LiteralPredicate):boolean {
    if(selector.kind!=='filter'){
      spend()
      return selector.kind==='and'?selector.children.every(part=>matches(child,part)):selector.children.some(part=>matches(child,part))
    }
    spend(selector.fields.length+1)
    let val:any=child
    for(const f of selector.fields){const next=field(val,f);if(!next.length)return false;val=next[0]}
    const value=selector.value
    if(selector.op==='==')return val===value
    if(selector.op==='!=')return val!==value
    if((typeof val==='object'&&val!==null)||typeof val==='function'||typeof val==='symbol')return false
    // Retain legacy primitive relational coercion without invoking object methods.
    if(selector.op==='>')return val>(value as any)
    if(selector.op==='<')return val<(value as any)
    if(selector.op==='>=')return val>=(value as any)
    return val<=(value as any)
  }
  function apply(node:any,selector:JsonSelector):any[]{
    spend()
    switch(selector.kind){
      case 'field':return field(node,selector)
      case 'wildcard':if(options?.requirePath&&!Array.isArray(node))throw Error('JSONPath expected array');return children(node)
      case 'union':spend(selector.fields.length);return selector.fields.flatMap(f=>field(node,f))
      case 'slice':{
        if(!Array.isArray(node)){if(options?.requirePath)throw Error('JSONPath expected array');return []}
        const {step}=selector,len=node.length
        const normalize=(n:number|undefined,def:number,low:number,high:number)=>
          n===undefined?def:Math.max(low,Math.min(high,n<0?len+n:n))
        const start=step>0?normalize(selector.start,0,0,len):normalize(selector.start,len-1,-1,len-1)
        const end=step>0?normalize(selector.end,len,0,len):normalize(selector.end,-1,-1,len-1)
        const out:any[]=[]
        for(let j=start;step>0?j<end:j>end;j+=step){spend();if(Object.hasOwn(node,j))out.push(node[j])}
        return out
      }
      case 'filter':return children(node).filter(child=>matches(child,selector))
      case 'logicalFilter':return children(node).filter(child=>matches(child,selector.predicate))
    }
  }
  try{
    for(const token of tokens){
      const result:any[]=[]
      if(token.recursive){
        many=true
        const stack=[...nodes].reverse()
        while(stack.length){
          spend()
          const node=stack.pop()
          if(!node||typeof node!=='object')continue
          for(const item of apply(node,token.selector)){spend();result.push(item)}
          const list=children(node)
          for(let i=list.length-1;i>=0;i--)stack.push(list[i])
        }
      }else{
        if(token.selector.kind!=='field')many=true
        for(const node of nodes)for(const item of apply(node,token.selector)){spend();result.push(item)}
      }
      nodes=result
    }
  }catch(e){if(options?.strict)throw e;return ''}
  return many?nodes:(nodes[0]??'')
}


/** Narrow private response-only projection policy, using the same public
 * parser/evaluator rather than adding a new rule engine. No recursive
 * traversal, filter expression, script, URL or sensitive object property. */
const privateKey=(key:string)=>/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(key)&&!['__proto__','prototype','constructor'].includes(key.toLowerCase())&&!/token|cookie|authorization|password|device|secret|credential|session|header/i.test(key)
const privateIndex=(i:number|undefined)=>i===undefined||Number.isSafeInteger(i)&&i>=-100&&i<=100
function privateField(field:Extract<JsonSelector,{kind:'field'}>){
 return field.index!==undefined?privateIndex(field.index):privateKey(field.key)
}
export function normalizePrivateJsonPath(raw:unknown):string|null{
 if(typeof raw!=='string'||raw.length>256)return null
 const text=raw.trim().replace(/^@json:\s*/i,'')
 if(!/^\$(?:\.|\[)/.test(text))return null
 const tokens=tokenize(text,false)
 if(!tokens||tokens.length<1||tokens.length>12)return null
 for(const {recursive,selector:s} of tokens){
  if(recursive||s.kind==='filter'||s.kind==='logicalFilter')return null
  if(s.kind==='field'&&!privateField(s)||s.kind==='union'&&(s.fields.length>16||!s.fields.every(privateField)))return null
  if(s.kind==='slice'&&(!privateIndex(s.start)||!privateIndex(s.end)||!privateIndex(s.step)))return null
 }
 return text
}
export function privateJsonPath(root:unknown,raw:unknown,budget:{remaining:number}):unknown{
 const normalized=normalizePrivateJsonPath(raw)
 if(!normalized)throw Error('private JSONPath rejected')
 return jsonPath(root,normalized,{strict:true,requirePath:true,budget})
}
