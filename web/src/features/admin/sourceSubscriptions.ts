import { api, del, post, put } from '@/lib/api'
import { SUBSCRIPTION_BATCH_SIZE, type SourceSubscription, type SubscriptionBackup,
  type SubscriptionItem, type SubscriptionResult } from '@shared/media/subscriptions'

export type SubscriptionKind = 'book' | 'comic' | 'video' | 'listen'
export type SubscriptionDraft = Omit<SourceSubscription, 'id'> & { id?: number }
export type CheckedItem = Omit<SubscriptionItem, 'status'> & {
  status: SubscriptionItem['status'] | SubscriptionResult['status']
}

export function canApply(item: CheckedItem) {
  return !!item.token && (item.status === 'new' || item.status === 'changed' || item.status === 'compare')
}

export function subscriptionApi(kind: SubscriptionKind) {
  const base = '/api/' + (kind === 'book' ? 'read' : kind) + '/admin/subscriptions'
  type Saved = { subscription: SourceSubscription }
  return {
    list: (signal: AbortSignal) => api<{subscriptions: SourceSubscription[]; backups: SubscriptionBackup[]}>(
      base, { signal, cache: 'no-store' }),
    save({ id, name, url }: SubscriptionDraft) {
      const body = { name: name.trim(), url: url.trim() }
      return id ? put<Saved>(base + '/' + id, body) : post<Saved>(base, body)
    },
    remove: (id: number) => del(base + '/' + id),
    rollback: (sourceId: number) => post(base + '/rollback', { sourceId }),
    check: (id: number, signal: AbortSignal) =>
      post<{items: SubscriptionItem[]}>(base + '/' + id + '/check', {}, { signal }),
    async apply(id: number, selected: CheckedItem[]) {
      if (!selected.length || selected.length > SUBSCRIPTION_BATCH_SIZE || !selected.every(canApply))
        throw new Error('请选择有效的订阅项')
      const items = selected.map(({ key, token }) => ({ key, token }))
      const { results } = await post<{results: SubscriptionResult[]}>(base + '/' + id + '/apply', { items })
      // 仅处理本批次，未勾选项保留原始检查结果。失败项须重新检查，不能重用旧凭据。
      const byKey = new Map(results.map(result => [result.key, result]))
      for (const item of selected) {
        const result = byKey.get(item.key)
        item.token = ''
        item.status = result?.status ?? 'failed'
        item.reason = result ? result.reason : '未收到处理结果，请重新检查'
        if (result?.sourceId) item.sourceId = result.sourceId
        if (result?.localVersion) item.localVersion = result.localVersion
        else if (item.status === 'added' || item.status === 'updated') item.localVersion = item.remoteVersion
      }
    },
  }
}
