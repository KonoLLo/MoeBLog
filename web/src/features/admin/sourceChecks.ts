import { hashText } from '@/lib/sessionCache'

export type CheckKind = 'book' | 'comic' | 'listen'
export interface CheckTarget { id: number; name: string; enabled: number; is_special: number }
export interface CheckRow {
  key: string
  title: string
  status: 'waiting' | 'running' | 'pass' | 'skip' | 'fail'
  text: string
  elapsed?: number
}
export interface Capability {
  title: string
  state: '已适配' | '未声明' | '未适配' | '仅浏览'
}
export function capability(title: string, declared: boolean, supported = true, restricted = false): Capability {
  return { title, state: !declared ? '未声明' : !supported ? '未适配' : restricted ? '仅浏览' : '已适配' }
}

export interface CheckReport {
  target: CheckTarget
  rows: CheckRow[]
  abilities: Capability[]
  revision: string
  at: number
  notice: string
}
export function newReport(target: CheckTarget, rows: CheckRow[]): CheckReport {
  return { target, rows, abilities: [], at: Date.now(), revision: '', notice: '' }
}

// 只在当前页面内比较最近两次主动诊断，不写数据库，不保存源定义、关键词、网址或响应。
type Previous = { revision: string; at: number; rows: Record<string, Pick<CheckRow, 'status'|'elapsed'>> }
const recent = new Map<string, Previous>()
export function rememberCheck(kind: CheckKind, report: CheckReport) {
  const key = kind + ':' + report.target.id
  const previous = recent.get(key)
  if (report.revision && report.rows.some(row => row.elapsed != null && row.key !== 'script')) {
    const rows = Object.fromEntries(report.rows.map(row => [row.key, { status: row.status, elapsed: row.elapsed }]))
    recent.delete(key)
    if (recent.size >= 100) recent.delete(recent.keys().next().value!)
    recent.set(key, { revision: report.revision, at: report.at, rows })
  }
  return previous
}
export function revisionOf(text: string) {
  return hashText(text)
}
export const batchLimit = 5
export function requestLimit(size: number, inspect: boolean) {
  return inspect ? 0 : size > 1 ? 10 : 40
}
