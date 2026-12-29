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

/** Translate the common leading Java flags used by ordinary Sigma text replacement. */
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
/** Java replacements use $0 for the match, ${name} for named groups and
 * backslash to quote the next character. */
function javaReplacement(replacement:string,args:unknown[]):string {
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
        out+=(named as Record<string,string|undefined>)[name]??'';i=end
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
function replaceOrdinaryText(text:string,pattern:string,replacement:string,firstOnly=false):string {
  if(!pattern)return text
  const replace=(...args:unknown[])=>javaReplacement(replacement,args)
  try{
    const regex=ordinaryTextRegex(pattern,!firstOnly)
    if(!firstOnly)return text.replace(regex,replace)
    const match=regex.exec(text)
    return match?match[0].replace(regex,replace):''
  }catch{
    return firstOnly?replacement:text.replaceAll(pattern,()=>replacement)
  }
}

/** Static text fields may use the same local replacement as body cleanup. */
export function applyMetadataRegex(text:string,pattern:string,replacement:string,firstOnly:boolean):string {
  if(text.length>128*1024||pattern.length>4096||replacement.length>4096)return text
  return replaceOrdinaryText(text,pattern,replacement,firstOnly)
}

/** ##正则##替换 形式的净化规则 */
export function purify(text: string, rule: string | undefined): string {
  if (!rule || !text) return text
  if (!rule.startsWith('##')) return text
  const parts=splitRuleRegex(rule)
  if (parts.length===2 || parts.length===3) return replaceOrdinaryText(text,parts[1],parts[2]??'')
  if(parts.length===4&&(!parts[3]||parts[3]==='#'))return replaceOrdinaryText(text,parts[1],parts[2],true)
  // Preserve prior behavior for ambiguous extended formats, rather than
  // treating them as newly supported executable rules.
  const m=String(rule).match(/^##(.+)##(.*)$/)
  return m?applyRegex(text,m[1],m[2]):text
}
