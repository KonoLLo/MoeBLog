/** JSONPath 常用子集。过滤器严格解析字面量，不运行脚本。 */
type JsonSelector =
  | { kind:'field'; key:string; index?:number }
  | { kind:'wildcard' }
  | { kind:'union'; fields:Array<Extract<JsonSelector,{kind:'field'}>> }
  | { kind:'slice'; start?:number; end?:number; step:number }
  | { kind:'filter'; fields:Array<Extract<JsonSelector,{kind:'field'}>>; op:string; value:unknown }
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

function filterSelector(raw:string):JsonSelector|undefined {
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

function bracketSelector(raw:string,filters:boolean):JsonSelector|undefined {
  const text=raw.trim()
  if(text==='*')return {kind:'wildcard'}
  if(text.startsWith('?('))return filters?filterSelector(text):undefined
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

function tokenize(path:string,filters=true):JsonToken[]|undefined {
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
      selector=bracketSelector(text.slice(i+1,end),filters)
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
export function jsonPath(root:any,path:string,options?:{strict?:boolean;budget?:{remaining:number}}):any {
  const tokens=tokenize(path)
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
    return node!=null&&Object.hasOwn(node,key)?[node[key]]:[]
  }
  function apply(node:any,selector:JsonSelector):any[]{
    spend()
    switch(selector.kind){
      case 'field':return field(node,selector)
      case 'wildcard':return children(node)
      case 'union':spend(selector.fields.length);return selector.fields.flatMap(f=>field(node,f))
      case 'slice':{
        if(!Array.isArray(node))return []
        const {step}=selector,len=node.length
        const normalize=(n:number|undefined,def:number,low:number,high:number)=>
          n===undefined?def:Math.max(low,Math.min(high,n<0?len+n:n))
        const start=step>0?normalize(selector.start,0,0,len):normalize(selector.start,len-1,-1,len-1)
        const end=step>0?normalize(selector.end,len,0,len):normalize(selector.end,-1,-1,len-1)
        const out:any[]=[]
        for(let j=start;step>0?j<end:j>end;j+=step){spend();if(Object.hasOwn(node,j))out.push(node[j])}
        return out
      }
      case 'filter':return children(node).filter(child=>{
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
      })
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

/** Explicit XPath, absolute paths, relative paths and XPath axes; do not
 * confuse CSS pseudo-elements such as div::before with an XPath axis. */
export function isXPathRule(rule:string):boolean{
  return /^(?:@xpath:|\/|\.{1,2}\/|(?:ancestor(?:-or-self)?|descendant(?:-or-self)?|child|self|parent|attribute|following(?:-sibling)?|preceding(?:-sibling)?|namespace)::)/i.test(rule.trim())
}

export function xpath(root: Node, rule: string) {
  const expr=rule.trim().replace(/^@xpath:\s*/i,'').trim()
  if(!expr||expr.length>4096||!root)return []
  const doc=root.ownerDocument??(root as Document)
  if(typeof doc.evaluate!=='function')return []
  // Native browser XPath handles nested predicates, axes, arithmetic, union
  // and scalar functions. Bad expressions return no match so || can fall back.
  try{
    const result=doc.evaluate(expr,root,null,0,null)
    switch(result.resultType){
      case 1:return [String(result.numberValue)]
      case 2:return [result.stringValue]
      case 3:return [String(result.booleanValue)]
    }
    const list:Node[]=[]
    for(let el=result.iterateNext();el;el=result.iterateNext()){
      if(list.length>=10000)throw Error('XPath 结果超过 10000 项，无法完整解析')
      list.push(el)
    }
    return list
  }catch(e){if(e instanceof Error&&e.message==='XPath 结果超过 10000 项，无法完整解析')throw e;return []}
}

// 只切分顶层组合符，保留 XPath、JSON 过滤器和属性值里的符号。
export function combine(rule: string, list = false) {
  let quote = '',
    depth = 0
  for (let i = 0; i < rule.length; i++) {
    const ch = rule[i]
    if (ch === '\\') {
      i++
      continue
    }
    if (quote) {
      if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if ('([{'.includes(ch)) depth++
    if (')]}'.includes(ch)) depth--
    const op = rule.slice(i, i + 2)
    if (!depth && (op === '||' || op === '&&' || (list && op === '%%')) && i > 0 && i + 2 < rule.length)
      return { left: rule.slice(0, i), right: rule.slice(i + 2), op }
  }
}

// 阅读的 .0:2 指两个位置，[0:2] 则包含中间项和终点。
export function readIndexes<T>(list: T[], spec: string, exclude: boolean) {
  const n = list.length
  if (!n) return []
  const positions = new Set<number>()
  const offset = (s: string) => Number(s) < 0 ? n + Number(s) : Number(s)
  const clamp = (i: number) => Math.max(0, Math.min(i, n - 1))
  for (const part of spec.split(',')) {
    const fields = part.split(':').map(s => s.trim())
    if (fields.length > 3 || fields.some(s => s && !/^-?\d+$/.test(s))) return []
    const [a, b, stride] = fields
    if (fields.length === 1) {
      const i = offset(a)
      if (a && i >= 0 && i < n) positions.add(i)
      continue
    }
    const start = a ? offset(a) : 0
    const end = b ? offset(b) : n - 1
    if ((start < 0 && end < 0) || (start >= n && end >= n)) continue
    const step = Number(stride || 1)
    const distance = step > 0 ? step : Math.max(1, n + step)
    const first = clamp(start), last = clamp(end)
    const direction = first <= last ? 1 : -1
    for (let i = first; direction * (last - i) >= 0; i += direction * distance) positions.add(i)
    if (positions.size === n) break
  }
  return exclude ? list.filter((_, i) => !positions.has(i)) : Array.from(positions, i => list[i])
}
