import { isDedicatedAudioBookSource } from './bookSourceKind'

type SourceObject = Record<string, unknown>
export type BookImportIssue = { row: number; reason: string }
export type BookImportMapping = {row:number;sourceId:number|null;status:'added'|'existing'|'skipped';at:number}
type ValidatedSource = { rule: SourceObject; name: string; url: string; enabled: boolean; warnings: string[] }
const object = (v: unknown): v is SourceObject => !!v && typeof v === 'object' && !Array.isArray(v)
const string = (v: unknown) => typeof v === 'string' ? v.trim() : ''
const groups = ['ruleSearch','ruleExplore','ruleBookInfo','ruleToc','ruleContent'] as const

/** Legacy primitive JSON rule wrappers are decoded only as ordinary data.
 * Do not activate an encoded dynamic or native source rule. */
function dynamicText(v:unknown){
  return typeof v==='string' &&
    /@(?:js|webjs|put|get):|<\/?js>|\{\{/i.test(v.replace(/\{\{\s*(?:key|keyword|searchKey|page)\s*\}\}/g,''))
}
function dynamicGroup(v:unknown){
  return object(v)&&Object.entries(v).some(([key,value])=>
    /(?:js|callback|action|decode|login)/i.test(key)&&typeof value==='string'&&!!value.trim()
    ||dynamicText(value))
}


/** Validate structure only. Never evaluate expressions or access a source. */
export function validateBookImport(raw: unknown): { value?: ValidatedSource; reason?: string } {
  if (!object(raw)) return { reason: '不是书源对象' }
  if (isDedicatedAudioBookSource(raw)) return { reason: '暂不支持专用听书源' }
  const name = string(raw.bookSourceName ?? raw.name).slice(0,40)
  const url = string(raw.bookSourceUrl ?? raw.sourceUrl)
  if (!name || !url) return { reason: '缺少有效书源名称或地址' }
  try {
    const parsed = new URL(url)
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) return { reason: '书源地址须为普通 HTTP(S) 地址' }
  } catch { return { reason: '书源地址格式错误' } }
  const normalized={...raw}
  const warnings:string[]=[]
  let decodedStatic=false
  for (const field of groups) {
    const value=raw[field]
    // Some exported packs use [] for an unset optional rule. Treat it as
    // absent, never as a rule list or an executable object.
    if(Array.isArray(value)&&value.length===0){
      normalized[field]=null
      warnings.push(field+' 空数组视为未配置')
    }else if(typeof value==='string'){
      let parsed:unknown=null
      try{if(value.trim())parsed=JSON.parse(value)}catch{return {reason:field+' 字符串不是有效 JSON 对象'}}
      if(parsed!==null&&!object(parsed)) return {reason:field+' 字符串应包装 JSON 对象'}
      if(object(parsed)){
        if(Object.entries(parsed).some(([k,v])=>['__proto__','prototype','constructor'].includes(k)||v!==null&&!['string','number','boolean'].includes(typeof v)))
          return {reason:field+' 字符串包装包含未支持的结构'}
        decodedStatic ||= Object.keys(parsed).length>0
      }
      normalized[field]=parsed
      warnings.push(field+' 兼容旧版 JSON 字符串表示')
    }else if (value != null && !object(value)) return { reason: field+' 格式错误（应为对象）' }
  }
  if(decodedStatic&&((raw.jsLib!=null&&(typeof raw.jsLib!=='string'||!!raw.jsLib.trim()))||[raw.header,raw.searchUrl,raw.exploreUrl].some(dynamicText)||groups.some(k=>dynamicGroup(normalized[k]))))
    return {reason:'旧版字符串包装含动态规则，暂不激活'}
  const rule = (field: typeof groups[number]) => object(normalized[field]) ? normalized[field] : {}
  const search=rule('ruleSearch'), explore=rule('ruleExplore'), toc=rule('ruleToc'), content=rule('ruleContent')
  if (!string(raw.searchUrl) && !string(search.url) && !string(explore.url)) warnings.push('未配置常规搜索地址')
  if (raw.enabledExplore!==false && string(raw.exploreUrl) && !string(explore.bookList)) warnings.push('有发现分类但缺少书目列表规则')
  if (!string(toc.chapterList)) warnings.push('未配置常规目录列表规则')
  if (!string(content.content)) warnings.push('未配置常规正文规则')
  return {value:{rule:normalized,name,url,enabled:raw.enabled!==false,warnings}}
}

export function bookImportRows(body: unknown): unknown[] {
  const raw=object(body) && Object.prototype.hasOwnProperty.call(body,'sources') ? body.sources : body
  return Array.isArray(raw) ? raw : [raw]
}
