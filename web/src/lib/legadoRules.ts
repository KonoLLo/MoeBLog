export { jsonPath } from '../../../src/lib/legadoJsonPath.ts'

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
