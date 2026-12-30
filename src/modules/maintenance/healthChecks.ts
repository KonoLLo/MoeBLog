import type { HealthItem } from '../../../shared/maintenance/health'
import type { Bindings } from '../../lib/types'
import { archive, keyReady } from './archive'
import { readState } from './store'

type Finding = Omit<HealthItem, 'name' | 'ms'>

export function finding(status: HealthItem['status'], reason: string, advice = ''): Finding {
  return { status, reason, advice }
}

// 各项独立失败。绑定错误可能带有 SQL、对象名或凭据，报告只返回预设描述。
export async function check(name: string, advice: string, run: () => Promise<Finding>): Promise<HealthItem> {
  const start = Date.now()
  let timer: ReturnType<typeof setTimeout> | undefined
  let result: Finding
  try {
    result = await Promise.race([
      run(),
      new Promise<Finding>(resolve => {
        timer = setTimeout(() => resolve(finding('error', '检查超时', advice)), 5000)
      }),
    ])
  } catch {
    result = finding('error', '读取失败', advice)
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
  return { name, ms: Date.now() - start, ...result }
}

const tables = ['site_config', 'posts', 'comments', 'images', 'book_sources', 'comic_sources', 'video_sites', 'emby_servers']
const hour = 3600_000

export async function quickChecks(env: Bindings, now: number): Promise<HealthItem[]> {
  const dbAdvice = '核对 DB 绑定与 D1 额度。'
  const schemaAdvice = '检查部署版本与数据库初始化记录。'
  return Promise.all([
    check('D1 连接', dbAdvice, async () => {
      const probe = await env.DB.prepare('SELECT 1 AS alive').first<{ alive: number }>()
      return probe?.alive === 1 ? finding('ok', '查询成功') : finding('error', '查询结果异常', dbAdvice)
    }),
    check('关键数据表', schemaAdvice, async () => {
      const { results } = await env.DB.prepare(
        'SELECT name FROM sqlite_master WHERE type = ? AND name IN (' + tables.map(() => '?').join(',') + ')',
      ).bind('table', ...tables).all<{ name: string }>()
      const missing = tables.filter(name => !results.some(row => row.name === name))
      return missing.length ? finding('error', '缺少 ' + missing.join('、'), schemaAdvice)
        : finding('ok', `${tables.length} 张表均存在`)
    }),
    check('KV 缓存', '检查 CACHE 绑定、读取权限与额度。', async () => {
      if (!env.CACHE) return finding('skip', '未绑定 CACHE', '需要共享缓存时再绑定。')
      await env.CACHE.get('maintenance:probe')
      return finding('ok', '读取请求成功')
    }),
    check('R2 存储', '检查 IMG_BUCKET 绑定与读取权限。', async () => {
      if (!env.IMG_BUCKET) return finding('skip', '未绑定 IMG_BUCKET', '使用 R2 图床或备份前请绑定。')
      // 对固定占位路径发 HEAD，空桶返回 null 也表示读取请求成功。
      await env.IMG_BUCKET.head('maintenance-probe')
      return finding('ok', '对象元数据查询成功')
    }),
    check('静态资源', '核对 ASSETS 绑定及前端构建产物。', async () => {
      const res = await env.ASSETS.fetch('https://assets.invalid/logo.png', { method: 'HEAD', redirect: 'manual' })
      void res.body?.cancel().catch(() => {})
      return res.ok && res.headers.get('content-type')?.startsWith('image/')
        ? finding('ok', '站点图标可用')
        : finding('error', `图标异常（HTTP ${res.status}）`, '检查构建目录中的 logo.png。')
    }),
    check('博客全文检索', '检查 posts_fts 虚拟表及 FTS5 索引。', async () => {
      await env.DB.prepare("SELECT post_id FROM posts_fts WHERE posts_fts MATCH 'moehealthprobe' LIMIT 1").first()
      return finding('ok', 'FTS5 查询成功')
    }),
    check('定时任务', dbAdvice, async () => {
      const last = await readState(env, 'scheduler:last', 0)
      if (!last) return finding('warn', '尚无调度记录', '首次部署请等待下一次整点后 17 分，随后核对 Cron 触发器。')
      const minutes = Math.max(0, Math.floor((now - last) / 60000))
      return now - last > 2 * hour
        ? finding('warn', `已 ${minutes} 分钟未触发`, '核对 Cron 触发器和 Worker 日志。')
        : finding('ok', `${minutes} 分钟前触发`)
    }),
    check('自动备份', dbAdvice, async () => {
      const settings = await readState<{ enabled: boolean; frequency?: 'day' | 'week' | 'month' }>(
        env, 'backup:settings', { enabled: false },
      )
      if (!settings.enabled) return finding('skip', '自动备份已关闭', '请定期手动备份或启用自动备份。')
      if (!env.IMG_BUCKET) return finding('error', '备份存储未绑定', '绑定 IMG_BUCKET 后再执行备份。')
      if (!keyReady(env) || !env.BACKUP_WORKFLOW) {
        return finding('error', '自动备份配置不完整', '核对 BACKUP_SECRET 和 BACKUP_WORKFLOW。')
      }
      const last = await readState<{at:number;id?:string}>(env, 'backup:last', { at: 0 })
      if (!last?.at) return finding('warn', '暂无成功记录', '确认首次备份时间或手动备份一次。')
      if (last.id) {
        try { await (await archive(env)).manifest(last.id) }
        catch { return finding('error', '无法校验最近备份清单', '检查 R2 对象和独立密钥，必要时重新备份。') }
      }
      const days = { day: 1, week: 7, month: 31 }[settings.frequency ?? 'day']
      const elapsed = Math.max(0, now - last.at)
      const age = `上次成功距今 ${Math.floor(elapsed / hour)} 小时`
      return elapsed > (24 * days + 2) * hour
        ? finding('warn', age, '已超出备份周期，请核对任务记录。') : finding('ok', age)
    }),
  ])
}
