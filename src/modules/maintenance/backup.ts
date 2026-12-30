import { Hono } from 'hono'
import type { Bindings } from '../../lib/types'
import { verifyPassword } from '../../lib/auth'
import { rateLimit } from '../../lib/ratelimit'
import { backupModules } from '../../../shared/maintenance/backup'
import type { BackupSettings } from '../../../shared/maintenance/jobs'
import { advance, failJob, getJob, getSettings, progress, startJob } from './jobs'
import { archive, BackupError, validId, keyReady } from './archive'
import { readState, recordTask, writeState } from './store'

const api = new Hono<{Bindings:Bindings}>()
api.onError((err,c)=>{
  if (err instanceof BackupError) return c.json({error:err.message},409)
  return c.json({error:'无法完成备份操作，请检查 D1 空间、R2 绑定和任务记录'},503)
})
api.get('/',async c=>{
  const env=c.env
  const cursor=c.req.query('cursor')
  if (cursor && !validId(cursor)) return c.json({error:'分页位置无效'},400)
  const bound=!!env.IMG_BUCKET, configured=keyReady(env)
  const [settings,job,records]=await Promise.all([
    getSettings(env),getJob(env),bound && configured ? (await archive(env)).list(cursor) : {entries:[]},
  ])
  return c.json({bound,configured,workflow:!!env.BACKUP_WORKFLOW,settings,job:progress(job),...records})
})
api.get('/job',async c=>c.json({job:progress(await getJob(c.env))}))
api.get('/preview',async c=>{
  const id=c.req.query('id')
  if (!validId(id)) return c.json({error:'无效备份编号'},400)
  return c.json(await (await archive(c.env)).manifest(id))
})
api.post('/settings',async c=>{
  const raw=await c.req.json().catch(()=>null)
  if (!raw || typeof raw.enabled!=='boolean' || typeof raw.images!=='boolean' ||
    !['day','week','month'].includes(raw.frequency) || !Number.isInteger(raw.hour) || raw.hour<0 || raw.hour>23 ||
    !Number.isInteger(raw.keep) || raw.keep<1 || raw.keep>30) return c.json({error:'请选择有效的备份时间和保留份数'},400)
  const {enabled,images,frequency,hour,keep}=raw
  if (enabled) {
    if (!c.env.BACKUP_WORKFLOW) return c.json({error:'自动备份需要绑定 BACKUP_WORKFLOW'},400)
    await archive(c.env)
  }
  const settings:BackupSettings={enabled,images,frequency,hour,keep}
  await writeState(c.env,'backup:settings',settings)
  return c.json(settings)
})
api.post('/test',async c=>{
  await (await archive(c.env)).test()
  return c.json({ok:true})
})
api.post('/start',async c=>{
  const data=await c.req.json().catch(()=>null)
  if (typeof data?.images!=='boolean') return c.json({error:'请指定是否包含 R2 图片'},400)
  return c.json({job:progress(await startJob(c.env,'manual',data.images))})
})
for (const path of ['/delete','/restore']) {
  api.post(path,rateLimit(5,60000,'maintenance-password'),async c=>{
    const body=await c.req.json().catch(()=>null)
    if (!validId(body?.id) || typeof body?.password!=='string' || !body.password || body.password.length>512 ||
      !await verifyPassword(c.env,c.env.DB,body.password)) return c.json({error:'请核对当前管理员密码和备份编号'},403)
    if (progress(await getJob(c.env))?.active) throw new BackupError('任务执行中，暂时不能删除或恢复')
    const store=await archive(c.env)
    const input=await store.manifest(body.id)
    if (path==='/delete') {
      await store.remove(body.id)
      const last = await readState<{id?:string}>(c.env,'backup:last',{})
      if (last.id===body.id) {
        const prior = (await store.list()).entries.find(entry=>entry.origin!=='safety')
        await writeState(c.env,'backup:last',prior ? {at:prior.at,id:prior.id}:null)
      }
      await recordTask(c.env,'backup','ok','已手动删除备份 · '+new Date(input.at).toISOString())
      return c.json({ok:true})
    }
    let modules
    try { modules=backupModules(body.modules) }
    catch { return c.json({error:'请选择要恢复的模块'},400) }
    if (!modules.every(m=>input.modules.includes(m))) return c.json({error:'该备份不包含所选模块'},400)
    const job=await startJob(c.env,'safety',false,modules,input)
    return c.json({job:progress(job)})
  })
}
api.post('/advance',async c=>{
  const id=(await c.req.json().catch(()=>null))?.id
  const job=await getJob(c.env)
  if (!validId(id) || id!==job?.out.id || job.automated) return c.json({error:'当前任务无需手动推进'},409)
  return c.json({job:progress(await advance(c.env,id))})
})
api.post('/cancel',async c=>{
  const id=(await c.req.json().catch(()=>null))?.id
  if (!validId(id)) return c.json({error:'无效任务编号'},400)
  return c.json({job:progress(await failJob(c.env,id,'管理员已取消任务',true))})
})
export default api
