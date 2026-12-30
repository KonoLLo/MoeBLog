import { Hono } from 'hono'
import type { Bindings } from '../../lib/types'
import {
  analyticsUnavailable, defaultUsageSettings, metrics, percent, severity, usageCutoff, usageMetrics,
  type UsageSample, type UsageSettings, type UsageView,
} from '../../../shared/maintenance/usage'
import { collectUsage } from './usageAnalytics'
import { claimSlot, readState, recordTask, setState } from './store'
import { signalAlert } from './notify'

const app = new Hono<{ Bindings: Bindings }>()
const configKey = 'usage:settings'
const dataKey = 'usage:data'
type Data = Pick<UsageView, 'latest' | 'history' | 'last'>
const empty = (): Data => ({ history: [], last: { account: {}, site: {} } })

export function parseSettings(input: unknown): UsageSettings | null {
  if (!input || typeof input !== 'object') return null
  const raw = input as Record<string, unknown>
  const settings = { ...defaultUsageSettings }
  if (typeof raw.enabled !== 'boolean') return null
  settings.enabled = raw.enabled
  for (const key of ['warning', 'critical', 'interval', 'billingDay'] as const) {
    const value = raw[key]
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) return null
    settings[key] = value
  }
  if (settings.critical > 100 || settings.warning >= settings.critical ||
      ![1, 2, 4, 6, 8, 12, 24].includes(settings.interval) || settings.billingDay > 31) return null
  for (const key of ['accountId', 'script', 'databaseId', 'namespaceId', 'bucket'] as const) {
    const value = raw[key]
    if (typeof value !== 'string' || !/^[\w.-]{0,128}$/.test(value.trim())) return null
    settings[key] = value.trim()
  }
  if (settings.accountId && !/^[0-9a-f]{32}$/i.test(settings.accountId)) return null
  if (settings.namespaceId && !/^[0-9a-f]{32}$/i.test(settings.namespaceId)) return null
  if (settings.databaseId && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(settings.databaseId)) return null
  settings.accountId = settings.accountId.toLowerCase()
  settings.namespaceId = settings.namespaceId.toLowerCase()
  settings.databaseId = settings.databaseId.toLowerCase()
  return settings
}

function getSettings(env: Bindings) {
  return readState(env, configKey, defaultUsageSettings)
}
function connection(env: Bindings, settings: UsageSettings) {
  return {
    configured: !!env.CF_ANALYTICS_TOKEN?.trim(),
    hasAccount: !!(settings.accountId || env.CF_ACCOUNT_ID?.trim()),
  }
}

const cutoff = (now: Date) => new Date(now.getTime() - 6 * 86400000).toISOString().slice(0, 10)

function usageView(env: Bindings, settings: UsageSettings, now: Date, data: Data): UsageView {
  const history = data.history.filter(s => usageCutoff(s) >= cutoff(now))
  return { ...data, history, settings, ...connection(env, settings) }
}

async function view(env: Bindings, settings: UsageSettings, now: Date): Promise<UsageView> {
  return usageView(env, settings, now, await readState(env, dataKey, empty()))
}

// Store one daily high per metric, retaining gaps and separate last-known timestamps.
export function addSample(data: Data, sample: UsageSample): Data & { latest: UsageSample } {
  const end = usageCutoff(sample)
  const day = end.slice(0, 10)
  const previous = data.history.find(s => usageCutoff(s).startsWith(day))
  const peak = { ...sample, account: { ...sample.account }, site: { ...sample.site }, errors: [] }
  const last = { account: { ...data.last.account }, site: { ...data.last.site } }
  for (const scope of ['account', 'site'] as const) {
    for (const key of metrics) {
      const value = sample[scope][key]
      if (value !== undefined && end >= (last[scope][key]?.at ?? '')) last[scope][key] = { value, at: end }
      const old = previous?.[scope][key]
      if (old !== undefined && (value === undefined || old > value)) peak[scope][key] = old
    }
  }
  peak.aiLimit ??= previous?.aiLimit
  const history = [...data.history.filter(s => !usageCutoff(s).startsWith(day)), peak]
    .sort((a, b) => usageCutoff(a).localeCompare(usageCutoff(b))).slice(-7)
  const latest = data.latest && usageCutoff(data.latest) > end ? data.latest : sample
  return { latest, history, last }
}

export function summarize(sample: UsageSample, settings: UsageSettings) {
  const ranked = metrics.flatMap(key => {
    // A recent storage peak cannot be compared with a monthly GB-month allowance.
    if (key === 'bucket') return []
    const ratio = percent(key, sample)
    return ratio === null ? [] : [{ key, ratio }]
  }).sort((a, b) => b.ratio - a.ratio)
  const highest = ranked[0]?.ratio ?? null
  const state = severity(highest, settings)
  const level = state === 2 ? 'error' : state || collectionFailed(sample) ? 'warn' : 'ok'
  const top = ranked.filter((item, i) => i === 0 || item.ratio >= settings.warning)
    .map(item => usageMetrics[item.key][0] + ' ' + item.ratio.toFixed(1) + '%').join('、')
  const period = sample.cutoffAt && sample.cutoffAt.slice(0, 10) + ' UTC 日末'
  const message = [period, top && '用量估算 · ' + top, sample.errors.length ? sample.errors.length + ' 项采集异常或暂无样本' : ''].filter(Boolean).join(' · ')
  return { at: Date.parse(sample.at), level, percent: highest, message } as const
}

function collectionFailed(sample: UsageSample) {
  return sample.errors.some(message => !message.endsWith('暂无样本'))
}

async function refresh(env: Bindings, settings: UsageSettings, now: Date, cutoffAt?: Date) {
  const stored = await readState<Data | null>(env, dataKey, null)
  const current = usageView(env, settings, now, stored ?? empty())
  // 采集全部失败时允许管理员一分钟后主动重试，不增加定时采集频率。
  const cacheMs = current.latest && analyticsUnavailable(current.latest) ? 60_000 : 15 * 60_000
  if (!cutoffAt && current.latest && usageCutoff(current.latest).slice(0, 10) === now.toISOString().slice(0, 10)
      && now.getTime() - Date.parse(current.latest.at) < cacheMs) return current
  // 日末采集与手动刷新属于两个额度日，07:59 或 08:01 的手动请求不能互相占用名额。
  const claimed = cutoffAt
    ? await claimSlot(env, 'usage:close', cutoffAt.toISOString().slice(0, 10))
    : await claimSlot(env, 'usage:refresh', String(Math.floor(now.getTime() / cacheMs)))
  if (!claimed) return view(env, settings, now)

  const sample = await collectUsage(env, settings, now, cutoffAt)
  const data = await saveSample(env, settings, now, stored, sample)
  if (!data) return view(env, await getSettings(env), now)
  const summary = summarize(sample, settings)
  await recordTask(env, 'usage', summary.level, summary.message)
  // 迟到的日末结果只补历史，不覆盖新一天的预警状态。
  if (data.latest !== sample) return { ...current, ...data }
  const failed = collectionFailed(sample)
  const state = severity(summary.percent, settings)
  const unresolved = metrics.some(key => {
    if (key === 'bucket' || sample.account[key] !== undefined) return false
    const last = data.last.account[key]
    const limit = key === 'ai' ? current.latest?.aiLimit : usageMetrics[key][1]
    return last && limit && severity(last.value * 100 / limit, settings) > state
  })
  // Incomplete analytics must not mask threshold notifications or trigger a false recovery.
  if (!unresolved && (state || !failed)) {
    await signalAlert(env, 'usage:quota', state === 2 ? 'error' : state ? 'warn' : 'ok', '用量检查 · ' + summary.message)
  }
  await signalAlert(env, 'usage:analytics', failed ? 'warn' : 'ok',
    failed ? '用量采集异常 · ' + sample.errors.join('、') : '用量采集恢复')
  return { ...current, ...data }
}

// 08:00 的日末检查和新一天的手动刷新可能同时完成。数据与摘要一起写入，
// 若其间已有另一条采样，重新合并一次；切换账户或资源后丢弃旧查询结果。
async function saveSample(env: Bindings, settings: UsageSettings, now: Date, stored: Data | null, sample: UsageSample) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const data = addSample(usageView(env, settings, now, stored ?? empty()), sample)
    const latest = data.latest
    const result = await env.DB.prepare(`
      INSERT INTO maintenance_state(key,value,updated_at)
      SELECT column1, column2, ? FROM (VALUES ('usage:data', ?), ('usage:summary', ?))
      WHERE (SELECT value FROM maintenance_state WHERE key='usage:settings') = ?
        AND (SELECT value FROM maintenance_state WHERE key='usage:data') IS ?
      ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`)
      .bind(Date.now(), JSON.stringify(data), JSON.stringify(summarize(latest, settings)),
        JSON.stringify(settings), stored ? JSON.stringify(stored) : null).run()
    if (result.meta.changes) return data
    if (JSON.stringify(await getSettings(env)) !== JSON.stringify(settings)) return null
    stored = await readState<Data | null>(env, dataKey, null)
  }
  throw new Error('用量数据已更新，请重新检查')
}

export async function runUsage(env: Bindings, now: Date): Promise<void> {
  const settings = await getSettings(env)
  if (!settings.enabled || now.getUTCHours() % settings.interval !== 0) return
  const { configured, hasAccount } = connection(env, settings)
  if (!configured || !hasAccount) throw new Error('用量配置不完整')
  // 每日额度在 UTC 零点重置。北京时间 08:00 自动检查时取上一日最后一毫秒。
  const cutoffAt = now.getUTCHours() === 0 && now.getUTCMinutes() === 0
    ? new Date(Math.floor(now.getTime() / 86400000) * 86400000 - 1) : undefined
  await refresh(env, settings, now, cutoffAt)
  await signalAlert(env,'schedule:usage','ok','用量检查调度已恢复')
}

app.get('/', async c => c.json(await view(c.env, await getSettings(c.env), new Date())))
app.post('/refresh', async c => {
  const settings = await getSettings(c.env)
  const { configured, hasAccount } = connection(c.env, settings)
  if (!configured || !hasAccount) return c.json({ error: '请先设置账户 ID 和 CF_ANALYTICS_TOKEN' }, 400)
  return c.json(await refresh(c.env, settings, new Date()))
})
app.post('/settings', async c => {
  const settings = parseSettings(await c.req.json().catch(() => null))
  if (!settings) return c.json({ error: '请检查资源 ID、检查间隔和阈值，预警须低于严重阈值' }, 400)
  const { configured, hasAccount } = connection(c.env, settings)
  if (settings.enabled && (!configured || !hasAccount)) return c.json({ error: '开启自动检查前请设置账户 ID 和 CF_ANALYTICS_TOKEN' }, 400)
  const old = await getSettings(c.env)
  const updates = [setState(c.env.DB, configKey, settings)]
  if ((['accountId', 'databaseId', 'namespaceId', 'bucket', 'script', 'billingDay'] as const)
    .some(key => settings[key] !== old[key])) {
    updates.push(setState(c.env.DB, dataKey, empty()), setState(c.env.DB, 'usage:summary', null),
      setState(c.env.DB, 'usage:refresh', ''), setState(c.env.DB, 'usage:close', ''))
  } else if (settings.warning !== old.warning || settings.critical !== old.critical) {
    const { latest } = await readState(c.env, dataKey, empty())
    if (latest) updates.push(setState(c.env.DB, 'usage:summary', summarize(latest, settings)))
  }
  await c.env.DB.batch(updates)
  return c.json(await view(c.env, settings, new Date()))
})

export default app
