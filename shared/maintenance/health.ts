export const sourceNames = { book: '书源', comic: '漫画源', video: '视频源' } as const
export type SourceKind = keyof typeof sourceNames
export const healthBatchSize = 6
export type HealthMode = 'quick' | 'deep'
export type HealthItem = {
  name: string
  status: 'ok' | 'warn' | 'error' | 'skip'
  ms: number
  reason: string
  advice: string
}
export type SourcePage = { items: HealthItem[]; next: number | null }
export type HealthReport = {
  mode: HealthMode
  automatic: boolean
  at: number
  items: HealthItem[]
}
export type HealthSettings = { enabled: boolean; latest: HealthReport | null }
