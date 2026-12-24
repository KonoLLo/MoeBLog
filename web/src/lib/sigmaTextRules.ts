/** Pure local text replacement. No selector execution, URL fetching or source runtime. */
export function applyRegex(text: string, re: string, rep: string): string {
  if (!text || !re) return text
  try {
    return text.replace(new RegExp(re, 'g'), rep)
  } catch {
    return text
  }
}


/** 按顶层的 ## 拆正则净化，{{}} 占位符里的 ## 属于内部规则 */
export function splitRuleRegex(rule: string): string[] {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < rule.length; i++) {
    const c = rule[i]
    if (c === '{' && rule[i + 1] === '{') { depth++; i++; continue }
    if (c === '}' && rule[i + 1] === '}' && depth > 0) { depth--; i++; continue }
    if (!depth && c === '#' && rule[i + 1] === '#') {
      parts.push(rule.slice(start, i))
      start = i + 2
      i++
    }
  }
  parts.push(rule.slice(start))
  return parts
}

/** Only translate the common leading Java flags used by ordinary Sigma text
 * replacement. This is not an expression evaluator and does not alter the
 * existing regex path for addresses, rules or source scripts. */
function ordinaryTextRegex(pattern:string,global:boolean):RegExp {
  const flags=new Set<string>(global?['g']:[])
  let rest=pattern
  let m:RegExpMatchArray|null
  while((m=rest.match(/^\(\?([ims]+)\)/))){
    for(const flag of m[1])flags.add(flag)
    rest=rest.slice(m[0].length)
  }
  if(!rest)throw Error('空文本替换表达式')
  return new RegExp(rest,[...flags].join(''))
}
function replaceOrdinaryText(text:string,pattern:string,replacement:string){
  if(!pattern)return text
  try{return text.replace(ordinaryTextRegex(pattern,true),replacement)}catch{return text}
}

/** ##正则##替换 形式的净化规则 */
export function purify(text: string, rule: string | undefined): string {
  if (!rule || !text) return text
  if (!rule.startsWith('##')) return text
  const parts=splitRuleRegex(rule)
  if (parts.length===2 || parts.length===3) return replaceOrdinaryText(text,parts[1],parts[2]??'')
  // Documented Sigma first-match suffix: select a single local match,
  // then replace within that fragment. Invalid regex remains unchanged.
  if(parts.length===4&&parts[3]==='#'&&parts[1]){
    try {
      const re=ordinaryTextRegex(parts[1],false)
      const match=re.exec(text)
      return match?match[0].replace(re,parts[2]):''
    }catch{return text}
  }
  // Preserve prior behavior for ambiguous extended formats, rather than
  // treating them as newly supported executable rules.
  const m=String(rule).match(/^##(.+)##(.*)$/)
  return m?applyRegex(text,m[1],m[2]):text
}
