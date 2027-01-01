import { computed, ref, shallowRef } from 'vue'
import type { ListenSource } from '@shared/media/listen'

export const listeningNow = shallowRef<{source:ListenSource;id:string;batch:number;chapter:string}>()
export const listenMinimized = ref(false)

export const bookRoute = computed(() => {
  const now = listeningNow.value
  return { name: 'listen', query: { source: now?.source, id: now?.id, batch: now?.batch } }
})
