<script setup lang="ts">
import { computed, ref } from 'vue'
import { ChevronLeft, ChevronRight } from 'lucide-vue-next'
import { parsePageJump } from '@/lib/pageJump'

const props = defineProps<{
  page: number
  /** 总页数；源站不给就传 0，只显示当前页 */
  pages: number
  /** 总页数未知时，是否还有下一页 */
  hasNext?: boolean
  jumpable?: boolean
}>()

const emit = defineEmits<{ change: [page: number] }>()

const canNext = computed(() => (props.pages > 0 ? props.page < props.pages : !!props.hasNext))
const jumpValue = ref('')
const jumpError = ref('')

function submitJump() {
  const result = parsePageJump(jumpValue.value, props.pages)
  if (!result.ok) {
    jumpError.value = result.message
    return
  }
  jumpError.value = ''
  jumpValue.value = ''
  if (result.page !== props.page) emit('change', result.page)
}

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
  <nav
    v-if="page > 1 || canNext"
    class="pager flex flex-wrap items-center justify-center gap-1.5 pt-8"
    aria-label="分页"
  >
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

    <form v-if="jumpable && pages > 1" class="pg-jump" @submit.prevent="submitJump">
      <span>跳至</span>
      <input
        v-model="jumpValue"
        class="pg-input"
        type="text"
        inputmode="numeric"
        pattern="[0-9]*"
        maxlength="8"
        autocomplete="off"
        placeholder="页码"
        :aria-label="`跳转到页码，1 至 ${pages}`"
        :aria-invalid="jumpError ? 'true' : undefined"
        @input="jumpError = ''"
      />
      <span>页</span>
      <button type="submit" class="pg pg-go">跳转</button>
    </form>
    <p v-if="jumpError" class="pg-error" role="alert">{{ jumpError }}</p>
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
.pg-jump {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-left: 6px;
  color: var(--dim);
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
}
.pg-input {
  width: 58px;
  height: 38px;
  padding: 0 8px;
  border-radius: var(--r-full);
  border: 1px solid var(--line);
  background: color-mix(in oklch, var(--surface) 80%, transparent);
  color: var(--text);
  text-align: center;
  font-size: 16px;
  font-weight: 700;
  outline: none;
  transition:
    border-color 0.2s var(--ease-out),
    background 0.2s var(--ease-out),
    box-shadow 0.2s var(--ease-out);
}
.pg-input::placeholder {
  color: var(--faint);
  font-size: 12px;
  font-weight: 500;
}
.pg-input:focus {
  border-color: var(--primary);
  background: var(--surface);
  box-shadow: 0 0 0 3px color-mix(in oklch, var(--primary) 18%, transparent);
}
.pg-input[aria-invalid='true'] {
  border-color: var(--err);
}
.pg-go {
  min-width: 52px;
  padding-inline: 12px;
  border-color: var(--primary-line);
  background: var(--primary-soft);
  color: var(--primary-deep);
  font-size: 13px;
}
.pg-error {
  flex-basis: 100%;
  margin: 0;
  text-align: center;
  color: var(--err);
  font-size: 12.5px;
  line-height: 1.4;
}
@media (max-width: 639px) {
  .pg-jump {
    margin-left: 0;
  }
}
</style>
