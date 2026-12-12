<script setup lang="ts">
import { computed } from 'vue'
import { ChevronLeft, ChevronRight } from 'lucide-vue-next'

const props = defineProps<{
  page: number
  /** 总页数；源站不给就传 0，只显示当前页 */
  pages: number
  /** 总页数未知时，是否还有下一页 */
  hasNext?: boolean
}>()

const emit = defineEmits<{ change: [page: number] }>()

const canNext = computed(() => (props.pages > 0 ? props.page < props.pages : !!props.hasNext))

const nums = computed<(number | '...')[]>(() => {
  const { page, pages } = props
  if (pages <= 1) return []
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1)
  const out: (number | '...')[] = [1]
  if (page > 3) out.push('...')
  for (let p = Math.max(2, page - 1); p <= Math.min(pages - 1, page + 1); p++) out.push(p)
  if (page < pages - 2) out.push('...')
  out.push(pages)
  return out
})
</script>

<template>
  <nav v-if="page > 1 || canNext" class="flex items-center justify-center gap-1.5 pt-8">
    <button v-if="page > 1" class="pg" aria-label="上一页" @click="emit('change', page - 1)">
      <ChevronLeft class="size-4" />
    </button>
    <span v-else class="pg dis"><ChevronLeft class="size-4" /></span>

    <template v-if="pages > 1">
      <template v-for="(n, i) in nums" :key="`${n}-${i}`">
        <span v-if="n === '...'" class="px-1.5 text-faint">…</span>
        <button v-else class="pg" :class="{ on: n === page }" @click="emit('change', n)">{{ n }}</button>
      </template>
    </template>
    <span v-else class="px-2 text-[13.5px] font-semibold text-dim">第 {{ page }} 页</span>

    <button v-if="canNext" class="pg" aria-label="下一页" @click="emit('change', page + 1)">
      <ChevronRight class="size-4" />
    </button>
    <span v-else class="pg dis"><ChevronRight class="size-4" /></span>
  </nav>
</template>

<style scoped>
.pg {
  display: grid;
  place-items: center;
  min-width: 38px;
  height: 38px;
  padding-inline: 10px;
  border-radius: var(--r-full);
  border: 1px solid var(--line);
  background: color-mix(in oklch, var(--surface) 80%, transparent);
  color: var(--dim);
  font-size: 14px;
  font-weight: 700;
  transition: all 0.2s var(--ease-out);
}
.pg:hover {
  border-color: var(--primary-line);
  color: var(--primary-deep);
  background: var(--primary-soft);
  transform: translateY(-1px);
}
.pg.on {
  border-color: var(--primary);
  background: var(--primary);
  color: var(--on-primary);
}
.pg.dis {
  opacity: 0.4;
  pointer-events: none;
}
</style>
