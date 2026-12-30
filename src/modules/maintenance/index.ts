import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { requireAdmin } from '../../lib/auth'
import { ensureSchema } from '../../lib/schema'
import type { Bindings } from '../../lib/types'
import type { Summary } from '../../../shared/maintenance/overview'
import { ensureStore, events, recordTask } from './store'
import notify, { channelStatus, signalAlert } from './notify'
import health, { runHealth } from './health'
import usage, { runUsage } from './usage'
import backup from './backup'
import { runBackup } from './jobs'

const api = new Hono<{Bindings:Bindings}>()
api.use('*',async(c,next)=>{
  c.header('Cache-Control','private, no-store')
  c.header('X-Content-Type-Options','nosniff')
  await next()
})
api.use('*',requireAdmin())
api.use('*',async(c,next)=>{
  if (c.req.method!=='GET' && c.req.method!=='HEAD') {
    if (c.req.header('Origin')!==new URL(c.req.url).origin) return c.json({error:'请求来源无效'},403)
    if (!/^application\/json(?:\s*;|$)/i.test(c.req.header('content-type') || '')) return c.json({error:'请使用 JSON'},415)
  }
  await next()
})
api.use('*',bodyLimit({maxSize:24576,onError:c=>c.json({error:'请求体过大'},413)}))
api.onError((_e,c)=>c.json({error:'维护服务暂不可用，请稍后重试'},503))
api.route('/backup',backup)
api.route('/notify',notify)
api.route('/usage',usage)
api.route('/health',health)

api.get('/overview',async c=>{
  const env=c.env
  await ensureStore(env.DB)
  const [history,channels,rows]=await Promise.all([events(env),channelStatus(env), env.DB.prepare(
    "SELECT key,value FROM maintenance_state WHERE key IN ('health:summary','usage:summary','backup:last','scheduler:last')"
  ).all<{key:string;value:string}>()])
  const summary = new Map(rows.results.map(r=>[r.key,JSON.parse(r.value)]))
  return c.json({ events:history,channels,tick:summary.get('scheduler:last')||0,
    health:summary.get('health:summary') as Summary || null, usage:summary.get('usage:summary') as Summary || null,
    backup:summary.get('backup:last') || null })
})

export const MAINTENANCE_CRON='0 * * * *'
export async function runMaintenance(env:Bindings,now:Date) {
  await ensureSchema(env.DB)
  await ensureStore(env.DB)
  // 原子更新调度时间，避免并发重复事件或迟到的旧事件再次启动维护任务。
  const claim=await env.DB.prepare(`INSERT INTO maintenance_state(key,value,updated_at) VALUES('scheduler:last',?,?)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at
    WHERE CAST(maintenance_state.value AS INTEGER) < CAST(excluded.value AS INTEGER)`)
    .bind(JSON.stringify(now.getTime()),Date.now()).run()
  if (!claim.meta.changes) return
  // 不扫描媒体源。各任务独立判定开关与时段，单个服务故障不阻塞其他维护工作。
  const jobs = [['backup',runBackup,'自动备份'],['health',runHealth,'健康检查'],['usage',runUsage,'用量检查']] as const
  await Promise.all(jobs.map(async ([kind,run,label])=>{
    try { await run(env,now) }
    catch {
      const reason=label+'调度失败，请检查配置、权限及剩余额度'
      await recordTask(env,kind,'error',reason)
      await signalAlert(env,kind==='backup'?'backup':'schedule:'+kind,'error',reason)
    }
  }))
}
export default api
