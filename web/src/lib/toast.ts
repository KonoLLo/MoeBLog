import { ref } from 'vue'

export interface ToastItem {
  id: number
  text: string
  kind: 'ok' | 'err' | 'info'
}

export const toasts = ref<ToastItem[]>([])
let seq = 0

export function toast(text: string, kind: ToastItem['kind'] = 'info', ms = 2400) {
  const id = ++seq
  toasts.value.push({ id, text, kind })
  setTimeout(() => {
    toasts.value = toasts.value.filter((t) => t.id !== id)
  }, ms)
}
