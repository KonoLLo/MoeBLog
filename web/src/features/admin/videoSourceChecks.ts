import { post } from '@/lib/api'
import { within } from '@/lib/mediaRuntime'
import { videoProbeConcurrency, videoProbeTimeout, type VideoProbeReport } from '@shared/media/videoDiagnostics'
import { batchLimit } from './sourceChecks'

// 一次只等待一个 Worker 请求。已完成组先显示，中断时保留之前的结果。
export async function checkVideoSources(
  ids: number[], keyword: string, signal: AbortSignal, append: (reports: VideoProbeReport[]) => void,
) {
  if (!ids.length || ids.length > batchLimit || !keyword.trim()) throw new Error('诊断参数无效')
  for (let i = 0; i < ids.length; i += videoProbeConcurrency) {
    const group = ids.slice(i, i + videoProbeConcurrency)
    const result = await within(signal, videoProbeTimeout + 5000, active =>
      post<{ reports: VideoProbeReport[] }>('/api/video/admin/diagnostics',
        { ids: group, keyword: keyword.trim() }, { signal: active, cache: 'no-store' }))
    signal.throwIfAborted()
    append(result.reports)
  }
}
