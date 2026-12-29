<script setup lang="ts">
import { computed } from 'vue'
import { ChevronLeft, ChevronRight } from 'lucide-vue-next'
import type { RouteLocationRaw } from 'vue-router'

const props = defineProps<{
  page: number
  pages: number
  /** 生成第 p 页的路由地址 */
  to: (p: number) => RouteLocationRaw
}>()

const nums = computed<(number | '...')[]>(() => {
  const { page, pages } = props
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
  <nav v-if="pages > 1" class="flex flex-wrap items-center justify-center gap-1.5 pt-8">
    <RouterLink
      v-if="page > 1"
      :to="to(page - 1)"
      class="pg"
      aria-label="上一页"
    >
      <ChevronLeft class="size-4" />
    </RouterLink>
    <span v-else class="pg dis"><ChevronLeft class="size-4" /></span>

    <template v-for="(n, i) in nums" :key="`${n}-${i}`">
      <span v-if="n === '...'" class="px-1.5 text-faint">…</span>
      <RouterLink v-else :to="to(n)" class="pg" :aria-current="n === page ? 'page' : undefined" :class="{ on: n === page }">{{ n }}</RouterLink>
    </template>

    <RouterLink v-if="page < pages" :to="to(page + 1)" class="pg" aria-label="下一页">
      <ChevronRight class="size-4" />
    </RouterLink>
    <span v-else class="pg dis"><ChevronRight class="size-4" /></span>
  </nav>
</template>

<style scoped>
.pg {
  display: grid;
  place-items: center;
  min-width: var(--touch-target);
  height: var(--touch-target);
  padding-inline: 10px;
  border-radius: var(--radius-control);
  border: 1px solid transparent;
  background: var(--surface-2);
  color: var(--dim);
  font-size: 14px;
  font-weight: 700;
  transition: all 0.2s var(--ease-out);
}
.pg:hover {
  border-color: var(--primary-line);
  color: var(--primary-deep);
  background: var(--primary-soft);
}
.pg.on {
  border-color: var(--primary);
  background: var(--primary);
  color: var(--on-primary);
  box-shadow: var(--sh-1);
}
.pg.dis {
  opacity: 0.4;
  pointer-events: none;
}
</style>
