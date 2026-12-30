import type { Bindings } from '../../lib/types'
import { readUsage } from '../ai/usage'
import { cycleStart, type Metric, type UsageSample, type UsageSettings, type UsageValues } from '../../../shared/maintenance/usage'

class AnalyticsError extends Error {}

type Row = {
  dimensions: Record<string, string>
  sum?: Record<string, number>
  max?: Record<string, number>
  quantiles?: { cpuTimeP99?: number }
}
type Dataset = {
  name: string
  label: string
  dimension: string
  groupBy?: string
  selector: keyof Pick<UsageSettings, 'script' | 'databaseId' | 'namespaceId' | 'bucket'>
  fields: string
  aggregate: (rows: Row[], sample?: UsageSample) => UsageValues
}

const classA = new Set('ListBuckets PutBucket ListObjects ListObjectsV2 PutObject CopyObject CompleteMultipartUpload CreateMultipartUpload LifecycleStorageTierTransition ListMultipartUploads UploadPart UploadPartCopy ListParts PutBucketEncryption PutBucketCors PutBucketLifecycleConfiguration'.split(' '))
const classB = new Set('HeadBucket HeadObject GetObject UsageSummary GetBucketEncryption GetBucketLocation GetBucketCors GetBucketLifecycleConfiguration'.split(' '))
const free = new Set(['DeleteObject', 'DeleteObjects', 'DeleteBucket', 'AbortMultipartUpload'])

function standardStorage(row: Row) {
  const tier = String(row.dimensions.storageClass ?? '').replace(/[-_ ]/g, '').toLowerCase()
  return tier !== 'infrequentaccess' && tier !== 'ia'
}

function amount(value: number | undefined) {
  if (value === undefined || !Number.isFinite(value) || value < 0) throw new AnalyticsError('指标格式异常')
  return value
}
function total(rows: Row[], field: string) {
  return rows.reduce((sum, row) => sum + amount(row.sum?.[field]), 0)
}
function operations(rows: Row[], keys: Metric[], classify: (action: string) => Metric | 'free' | undefined) {
  const values: UsageValues = {}
  for (const row of rows) {
    const key = classify(row.dimensions.actionType)
    if (!key) throw new AnalyticsError('未识别到计量操作')
    if (key === 'free') continue
    values[key] = (values[key] ?? 0) + amount(row.sum?.requests)
  }
  for (const key of keys) values[key] ??= 0
  return values
}

const datasets: Dataset[] = [
  {
    name: 'workersInvocationsAdaptive', label: 'Workers', dimension: 'scriptName', selector: 'script',
    groupBy: 'status', fields: 'sum { requests }',
    aggregate: rows => ({ requests: total(rows.filter(row => row.dimensions.status !== 'internalError'), 'requests') }),
  },
  {
    name: 'd1AnalyticsAdaptiveGroups', label: 'D1 行数', dimension: 'databaseId', selector: 'databaseId',
    fields: 'sum { rowsRead rowsWritten }',
    aggregate: rows => ({ rowsRead: total(rows, 'rowsRead'), rowsWritten: total(rows, 'rowsWritten') }),
  },
  {
    name: 'd1StorageAdaptiveGroups', label: 'D1 容量', dimension: 'databaseId', selector: 'databaseId',
    fields: 'max { databaseSizeBytes }',
    aggregate(rows) {
      const sizes = rows.map(row => amount(row.max?.databaseSizeBytes))
      return { database: sizes.reduce((a, b) => a + b, 0), largest: Math.max(...sizes) }
    },
  },
  {
    name: 'kvOperationsAdaptiveGroups', label: 'KV 操作', dimension: 'namespaceId', selector: 'namespaceId',
    groupBy: 'actionType', fields: 'sum { requests }',
    aggregate: rows => operations(rows, ['read', 'write', 'delete', 'list'], action => {
      switch (action.toLowerCase()) {
        case 'read': case 'get': return 'read'
        case 'write': case 'put': return 'write'
        case 'delete': return 'delete'
        case 'list': return 'list'
      }
    }),
  },
  {
    name: 'kvStorageAdaptiveGroups', label: 'KV 容量', dimension: 'namespaceId', selector: 'namespaceId',
    fields: 'max { byteCount }',
    aggregate: rows => ({ namespace: rows.reduce((sum, row) => sum + amount(row.max?.byteCount), 0) }),
  },
  {
    name: 'r2OperationsAdaptiveGroups', label: 'R2 操作', dimension: 'bucketName', selector: 'bucket',
    groupBy: 'actionType responseStatusCode storageClass', fields: 'sum { requests }',
    aggregate(rows, sample) {
      // R2 excludes authentication/authorization failures. A 400 or 412 can still be billable.
      const billable = rows.filter(row => standardStorage(row) &&
        ![401, 403].includes(Number(row.dimensions.responseStatusCode)))
      // 接口还会返回 Sippy、事件通知等未列入 A/B 计费清单的配置操作。
      // 单独展示这些次数，不猜测其价格，也不丢掉已知操作的统计。
      let other = 0
      const known = billable.filter(row => {
        const action = row.dimensions.actionType
        if (classA.has(action) || classB.has(action) || free.has(action)) return true
        other += amount(row.sum?.requests)
        return false
      })
      if (sample && other) sample.r2Unclassified = other
      if (other && !known.length) return {}
      return operations(known, ['classA', 'classB'], action =>
        classA.has(action) ? 'classA' : classB.has(action) ? 'classB' : free.has(action) ? 'free' : undefined)
    },
  },
  {
    name: 'r2StorageAdaptiveGroups', label: 'R2 容量', dimension: 'bucketName', selector: 'bucket',
    groupBy: 'storageClass', fields: 'max { payloadSize metadataSize }',
    aggregate: rows => ({ bucket: rows.filter(standardStorage).reduce((sum, row) =>
      sum + amount(row.max?.payloadSize) + amount(row.max?.metadataSize), 0) }),
  },
]

// One request per dataset so an unavailable product does not invalidate other products.
async function query(dataset: Pick<Dataset, 'name' | 'dimension' | 'fields' | 'groupBy'>, account: string,
  token: string, now: Date, billingDay: number, last24h = false) {
  const { name, dimension, fields } = dataset
  const today = now.toISOString().slice(0, 10)
  const start = name === 'r2OperationsAdaptiveGroups' ? cycleStart(now, billingDay)
    : last24h || name.includes('Storage') ? new Date(now.getTime() - 86400000).toISOString()
    : today + 'T00:00:00.000Z'
  const byDate = name === 'kvOperationsAdaptiveGroups' || name === 'd1AnalyticsAdaptiveGroups'
  const range = byDate ? 'date_geq: $start, date_leq: $end' : 'datetime_geq: $start, datetime_leq: $end'
  const scalar = byDate ? 'Date' : 'Time'
  const query = `query Usage($account: string!, $start: ${scalar}!, $end: ${scalar}!) {
    viewer { accounts(filter: {accountTag: $account}) {
      ${name}(limit: 1000, filter: { ${range} }) {
        dimensions { ${dimension} ${dataset.groupBy ?? ''} }
        ${fields}
      }
    } }
  }`
  const variables = { account, start: byDate ? start.slice(0, 10) : start, end: byDate ? today : now.toISOString() }
  // Workers 在本站兼容日期下不支持 redirect: error。手动接收并拒绝 3xx，令牌只发给原地址。
  const response = await fetch('https://api.cloudflare.com/client/v4/graphql', {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000),
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  })
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    if (response.status >= 300 && response.status < 400) throw new AnalyticsError('已拒绝接口重定向')
    if (response.status === 401 || response.status === 403) throw new AnalyticsError('请核对令牌和账户分析读取权限')
    throw new AnalyticsError('HTTP ' + response.status)
  }
  const result = await response.json<{
    data?: { viewer?: { accounts?: Record<string, Row[]>[] } }
    errors?: unknown[]
  }>()
  if (result.errors?.length) throw new AnalyticsError('请核对账户、权限及查询范围')
  const rows = result.data?.viewer?.accounts?.[0]?.[name]
  if (!Array.isArray(rows)) throw new AnalyticsError('请核对账户和权限')
  if (!rows.length) throw new AnalyticsError('暂无样本')
  if (rows.length >= 1000) throw new AnalyticsError('分组过多，无法确认总量')
  return rows
}

function workerErrors(rows: Row[]) {
  if (!rows.length || rows.some(row => !Number.isFinite(row.sum?.requests) || !Number.isFinite(row.sum?.errors))) return
  const requests = total(rows, 'requests')
  const errors = total(rows, 'errors')
  if (requests > 0 && errors <= requests) return { requests, errors, rate: errors * 100 / requests }
}

// Keep the performance query independent from the quota query. Only group by script:
// splitting by status or time would make it impossible to recover a true 24h P99.
async function workerPerformance(account: string, token: string, now: Date, settings: UsageSettings) {
  const rows = await query({
    name: 'workersInvocationsAdaptive', dimension: 'scriptName',
    fields: 'sum { requests errors }' + (settings.script ? ' quantiles { cpuTimeP99 }' : ''),
  }, account, token, now, settings.billingDay, true)
  const site = settings.script ? rows.filter(row => row.dimensions.scriptName === settings.script) : []
  const cpu = site.length === 1 && (site[0].sum?.requests ?? 0) > 0 ? site[0].quantiles?.cpuTimeP99 : undefined
  return {
    account: workerErrors(rows),
    site: workerErrors(site),
    siteCpuP99Ms: typeof cpu === 'number' && Number.isFinite(cpu) && cpu >= 0 ? cpu / 1000 : undefined,
  }
}

export async function collectUsage(env: Bindings, settings: UsageSettings, at: Date, cutoffAt?: Date): Promise<UsageSample> {
  const now = cutoffAt ?? at
  const sample: UsageSample = { at: at.toISOString(), account: {}, site: {}, errors: [] }
  if (cutoffAt) sample.cutoffAt = cutoffAt.toISOString()
  const token = env.CF_ANALYTICS_TOKEN?.trim()
  const account = settings.accountId || env.CF_ACCOUNT_ID?.trim()
  const performance = token && account
    ? workerPerformance(account, token, now, settings).catch(() => undefined)
    : undefined
  const ai = readUsage(env, now.toISOString().slice(0, 10)).then(({ totalUsed, totalLimit }) => {
    sample.account.ai = sample.site.ai = totalUsed
    sample.aiLimit = totalLimit
  }).catch(() => sample.errors.push('本站 AI 统计不可用'))
  if (!token || !account) sample.errors.push('请配置账户 ID 与 CF_ANALYTICS_TOKEN')
  else await Promise.all(datasets.map(async dataset => {
    try {
      const rows = await query(dataset, account, token, now, settings.billingDay)
      Object.assign(sample.account, dataset.aggregate(rows, sample))
      const id = settings[dataset.selector]
      if (!id) return
      const site = rows.filter(row => row.dimensions[dataset.dimension] === id)
      if (site.length) Object.assign(sample.site, dataset.aggregate(site))
    } catch (error) {
      const reason = error instanceof AnalyticsError ? error.message
        : error instanceof SyntaxError ? '返回数据格式异常'
        : error instanceof Error && ['TimeoutError','AbortError'].includes(error.name) ? '请求超时' : '请求失败'
      sample.errors.push(dataset.label + ' · ' + reason)
    }
  }))
  await ai
  sample.workers = await performance
  sample.errors.sort()
  return sample
}
