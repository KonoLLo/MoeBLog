import JSON5 from 'json5'
import type { RuleCtx } from '../sigmaRuleContext'
import { validRuleVariable } from '../bookSourceSandbox'

// 仅解析书源声明的映射，字符串里的括号与模板不参与对象边界判断。
export function splitAssignments(rule: string) {
  if (!/^@put:\s*\{/i.test(rule)) return
  const start = rule.indexOf('{')
  let quote = ''
  let depth = 0
  for (let i=start; i<Math.min(rule.length,start+8192); i++) {
    const c=rule[i]
    if (quote) {
      if (c==='\\') i++
      else if (c===quote) quote=''
      continue
    }
    if (c==='"' || c==="'") { quote=c; continue }
    if (c==='{') depth++
    if (c==='}' && --depth===0) {
      try {
        const values:unknown = JSON5.parse(rule.slice(start,i+1))
        if (!values || typeof values!=='object' || Array.isArray(values)) break
        const entries=Object.entries(values)
        if (entries.length>64) break
        return {entries, tail:rule.slice(i+1).trim()}
      } catch { break }
    }
  }
  throw Error('书源变量规则格式无效')
}

export function storeVariable(ctx:RuleCtx, key:string, value:string) {
  if (!validRuleVariable(key) || value.length>2048) return
  const fields=(ctx.chapter ?? ctx.book).values
  if (Object.hasOwn(fields,key) || Object.keys(fields).length<64) fields[key]=value
}

export function readVariable(ctx:RuleCtx,key:string) {
  if (!validRuleVariable(key)) return ''
  if (key==='bookName' && ctx.book.metadata?.name) return ctx.book.metadata.name
  if (key==='title' && ctx.chapter?.title) return ctx.chapter.title
  for (const fields of [ctx.chapter?.values,ctx.book.values,ctx.rt.state.sourceValues]) {
    if (fields && Object.hasOwn(fields,key) && fields[key]) return fields[key]
  }
  return ''
}

export function replaceVariables(ctx:RuleCtx, text:string) {
  return text.replace(/@get:\{([^{}]+)\}/gi, (_,key:string)=>readVariable(ctx,key))
}
