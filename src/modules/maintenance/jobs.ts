import type { Bindings } from '../../lib/types'
import { BACKUP_MODULES, type BackupModule } from '../../../shared/maintenance/backup'
import { defaults, type BackupSettings, type Manifest, type Progress } from '../../../shared/maintenance/jobs'
import { archive, backupId, BackupError } from './archive'
import { backupImageKeys, backupModuleForTable, backupTables, cleanupBackupSnapshot, cleanupRestore,
  commitRestore, createBackupSnapshot, readBackupPage, stageBackupPage, type BackupCursor } from './backupData'
import { claimSlot, ensureStore, readState, recordTask, setState } from './store'
import { signalAlert } from './notify'

const phases = {
  check:'校验备份', files:'补回缺失图片', lock:'准备还原点', snapshot:'创建一致性快照', save:'加密并写入 R2',
  publish:'核对备份清单', swap:'恢复所选模块', finish:'清理临时数据', done:'已完成', failed:'已停止',
}
interface Job {
  out: Manifest; input?: Manifest; phase:keyof typeof phases; cursor:BackupCursor|null
  read:number; staged:number; image:number; until:number; lease:number; warnings:string[]
  automated:boolean; message?:string; touched:number; steps:number; published:boolean
  checked: Manifest['counts']; files:number[]
}
const state = 'backup:job'
export function getJob(env:Bindings) { return readState<Job|null>(env,state,null) }
export function getSettings(env:Bindings) { return readState<BackupSettings>(env,'backup:settings',defaults) }
function active(job:Job) { return job.phase !== 'done' && job.phase !== 'failed' }
export function progress(job:Job|null):Progress|null {
  if (!job) return null
  const { out,input,phase,automated,warnings,message } = job
  const extra = phase === 'check' ? ' · '+job.read+' / '+input?.pages+' 页' : phase === 'save' ? ' · '+out.pages+' 页' : ''
  return { id:out.id, at:out.at, restore:!!input, active:active(job), error:phase==='failed',
    message:message || phases[phase]+extra, automated, warnings }
}
function json(job:Job) { return JSON.stringify(job) }
const busy = () => new BackupError('已有任务正在运行，请稍后刷新')
async function replace(env:Bindings, old:string, job:Job) {
  job.touched = Date.now()
  const result = await env.DB.prepare('UPDATE maintenance_state SET value=?,updated_at=? WHERE key=? AND value=?')
    .bind(json(job), job.touched, state, old).run()
  if (!result.meta.changes) throw busy()
}
export async function startJob(env:Bindings, origin:Manifest['origin'], images:boolean,
  modules:BackupModule[] = BACKUP_MODULES.map(m=>m.id), input?:Manifest) {
  await archive(env)
  const now = Date.now()
  const out:Manifest = { version:1,id:backupId(now),origin,at:now,modules,images,pages:0,bytes:0,imageCount:0,counts:{} }
  const job:Job = { out,input,phase:input?'check':'snapshot',read:0,staged:0,image:0,cursor:null,
    warnings:[],lease:0,until:0,automated:!!env.BACKUP_WORKFLOW,touched:now,steps:0,published:false,checked:{},files:[] }
  await ensureStore(env.DB)
  const result = await env.DB.prepare(`INSERT INTO maintenance_state(key,value,updated_at) VALUES(?,?,?)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at
    WHERE json_extract(maintenance_state.value,'$.phase') IN ('failed','done')`).bind(state,json(job),now).run()
  if (!result.meta.changes) throw busy()
  if (env.BACKUP_WORKFLOW) {
    try { await env.BACKUP_WORKFLOW.create({ id:out.id, params:{job:out.id} }) }
    catch {
      await failJob(env, out.id, '后台任务启动失败，请检查 Workflow 绑定')
      throw new BackupError('后台任务启动失败，请检查 Workflow 绑定')
    }
  }
  return job
}

// 维护页只拦截访客，仍可从其他标签写入。只在创建还原点到原子切换期间冻结所选表。
// 即使 Worker 异常退出，触发器到期后也会自行放行，过期任务禁止提交。
function guards(db:D1Database,job:Job,drop:boolean) {
  const suffix = job.out.id.replaceAll('-','')
  return backupTables(job.out.modules).flatMap(table=>['INSERT','UPDATE','DELETE'].map(op=>{
    const name = 'maint_guard_'+suffix+'_'+table+'_'+op
    return db.prepare(drop ? 'DROP TRIGGER IF EXISTS '+name :
      `CREATE TRIGGER IF NOT EXISTS ${name} BEFORE ${op} ON ${table}
       WHEN unixepoch() < ${Math.floor(job.until/1000)}
       BEGIN SELECT RAISE(ABORT,'maintenance restore in progress'); END`)
  }))
}
const assertOwner = (db:D1Database,locked:string,deadline?:number) => db.prepare(
  `SELECT CASE WHEN EXISTS(SELECT 1 FROM maintenance_state WHERE key=? AND value=?)
     AND (?=0 OR unixepoch() < ?) THEN 1 ELSE json('backup ownership lost') END`)
  .bind(state,locked,deadline || 0,Math.floor((deadline || 0)/1000))

async function cleanup(env:Bindings,job:Job) {
  const db = env.DB
  if (job.input) {
    await db.batch(guards(db,job,true))
    await cleanupRestore(db,job.out.id)
  }
  await cleanupBackupSnapshot(db,job.out.id)
}

async function logCompletion(env:Bindings,job:Job) {
  const kind = job.input ? 'restore' : 'backup'
  const level = job.phase === 'failed' ? 'error' : 'ok'
  const text = (job.input?'恢复':'备份') + ' · ' + (job.message || phases[job.phase])
  await recordTask(env,kind,level,text)
  await signalAlert(env,kind,level,text)
}

export async function failJob(env:Bindings, id:string, reason:string, cancel=false) {
  const job = await getJob(env)
  if (!job || job.out.id!==id || !active(job)) return job
  if (job.phase==='finish') {
    // 数据已原子提交，后续即使密钥轮换也不能把成功的切换标成失败。
    const locked = json(job)
    if (job.lease>Date.now() && cancel) throw busy()
    job.warnings.push('数据已提交，清理任务中断，请检查保留份数和存储空间')
    await cleanup(env,job).catch(()=>undefined)
    job.lease=0
    job.phase='done'
    await replace(env,locked,job)
    await logCompletion(env,job)
    return job
  }
  if (cancel && job.lease>Date.now()) throw new BackupError('当前步骤尚未结束，请稍后再次取消')
  const old = json(job)
  job.lease=0
  job.phase='failed'
  job.message=reason
  await replace(env,old,job)
  try {
    await cleanup(env,job)
    if (!job.published) await (await archive(env)).remove(id)
  } catch { await recordTask(env,'backup','warn','临时数据清理失败，请检查 R2 与 D1 可用性') }
  if (cancel) await recordTask(env,job.input?'restore':'backup','warn',reason)
  else await logCompletion(env,job)
  return job
}

type Store = Awaited<ReturnType<typeof archive>>
// 原图独立分块，每次最多处理一张。断点只存页码和图片序号，不在任务记录放原文件名。
async function transfer(job:Job, store:Store, page:Awaited<ReturnType<typeof readBackupPage>>, restore:boolean) {
  const m = restore ? job.input! : job.out
  if (!m.images || page.table!=='images') return true
  const keys = backupImageKeys(page)
  if (job.image < keys.length) {
    const bytes = await store.image(m.id,restore?job.files[0]:m.pages,job.image,keys[job.image],restore)
    if (!restore) { m.bytes += bytes; m.imageCount++ }
    job.image++
  }
  if (job.image<keys.length) return false
  job.image=0
  return true
}

async function step(env:Bindings, job:Job, locked:string, store:Store) {
  const {out,input} = job
  const db = env.DB
  if (job.until && job.until<=Date.now() && job.phase!=='finish') throw new BackupError('还原点创建超时，未切换数据库')
  if (++job.steps>960 && job.phase!=='finish') throw new BackupError('任务超过分步上限，请减少图片或拆分数据')
  switch(job.phase) {
    case 'check': {
      const page = await store.readPage(input!.id,job.read)
      const module = backupModuleForTable(page.table)
      if (out.modules.includes(module)) {
        const notes = await stageBackupPage(db,out.id,job.staged++,page,env)
        if (input!.images && backupImageKeys(page).length) job.files.push(job.read)
        job.checked[module] = (job.checked[module] || 0) + page.rows.length
        for (const note of notes) if (!job.warnings.includes(note)) job.warnings.push(note)
      }
      if (++job.read===input!.pages) {
        if (out.modules.some(mod=>job.checked[mod]!==input!.counts[mod])) throw new BackupError('备份记录数与清单不一致')
        job.phase=job.files.length?'files':'lock'
      }
      break
    }
    case 'files': {
      // 先校验完整份数据归档，避免后续数据页缺失时提前在公开图床补图。
      const page = await store.readPage(input!.id,job.files[0])
      if (await transfer(job,store,page,true)) job.files.shift()
      if (!job.files.length) job.phase='lock'
      break
    }
    case 'lock':
      job.until = Date.now()+15*60_000
      // 锁和过期时间必须同时生效，重试不能延长期限。
      job.phase='snapshot'
      job.lease=0
      await db.batch([assertOwner(db,locked),...guards(db,job,false),setState(db,state,job)])
      return
    case 'snapshot':
      await createBackupSnapshot(db,out.id,out.modules)
      job.phase='save'
      break
    case 'save': {
      const page = await readBackupPage(db,out.modules,job.cursor,64,out.id)
      if (!await transfer(job,store,page,false)) break
      const mod = backupModuleForTable(page.table)
      out.counts[mod] = (out.counts[mod] || 0) + page.rows.length
      out.bytes += await store.savePage(out.id,out.pages++,page)
      job.cursor = page.next
      if (!page.next) job.phase='publish'
      break
    }
    case 'publish':
      await store.publish(out)
      job.published=true
      job.phase = input?'swap':'finish'
      break
    case 'swap':
      job.phase='finish'
      job.lease=0
      await commitRestore(env,out.id,out.modules,job.staged,
        [assertOwner(db,locked,job.until),...guards(db,job,true),setState(db,state,job)])
      return
    case 'finish': {
      try {
        await cleanup(env,job)
        await store.prune((await getSettings(env)).keep)
      } catch { job.warnings.push('已完成数据操作，但临时数据或过期备份清理失败') }
      job.phase='done'
      job.message=input?'已恢复所选模块，并保留恢复前的还原点':'备份已完成'
      job.lease=0
      const done = [assertOwner(db,locked),setState(db,state,job)]
      if (!input) done.push(setState(db,'backup:last',{at:out.at,id:out.id}))
      await db.batch(done)
      await logCompletion(env,job)
      return
    }
  }
  job.lease=0
  await replace(env,locked,job)
}

export async function advance(env:Bindings,id:string):Promise<Job|null> {
  const job = await getJob(env)
  if (!job || job.out.id!==id || !active(job)) return job
  if (job.lease>Date.now()) throw busy()
  const old = json(job)
  job.lease = Date.now()+90000
  await replace(env,old,job)
  const locked = json(job)
  try { await step(env,job,locked,await archive(env)) }
  catch(e) {
    const actual = await getJob(env)
    if (!actual || json(actual)!==locked) return actual
    if (e instanceof BackupError) return failJob(env,id,e.message)
    // 已提交的恢复不再重放，其他步骤只重试同一页。下一次运行仍校验任务所有权。
    actual.lease=0
    await replace(env,locked,actual)
    throw new Error('任务步骤失败，请检查 D1 空间、额度、数据格式和 R2 绑定')
  }
  return job
}

export async function runBackup(env:Bindings,now:Date) {
  const job = await getJob(env)
  if (job && active(job)) {
    if (Date.now()-job.touched>3600000 || (job.until && job.until<=Date.now()))
      await failJob(env,job.out.id,'上次任务已超时')
    else return
  }
  const settings = await getSettings(env)
  if (!settings.enabled) return
  const bj = new Date(now.getTime()+8*3600000)
  if (bj.getUTCHours()!==settings.hour || (settings.frequency==='week' && bj.getUTCDay()!==1)
    || (settings.frequency==='month' && bj.getUTCDate()!==1)) return
  if (!await claimSlot(env,'backup:tick',bj.toISOString().slice(0,10))) return
  if (!env.BACKUP_WORKFLOW) throw new BackupError('自动备份需要绑定 BACKUP_WORKFLOW')
  await startJob(env,'auto',settings.images)
}
