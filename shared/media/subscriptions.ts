export const SUBSCRIPTION_BATCH_SIZE = 10

export interface SourceSubscription {
  id: number
  name: string
  url: string
}

export interface SubscriptionBackup {
  sourceId: number
  name: string
  updatedAt: number
}

export interface SubscriptionItem {
  key: string
  name: string
  status: 'new' | 'changed' | 'compare' | 'same' | 'invalid'
  localVersion: string
  remoteVersion: string
  token: string
  reason?: string
  sourceId?: number
}

export interface SubscriptionResult {
  key: string
  status: 'added' | 'updated' | 'same' | 'failed'
  reason?: string
  sourceId?: number
  localVersion?: string
}
