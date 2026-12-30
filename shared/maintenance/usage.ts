export const defaultUsageSettings = {
  accountId: '', script: '', databaseId: '', namespaceId: '', bucket: '',
  enabled: false, interval: 4, warning: 70, critical: 90, billingDay: 1,
}
export type UsageSettings = typeof defaultUsageSettings

export const usageMetrics = {
  requests: ['Workers 请求', 100_000, '日'],
  rowsRead: ['D1 读取行数', 5_000_000, '日'],
  rowsWritten: ['D1 写入行数', 100_000, '日'],
  database: ['D1 总存储', 5e9, '容量'],
  largest: ['D1 最大单库', 500e6, '容量'],
  read: ['KV 读取', 100_000, '日'],
  write: ['KV 写入', 1000, '日'],
  delete: ['KV 删除', 1000, '日'],
  list: ['KV 列举', 1000, '日'],
  namespace: ['KV 存储', 1e9, '容量'],
  classA: ['R2 A 类操作', 1e6, '月'],
  classB: ['R2 B 类操作', 10e6, '月'],
  bucket: ['R2 存储参考', 10e9, '容量'],
  ai: ['本站 AI 调用', 0, '日'],
} as const

export type Metric = keyof typeof usageMetrics
export const metrics = Object.keys(usageMetrics) as Metric[]
export type UsageValues = Partial<Record<Metric, number>>
export interface WorkerErrors {
  requests: number
  errors: number
  rate: number
}
export interface UsageSample {
  at: string
  /** 北京时间 08:00 自动采集时，统计截至刚结束的 UTC 日末。 */
  cutoffAt?: string
  account: UsageValues
  site: UsageValues
  r2Unclassified?: number
  aiLimit?: number
  workers?: {
    account?: WorkerErrors
    site?: WorkerErrors
    siteCpuP99Ms?: number
  }
  errors: string[]
}

export function usageCutoff(sample: UsageSample): string {
  return sample.cutoffAt ?? sample.at
}

export interface UsageView {
  settings: UsageSettings
  configured: boolean
  hasAccount: boolean
  last: Record<'account' | 'site', Partial<Record<Metric, { at: string; value: number }>>>
  latest?: UsageSample
  history: UsageSample[]
}

// AI 使用的是站内计数，不能据此认为 Cloudflare 采集成功。
export function analyticsUnavailable(sample: UsageSample) {
  return sample.errors.some(e => !e.endsWith('暂无样本')) &&
    !metrics.some(key => key !== 'ai' && sample.account[key] !== undefined)
}

export function percent(key: Metric, sample: UsageSample, site = false) {
  const value = (site ? sample.site : sample.account)[key]
  const limit = key === 'ai' ? sample.aiLimit : usageMetrics[key][1]
  return value === undefined || !limit ? null : value * 100 / limit
}

export function severity(ratio: number | null, settings: UsageSettings) {
  if (ratio === null) return 0
  return ratio >= settings.critical ? 2 : ratio >= settings.warning ? 1 : 0
}

export function cycleStart(now: Date, billingDay: number) {
  const date = new Date(now)
  date.setUTCDate(1)
  date.setUTCHours(0, 0, 0, 0)
  const setDay = () => {
    const end = new Date(date)
    end.setUTCMonth(end.getUTCMonth() + 1, 0)
    date.setUTCDate(Math.min(end.getUTCDate(), billingDay))
  }
  setDay()
  if (date > now) {
    date.setUTCMonth(date.getUTCMonth() - 1, 1)
    setDay()
  }
  return date.toISOString()
}
