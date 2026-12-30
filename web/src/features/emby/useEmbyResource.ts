import { onBeforeUnmount, onDeactivated, shallowReactive } from 'vue'
import { RequestScope } from '@/lib/abort'

// 每块内容独立取消、重试。即便请求已经完成，切换后的旧结果也不能覆盖新状态。
export function useEmbyResource<T>() {
  const scope = new RequestScope()
  const state = shallowReactive({
    data: undefined as T | undefined,
    pending: false,
    failed: false,
    reset() {
      scope.abort()
      state.pending = state.failed = false
      state.data = undefined
    },
    async load(fetchData: (signal: AbortSignal) => Promise<T>, refresh = false) {
      if (!refresh) state.data = undefined
      state.failed = false
      const signal = scope.next()
      state.pending = true
      try {
        const data = await fetchData(signal)
        if (signal.aborted) return
        state.data = data
        return data
      } catch {
        if (!signal.aborted) {
          state.data = undefined
          state.failed = true
        }
      } finally {
        if (!signal.aborted) state.pending = false
      }
    },
  })
  onBeforeUnmount(() => scope.abort())
  onDeactivated(() => scope.abort())
  return state
}
