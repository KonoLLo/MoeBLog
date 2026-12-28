// 书籍、详情和目录共用的静态行解析与地址限制。
import { plainChapterBoundary } from '../chapterChoice'
import { sourceMediaKind } from '../legadoAddress'
import { jsonPath, combine } from '../legadoRules'
import { zipSigmaColumns } from '../sigmaRuleCore'
import { isPlainObjectRoot, ordinaryStaticTextRule, resolveStaticDomTextValues } from '../sigmaStaticResolver'
import { ruleTrue } from './rules'
import type { BookSource } from './types'

/** Original Legado JSONPath %% ignores empty lists before choosing its
 * first-column row count. The ordinary reader previously kept an empty first
 * list and silently lost every later result. Only an unambiguous bounded
 * static JSON list with static row fields may recover such newly visible rows. */
function staticInterleavePath(raw:unknown,field=false):string|undefined {
  if(typeof raw!=='string'||raw.length>512)return
  const path=raw.trim().replace(/^@json:\s*/i,'')
  if(!path||field&&path==='$'||path!=='$'&&!path.startsWith('$.')&&!path.startsWith('$[')||
    /@(?:js|put|get)\s*:|<\/?js\b|##|\{\{|\}\}|&&|\|\||%%|[<;{}\x00-\x1f\x7f]/i.test(path))return
  try{jsonPath({},path,{strict:true});return path}catch{return}
}

export function recoveredJsonInterleave(root:any,rule:string|undefined,fields:readonly (string|undefined)[],url:string):any[]|undefined {
  if(!plainChapterBoundary(url)||!root||typeof root!=='object'||!Array.isArray(root)&&!isPlainObjectRoot(root)||
    typeof rule!=='string'||rule.length>2048||!rule.includes('%%')||
    fields.some(field=>field!==undefined&&field!==''&&!staticInterleavePath(field,true)))return
  const paths:string[]=[]
  let rest=rule.trim()
  for(;;){
    const pair=combine(rest,true)
    if(pair&&pair.op!=='%%')return
    const path=staticInterleavePath(pair?pair.left:rest)
    if(!path||paths.length>=8)return
    paths.push(path)
    if(!pair)break
    rest=pair.right.trim()
  }
  if(paths.length<2)return
  try{
    const budget={remaining:50000}
    const first=jsonPath(root,paths[0],{strict:true,budget})
    // Nonempty first columns, or a non-list response, follow the old reader.
    if(first!==''&&(!Array.isArray(first)||first.length))return
    const active:any[][]=[]
    let count=0
    for(const path of paths.slice(1)){
      const value=jsonPath(root,path,{strict:true,budget})
      if(value==='')continue
      if(!Array.isArray(value))return
      if(!value.length)continue
      count+=value.length
      if(count>2048||value.some(row=>!isPlainObjectRoot(row)))return
      active.push(value)
    }
    if(!active.length)return
    return zipSigmaColumns(active,'skip')
  }catch{return}
}

/** Newly restored rows only point to existing ordinary same-origin HTTP(S)
 * reading targets. Do not introduce dynamic/data/option/credential URLs. */
export function ordinaryInterleaveTarget(target:string,base:string):boolean{
  return !/(?:,|%2c)(?:%20)*(?:\{|%7b)/i.test(target)&&!!plainChapterBoundary(target)&&!!plainChapterBoundary(base)&&new URL(target).origin===new URL(base).origin
}

/** Check raw row metadata before the ordinary address normalizer can escape
 * or remove a source-specified request option (including WebView metadata). */
export function ordinaryInterleaveRows(rows:any[],urlRule:string|undefined,base:string,volumeRule?:string):any[]{
  const path=staticInterleavePath(urlRule,true),volume=staticInterleavePath(volumeRule,true)
  const budget={remaining:50000}
  try{
    return rows.filter(row=>{
      if(volume){
        const value=jsonPath(row,volume,{strict:true,budget})
        if((typeof value==='string'||typeof value==='boolean'||typeof value==='number')&&ruleTrue(String(value)))return true
      }
      if(!path)return false
      const value=jsonPath(row,path,{strict:true,budget})
      if(typeof value!=='string'||value.length>4096)return false
      const raw=value.trim()
      if(!raw||/[\x00-\x20\x7f\\]/.test(raw)||/(?:,|%2c)(?:%20)*(?:\{|%7b)/i.test(raw))return false
      try{return ordinaryInterleaveTarget(new URL(raw,base).href,base)}catch{return false}
    })
  }catch{return []}
}

/** Newly recognized static hybrid elements never add request capabilities.
 * Only expose ordinary user-selected, same-origin text reading links. */
export function hybridSourceContext(src:BookSource,page:string):boolean {
  return sourceMediaKind(src)==='text'&&!src.jsLib&&!/@(?:js|webjs|put|get):|<\/?js>|\{\{|authorization|cookie|token/i.test(src.header??'')&&ordinaryInterleaveTarget(page,src.bookSourceUrl)
}

export function hybridReadingTarget(raw:string|undefined,page:string,src:BookSource):string {
  if(!raw||!hybridSourceContext(src,page)||raw.length>2048||/[\x00-\x20\x7f\\]/.test(raw)||/^(?:\/\/|#)|(?:,|%2c)(?:%20)*(?:\{|%7b)/i.test(raw))return ''
  try{
    const url=new URL(raw,page)
    if(url.hash||[...url.searchParams.keys()].some(key=>/token|cookie|auth|password|credential|secret|session|signature|signed/i.test(key)))return ''
    return ordinaryInterleaveTarget(url.href,page)?url.href:''
  }catch{return ''}
}

export function ordinaryHybridRowText(node:any,rule:string|undefined):string {
  if(!rule||!ordinaryStaticTextRule(rule))return ''
  const value=resolveStaticDomTextValues(node,rule)?.join('\n').trim()??''
  return value.length<=256&&!/[<>\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)?value:''
}
