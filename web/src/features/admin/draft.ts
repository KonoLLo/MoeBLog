import { inject, onScopeDispose, provide, type InjectionKey } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import { confirmDialog } from '@/lib/confirm'

type Dirty = () => boolean
const draftKey: InjectionKey<Set<Dirty>> = Symbol('adminDrafts')

export function trackDraft(dirty: Dirty) {
  const drafts = inject(draftKey, null)
  drafts?.add(dirty)
  onScopeDispose(() => drafts?.delete(dirty))
}

export function useDraftGuard() {
  const drafts = new Set<Dirty>()
  provide(draftKey, drafts)
  const pending = () => [...drafts].some(dirty => dirty())
  const canLeave = () => !pending() || confirmDialog({
    title: '放弃未保存的更改？', text: '离开后，本页的修改将丢失。', okText: '放弃更改', danger: true,
  })
  function unload(event: BeforeUnloadEvent) {
    if (!pending()) return
    event.preventDefault()
    event.returnValue = true
  }
  window.addEventListener('beforeunload', unload)
  onScopeDispose(() => window.removeEventListener('beforeunload', unload))
  onBeforeRouteLeave(canLeave)
  return canLeave
}
