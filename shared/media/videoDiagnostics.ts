// 管理员手动触发。每次只发一小组，停止后不会再启动下一组。
export const videoProbeConcurrency = 2
export const videoProbeRequests = 7
export const videoProbeTimeout = 15_000
export const videoProbeStages = { search: '搜索', detail: '详情', playlist: '播放清单', segment: '首段' }
export type VideoProbeStage = keyof typeof videoProbeStages
export type VideoProbeReport = {
  id: number
  requests: number
  steps: Partial<Record<VideoProbeStage, { status: 'pass' | 'fail' | 'skip'; text: string; ms?: number }>>
}
