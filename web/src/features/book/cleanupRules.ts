import { hashText } from '@/lib/sessionCache'

export type ScriptMode = 'keep' | 'simple' | 'traditional'
export type RuleScope = 'book' | 'source' | 'global'
export interface CleanupRule {
  scope: RuleScope
  key: string
  find: string
  replacement: string
  enabled: boolean
}
export interface CleanupOptions {
  title: boolean
  duplicates: boolean
  join: boolean
  split: boolean
  punctuation: boolean
  indent: 0 | 1 | 2
  script: ScriptMode
  rules: CleanupRule[]
}
export const CLEANUP_KEY = 'moe.book.cleanup.v1'
export const MAX_RULES = 100
export const MAX_FILE = 512 * 1024
export const defaults = (): CleanupOptions => ({
  title:false, duplicates:false, join:false, split:false, punctuation:false,
  indent:2, script:'keep', rules:[],
})

export function ruleKeys(bookSource: number | undefined, url: string, physicalSource: number | undefined) {
  // Keep the shelf identity across a one-chapter loan. Never export the URL.
  const book = bookSource && url
    ? [bookSource,hashText(url),hashText(url.split('').reverse().join(''))].join('.') : ''
  return { book, source: physicalSource ? String(physicalSource) : '', global:'' }
}

export function applies(rule: CleanupRule, keys: ReturnType<typeof ruleKeys>) {
  return rule.key === keys[rule.scope] && (rule.scope==='global' || !!rule.key)
}

export function sameRule(a: CleanupRule, b: CleanupRule) {
  return a.scope===b.scope && a.key===b.key && a.find===b.find
}

export function checkRule(raw: unknown): CleanupRule {
  if (!raw || typeof raw!=='object') throw Error('规则格式不正确')
  const { scope, key, find, replacement, enabled } = raw as CleanupRule
  if (typeof key!=='string' || !(scope==='global' && key==='' ||
      scope==='source' && /^[1-9]\d{0,15}$/.test(key) ||
      scope==='book' && /^[1-9]\d{0,15}\.[a-z0-9]{1,7}\.[a-z0-9]{1,7}$/.test(key)))
    throw Error('规则缺少有效的作品或书源标识')
  if (typeof enabled!=='boolean' || typeof find!=='string' || typeof replacement!=='string' ||
      !find.trim() || find.length>512 || replacement.length>1024 || /[\r\n\0]/.test(find+replacement))
    throw Error('请填写单段文字，原文最多 512 字，替换内容最多 1024 字')
  if (find===replacement) throw Error('替换前后文字相同')
  return { scope,key,find,replacement,enabled }
}

export function importRules(text: string): CleanupRule[] {
  if (text.length>MAX_FILE) throw Error('规则文件过大')
  const data = JSON.parse(text.replace(/^\uFEFF/,''))
  if (data?.version!==1 || !Array.isArray(data.rules) || data.rules.length>MAX_RULES)
    throw Error('请导入本阅读器导出的规则文件，最多 100 条')
  const rules: CleanupRule[] = []
  for (const raw of data.rules) {
    const rule = checkRule(raw)
    if (rules.some(r=>sameRule(r,rule))) throw Error('文件内有同范围的重复规则')
    rules.push(rule)
  }
  return rules
}

export function readCleanup(): CleanupOptions {
  const result = defaults()
  const text = localStorage.getItem(CLEANUP_KEY)
  if (!text) return result
  const parsed = JSON.parse(text)
  result.rules = importRules(text)
  for (const field of ['title','duplicates','join','split','punctuation'] as const)
    result[field] = parsed[field]===true
  if ([0,1,2].includes(parsed.indent)) result.indent = parsed.indent
  if (['simple','traditional'].includes(parsed.script)) result.script = parsed.script
  return result
}

export function saveCleanup(options: CleanupOptions) {
  const text = JSON.stringify({version:1,...options})
  if (new Blob([text]).size>MAX_FILE) throw Error('规则数据超过 512 KB，请精简后保存')
  localStorage.setItem(CLEANUP_KEY,text)
}

export function copyCleanup(options: CleanupOptions): CleanupOptions {
  return {...options,rules:options.rules.map(r=>({...r}))}
}
