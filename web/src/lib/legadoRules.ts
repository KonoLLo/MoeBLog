/** JSONPath 常用子集。过滤表达式只解析字面量比较，绝不作为页面脚本运行。 */
export function jsonPath(root: any, path: string): any {
  let nodes = [root],
    rest = path.trim().replace(/^\$/, ''),
    many = false
  let budget = 50000
  const children = (x: any) => (x && typeof x === 'object' ? Object.values(x) : [])
  const field = (x: any, k: string) => (x != null && Object.hasOwn(x, k) ? [x[k]] : [])
  while (rest) {
    const m = rest.match(/^(\.\.?)([^.[\]]+)|^\[([^\]]+)\]/)
    if (!m || (budget -= nodes.length + 1) < 0) return ''
    rest = rest.slice(m[0].length)
    const k = (m[2] ?? m[3]).trim().replace(/^(['"])(.*)\1$/, '$2')
    if (m[1] === '..') {
      const out: any[] = [],
        stack = [...nodes].reverse()
      while (stack.length && --budget > 0) {
        const node = stack.pop()
        if (!node || typeof node !== 'object') continue
        const values = children(node)
        if (values.length > budget) return ''
        for (const v of k === '*' ? values : field(node, k)) out.push(v)
        for (let i = values.length - 1; i >= 0; i--) stack.push(values[i])
      }
      nodes = out
      many = true
    } else if (k === '*') {
      many = true
      nodes = nodes.flatMap(children)
    } else if (m[3] && /^\s*-?\d+(?:\s*,\s*-?\d+)+\s*$/.test(m[3])) {
      const indices = k.split(',').map(Number)
      if ((budget -= nodes.length * indices.length) < 0) return ''
      many = true
      nodes = nodes.flatMap(n => Array.isArray(n)
        ? indices.flatMap(i => field(n, String(i < 0 ? n.length + i : i)))
        : [])
    } else if (m[3] && /^-?\d*:-?\d*$/.test(k)) {
      const [a, b] = k.split(':')
      many = true
      nodes = nodes.flatMap((n) => (Array.isArray(n) ? n.slice(Number(a), b ? Number(b) : undefined) : []))
    } else if (k.startsWith('?(')) {
      const f = k.match(
        /^\?\(\s*@\.([\w.]+)\s*(==|!=|>=|<=|>|<)\s*("[^"]*"|'[^']*'|-?\d+(?:\.\d+)?|true|false|null)\s*\)$/,
      )
      if (!f) return ''
      const value = /^['"]/.test(f[3]) ? f[3].slice(1, -1) : JSON.parse(f[3])
      many = true
      nodes = nodes.flatMap(children).filter((n) => {
        const val = f[1].split('.').reduce((v: any, p) => field(v, p)[0], n)
        if (val === undefined) return false
        switch (f[2]) {
          case '==':
            return val === value
          case '!=':
            return val !== value
          case '>':
            return val > value
          case '<':
            return val < value
          case '>=':
            return val >= value
          case '<=':
            return val <= value
        }
      })
    } else
      nodes = nodes.flatMap((n) =>
        Array.isArray(n) && /^-\d+$/.test(k) ? field(n, String(n.length + Number(k))) : field(n, k),
      )
  }
  return many ? nodes : (nodes[0] ?? '')
}

export function xpath(root: Node, rule: string) {
  const doc = root.ownerDocument ?? (root as Document)
  const expr = rule.replace(/^@xpath:\s*/i, '')
  const result = doc.evaluate(expr, root, null, XPathResult.ANY_TYPE, null)
  if (result.resultType === XPathResult.STRING_TYPE) return [result.stringValue]
  if (result.resultType === XPathResult.NUMBER_TYPE) return [String(result.numberValue)]
  if (result.resultType === XPathResult.BOOLEAN_TYPE) return [String(result.booleanValue)]
  const list: Node[] = []
  for (let el = result.iterateNext(); el && list.length < 5000; el = result.iterateNext()) list.push(el)
  return list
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
