import { Hono } from 'hono'
import { sourceNames, type HealthItem, type HealthMode, type HealthReport, type SourceKind } from '../../../shared/maintenance/health'
import type { Summary } from '../../../shared/maintenance/overview'
import type { Bindings } from '../../lib/types'
import { quickChecks } from './healthChecks'
import { deepChecks, sourcePage } from './healthMedia'
import { signalAlert } from './notify'
import { claimSlot, ensureStore, readState, recordTask, setState, writeState } from './store'

function summarize(items: HealthItem[], title: string, at: number): Summary {
  const issues = items.filter(row => row.status === 'error' || row.status === 'warn')
  const level = issues.some(row => row.status === 'error') ? 'error' : issues.length ? 'warn' : 'ok'
  const passed = items.filter(row => row.status === 'ok').length
  const skipped = items.length - issues.length - passed
  const message = [title, `${passed} 项正常`, skipped && `${skipped} 项跳过`, ...issues.map(row => row.name)]
    .filter(Boolean).join(' · ')
  return { at, level, message }
}

async function inspect(env: Bindings, mode: HealthMode, at: number, signal?: AbortSignal) {
  const fast = await quickChecks(env, at)
  signal?.throwIfAborted()
  const items = mode === 'deep' && signal ? [...fast, ...await deepChecks(env, signal)] : fast
  signal?.throwIfAborted()
  const report: HealthReport = { mode, at, items, automatic: !signal }
  const quick = summarize(fast, '快速检查', at)
  const summary = mode === 'deep' ? summarize(items, '深度检查', at) : quick
  try {
    await ensureStore(env.DB)
    await env.DB.batch([
      setState(env.DB, 'health:latest', report),
      setState(env.DB, 'health:summary', summary),
    ])
    await recordTask(env, 'health', summary.level, summary.message)
    await signalAlert(env, 'health:quick', quick.level, quick.message)
    return { report, saved: true }
  } catch (error) {
    // 即使 D1 故障，手动检查仍可直接显示各项结果。
    if (!signal) throw error
    return { report, saved: false }
  }
}

const settings = (env: Bindings) => readState(env, 'health:settings', { enabled: false })

export async function runHealth(env: Bindings, now: Date): Promise<void> {
  const local = new Date(now.getTime() + 8 * 3600_000)
  if (local.getUTCHours() < 9 || (await settings(env)).enabled !== true) return
  if (await claimSlot(env, 'health:day', local.toISOString().slice(0, 10))) {
    await inspect(env, 'quick', now.getTime())
    await signalAlert(env,'schedule:health','ok','健康检查调度已恢复')
  }
}

const app = new Hono<{ Bindings: Bindings }>()
app.get('/settings', async c => {
  const [cfg, latest] = await Promise.all([
    settings(c.env), readState<HealthReport | null>(c.env, 'health:latest', null),
  ])
  return c.json({ enabled: cfg.enabled === true, latest })
})
app.post('/settings', async c => {
  const body = await c.req.json().catch(() => null)
  if (typeof body?.enabled !== 'boolean' || Object.keys(body).length !== 1) return c.json({ error: '请指定自动检查开关' }, 400)
  await writeState(c.env, 'health:settings', { enabled: body.enabled })
  return c.json({ enabled: body.enabled })
})
app.post('/check', async c => {
  const body = await c.req.json().catch(() => null)
  if ((body?.mode !== 'quick' && body?.mode !== 'deep') || Object.keys(body).length !== 1) {
    return c.json({ error: '请选择快速检查或深度检查' }, 400)
  }
  return c.json(await inspect(c.env, body.mode, Date.now(), c.req.raw.signal))
})
app.post('/sources', async c => {
  const body = await c.req.json().catch(() => null)
  if (typeof body?.kind !== 'string' || !Object.hasOwn(sourceNames, body.kind)
    || !Number.isSafeInteger(body.after) || body.after < 0 || Object.keys(body).length !== 2) {
    return c.json({ error: '请指定有效的源类型与分页位置' }, 400)
  }
  return c.json(await sourcePage(c.env, body.kind as SourceKind, body.after, c.req.raw.signal))
})

export default app
