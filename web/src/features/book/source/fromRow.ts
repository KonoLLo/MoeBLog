import type { BookSource } from './types'

export interface SourceRow {
  id: number
  name: string
  source_url?: string
  rule_json: string
  is_special?: number
}

// 前台与后台诊断使用相同的源地址和站点兼容处理。坏规则仍保留在前台列表中。
export function bookSourceFromRow(row: SourceRow, strict = false): BookSource {
  let rule: Partial<BookSource> = {}
  try {
    const parsed = JSON.parse(row.rule_json)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Error('书源格式错误')
    rule = parsed
  } catch (error) {
    if (strict) throw error
  }
  if (typeof rule.exploreUrl === 'string') {
    if (row.source_url === 'https://www.sudugu.cc')
      rule.exploreUrl = rule.exploreUrl.replace('/top/lastupdate/{{page}}.html', '/')
    if (row.source_url === 'https://m.shencou.com')
      rule.exploreUrl = rule.exploreUrl.replaceAll('http://m.shencou.com/', 'https://m.shencou.com/')
  }
  return {
    ...rule,
    bookSourceName: rule.bookSourceName || row.name,
    bookSourceUrl: String(rule.bookSourceUrl || row.source_url || ''),
    sourceId: row.id,
    isSpecial: row.is_special === 1,
  }
}
