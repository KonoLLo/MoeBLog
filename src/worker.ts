import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import type { Bindings } from './lib/types'
import { advance, failJob, progress } from './modules/maintenance/jobs'

export { default } from './index'

// 每一步只持久化一个布尔值。数据页与授权信息不进入工作流日志或步骤历史。
export class BackupWorkflow extends WorkflowEntrypoint<Bindings,{job:string}> {
  async run(event: WorkflowEvent<{job:string}>, step: WorkflowStep) {
    const id=event.payload.job
    try {
      for (let i=0;i<970;i++) {
        const more = await step.do('batch-'+i,{retries:{limit:3,delay:'5 seconds',backoff:'exponential'}},async()=>{
          const state = progress(await advance(this.env,id))
          return !!state?.active && state.id===id
        })
        if (!more) return
      }
    } catch { /* 失败只记录脱敏消息，不在后台重试整次还原。 */ }
    await step.do('cleanup',async()=>{
      await failJob(this.env,id,'任务中断，请检查 D1 和 R2 的容量、权限与免费额度')
      return true
    })
  }
}
