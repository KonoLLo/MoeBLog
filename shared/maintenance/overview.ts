export type Level = 'ok' | 'warn' | 'error'
export type Kind = 'health' | 'usage' | 'backup' | 'restore' | 'notify'
export interface TaskRecord { id: number; at: number; kind: Kind; level: Level; message: string }
export interface Summary { at: number; level: Level; message: string; percent?: number | null }
export interface ChannelStatus {
  telegram: boolean; webhook: boolean
  telegramReady: boolean; webhookReady: boolean
  savedTelegram: boolean; savedWebhook: boolean; invalid: boolean
}
export interface Overview {
  usage: Summary | null; health: Summary | null; backup: { at: number } | null
  tick: number; events: TaskRecord[]; channels: ChannelStatus
}
