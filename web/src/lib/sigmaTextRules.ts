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
/** Java's replacement grammar differs from JS: $0 is the match, ${name}
 * is a named group and backslash quotes the next character. Keep this only
 * on body-text cleanup, not URL or dynamic rule handling. */
function javaReplacement(replacement:string,args:any[]):string {
  const named=typeof args[args.length-1]==='object'?args.pop():undefined
  const groups=args.slice(0,-2) as Array<string|undefined>
  let out=''
  for(let i=0;i<replacement.length;i++){
    const c=replacement[i]
    if(c==='\\'){
      if(++i>=replacement.length)throw Error('不完整替换转义')
      out+=replacement[i]
    }else if(c==='$'){
      if(replacement[i+1]==='{'){
        const end=replacement.indexOf('}',i+2)
        const name=replacement.slice(i+2,end)
        if(end<0||!named||!Object.prototype.hasOwnProperty.call(named,name))throw Error('未知替换分组')
        out+=named[name]??'';i=end
      }else{
        if(!/\d/.test(replacement[i+1]??''))throw Error('无效替换分组')
        let n=Number(replacement[++i])
        if(n>=groups.length)throw Error('未知替换分组')
        while(/\d/.test(replacement[i+1]??'')){
          const next=n*10+Number(replacement[i+1])
          if(next>=groups.length)break
          n=next;i++
        }
        out+=groups[n]??''
      }
    }else out+=c
  }
  return out
}
function replaceOrdinaryText(text:string,pattern:string,replacement:string){
  if(!pattern)return text
  try{return text.replace(ordinaryTextRegex(pattern,true),(...args)=>javaReplacement(replacement,args))}catch{return text}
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
      return match?match[0].replace(re,(...args)=>javaReplacement(parts[2],args)):''
    }catch{return text}
  }
  // Preserve prior behavior for ambiguous extended formats, rather than
  // treating them as newly supported executable rules.
  const m=String(rule).match(/^##(.+)##(.*)$/)
  return m?applyRegex(text,m[1],m[2]):text
}
