<script setup lang="ts">
import { ref } from 'vue'
import { put } from '@/lib/api'
import { toast } from '@/lib/toast'
const props = defineProps<{ endpoint: string; name: string; special: boolean }>()
const emit = defineEmits<{ changed: [special: boolean] }>()
const busy = ref(false)
async function toggle() {
  if (busy.value) return
  busy.value = true
  const next = !props.special
  try {
    await put(props.endpoint, { special: next })
    emit('changed', next)
    toast(next ? '已设为特殊源，默认搜索将跳过' : '已恢复普通源', 'ok')
  } catch (e) {
    toast(e instanceof Error ? e.message : '设置失败', 'err')
  } finally { busy.value = false }
}
</script>
<template>
  <button type="button" class="src-pill" :class="{ warn: special }" :disabled="busy"
    :aria-pressed="special" :aria-label="name + (special ? '：特殊源，点击设为普通源' : '：普通源，点击设为特殊源')"
    title="特殊源默认不参与搜索，但仍可手动选择或浏览" @click="toggle">
    {{ special ? '特殊源' : '普通源' }}
  </button>
</template>
