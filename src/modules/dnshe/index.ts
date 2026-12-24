import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { Bindings } from '../../lib/types'
import { requireAdmin } from '../../lib/auth'
import { ensureSchema } from '../../lib/schema'
import { DNSHE_CRON, normalizeDomains, inspectDomains, renewDomains, safeDnsheError, type Result } from './renew'
const dnshe = new Hono<{ Bindings: Bindings }>()
dnshe.use('*', requireAdmin())
dnshe.use('*', async(c,next)=>{
  c.header('Cache-Control','no-store')
  if(c.req.method==='POST'&&c.req.header('Origin')!==new URL(c.req.url).origin)return c.json({error:'请求来源无效'},403)
  await next()
})
const credentials = (env: Bindings) => {
  const key=env.DNSHE_API_KEY?.trim(), secret=env.DNSHE_API_SECRET?.trim()
  return key && secret ? {key,secret} : null
}
async function settings(db:D1Database) {
  const row=await db.prepare('SELECT enabled, domains FROM dnshe_settings WHERE id=1').first<{enabled:number;domains:string}>()
  return {enabled:row?.enabled===1, domains:normalizeDomains(JSON.parse(row?.domains??'[]'))}
}
dnshe.get('/settings', async c=>{
  const config=await settings(c.env.DB)
  const run=await c.env.DB.prepare('SELECT month, checked_at, status, results FROM dnshe_runs ORDER BY month DESC LIMIT 1').first<{month:string;checked_at:number;status:string;results:string}>()
  return c.json({...config,configured:!!credentials(c.env),lastRun:run?{...run,results:JSON.parse(run.results)}:null})
})
dnshe.post('/settings',bodyLimit({maxSize:8192,onError:c=>c.json({error:'请求体太大'},413)}),async c=>{
  let input:any, domains:string[]
  try {input=await c.req.json(); if(typeof input?.enabled!=='boolean') throw Error(); domains=normalizeDomains(input.domains)} catch {return c.json({error:'请输入有效域名（最多20个）'},400)}
  if(input.enabled&&(!credentials(c.env)||!domains.length)) return c.json({error:'请先配置密钥和目标域名'},400)
  await c.env.DB.prepare('INSERT INTO dnshe_settings(id,enabled,domains) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled,domains=excluded.domains').bind(input.enabled?1:0,JSON.stringify(domains)).run()
  return c.json({ok:true})
})
dnshe.post('/check', async c=>{
  const cred=credentials(c.env)
  if(!cred)return c.json({error:'尚未配置 DNSHE 密钥'},400)
  try { const config=await settings(c.env.DB);return c.json({results:(await inspectDomains(cred,config.domains,new Date())).results}) } catch (error) {return c.json({error:safeDnsheError(error)},502)}
})
export async function runDnsheSchedule(env:Bindings, now: Date, cron:string) {
  if(cron!==DNSHE_CRON) return
  const cred=credentials(env)
  if(!cred)return
  await ensureSchema(env.DB)
  const config=await settings(env.DB)
  if(!config.enabled||!config.domains.length)return
  const month=now.toISOString().slice(0,7)
  const claim=await env.DB.prepare("INSERT OR IGNORE INTO dnshe_runs(month,checked_at,status) VALUES(?,?,'running')").bind(month,Math.floor(now.getTime()/1000)).run()
  if(!claim.meta.changes)return
  let results:Result[]=[]
  let status='complete'
  try {
    results=await renewDomains(cred,config.domains,new Date())
    if(results.some(r=>['unexpected_charge','unconfirmed','failed','eligible'].includes(r.state)))status='needs_attention'
  } catch {status='failed'}
  await env.DB.prepare('UPDATE dnshe_runs SET status=?, results=? WHERE month=?').bind(status,JSON.stringify(results),month).run()
}
export default dnshe
