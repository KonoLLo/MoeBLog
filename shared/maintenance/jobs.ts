import type { BackupModule } from './backup'
export interface BackupSettings {
  enabled: boolean
  frequency: 'day'|'week'|'month'
  hour: number
  keep: number
  images: boolean
}
export const defaults: BackupSettings = { enabled:false, frequency:'day', hour:3, keep:7, images:false }
export type Origin = 'manual'|'auto'|'safety'
export type BackupEntry = { id:string; at:number; origin:Origin; bytes:number; imageCount:number }
export type Manifest = BackupEntry & {
  version:1; modules:BackupModule[]; counts:Partial<Record<BackupModule,number>>
  pages:number; images:boolean
}
export interface Progress {
  id:string; restore:boolean; active:boolean; automated:boolean; at:number
  message:string; error:boolean; warnings:string[]
}
export interface BackupStatus {
  bound:boolean; configured:boolean; workflow:boolean; settings:BackupSettings
  job:Progress|null; entries:BackupEntry[]; cursor?:string
}
