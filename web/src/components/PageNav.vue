<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { ChevronLeft, ChevronRight, Pencil } from 'lucide-vue-next'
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
const showJump = computed(() => !!props.jumpable && props.pages > 1)
const editing = ref(false)
const jumpValue = ref('')
const jumpError = ref('')
const jumpInput = ref<HTMLInputElement | null>(null)
const pageButton = ref<HTMLButtonElement | null>(null)

function resetJump() {
  editing.value = false
  jumpValue.value = ''
  jumpError.value = ''
}

watch([() => props.page, () => props.pages, () => props.jumpable], resetJump)

function openJump() {
  if (!showJump.value) return
  editing.value = true
  jumpValue.value = String(props.page)
  jumpError.value = ''
  nextTick(() => {
    jumpInput.value?.focus()
    jumpInput.value?.select()
  })
}

function cancelJump() {
  if (!editing.value) return
  resetJump()
  nextTick(() => pageButton.value?.focus())
}

function finishJump(mode: 'enter' | 'blur') {
  if (!editing.value) return
  const result = parsePageJump(jumpValue.value, props.pages)
  if (!result.ok) {
    jumpError.value = result.message
    if (mode === 'enter') {
      nextTick(() => {
        jumpInput.value?.focus()
        jumpInput.value?.select()
      })
    } else {
      editing.value = false
      jumpValue.value = ''
    }
    return
  }
  editing.value = false
  jumpValue.value = ''
  jumpError.value = ''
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
    :class="{ 'pager--jump': showJump }"
    aria-label="分页"
  >
    <template v-if="showJump">
      <button
        class="pg pg-step"
        :disabled="page <= 1"
        aria-label="上一页"
        @click="emit('change', page - 1)"
      >
        <ChevronLeft class="size-4" />
      </button>
      <form class="pg-jump" @submit.prevent="finishJump('enter')">
        <button
          v-if="!editing"
          ref="pageButton"
          type="button"
          class="pg-page"
          :aria-label="`当前第 ${page} 页，共 ${pages} 页，点击输入页码跳转`"
          @click="openJump"
        >
          <span class="pg-current">{{ page }}</span>
          <span class="pg-sep" aria-hidden="true">/</span>
          <span class="pg-total">{{ pages }}</span>
          <Pencil class="pg-pencil size-3" aria-hidden="true" />
        </button>
        <span v-else class="pg-editor" :class="{ 'has-error': !!jumpError }">
          <input
            ref="jumpInput"
            v-model="jumpValue"
            class="pg-inline"
            type="text"
            inputmode="numeric"
            maxlength="8"
            autocomplete="off"
            enterkeyhint="go"
            placeholder="页码"
            :aria-label="`输入页码，1 至 ${pages}，回车跳转，Esc 取消`"
            :aria-invalid="jumpError ? 'true' : undefined"
            @input="jumpError = ''"
            @keydown.enter.prevent="finishJump('enter')"
            @keydown.esc.prevent.stop="cancelJump"
            @blur="finishJump('blur')"
          />
          <span class="pg-sep" aria-hidden="true">/</span>
          <span class="pg-total">{{ pages }}</span>
        </span>
      </form>
      <button
        class="pg pg-step"
        :disabled="page >= pages"
        aria-label="下一页"
        @click="emit('change', page + 1)"
      >
        <ChevronRight class="size-4" />
      </button>
      <p v-if="jumpError" class="pg-error" role="alert">{{ jumpError }}</p>
    </template>
    <template v-else>
      <button v-if="page > 1" class="pg" aria-label="上一页" @click="emit('change', page - 1)">
        <ChevronLeft class="size-4" />
      </button>
      <span v-else class="pg dis"><ChevronLeft class="size-4" /></span>

      <template v-if="pages > 1">
        <template v-for="(n, i) in nums" :key="`${n}-${i}`">
          <span v-if="n === '...'" class="px-1.5 text-faint">…</span>
          <button v-else class="pg" :aria-current="n === page ? 'page' : undefined" :class="{ on: n === page }" @click="emit('change', n)">{{ n }}</button>
        </template>
      </template>
      <span v-else class="px-2 text-[13.5px] font-semibold text-dim">第 {{ page }} 页</span>

      <button v-if="canNext" class="pg" aria-label="下一页" @click="emit('change', page + 1)">
        <ChevronRight class="size-4" />
      </button>
      <span v-else class="pg dis"><ChevronRight class="size-4" /></span>
    </template>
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
}
.pg.dis {
  opacity: 0.4;
  pointer-events: none;
}
.pager--jump {
  gap: 10px;
}
.pg-step {
  width: 44px;
  min-width: 44px;
  height: 44px;
  padding: 0;
}
.pg-step:disabled {
  opacity: 0.38;
  pointer-events: none;
}
.pg-jump {
  display: flex;
  align-items: center;
  justify-content: center;
}
.pg-page {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 112px;
  height: 44px;
  padding: 0 14px 0 7px;
  border-radius: var(--radius-control);
  border: 1px solid var(--line);
  background: color-mix(in oklch, var(--surface) 80%, transparent);
  color: var(--dim);
  transition: all 0.2s var(--ease-out);
}
.pg-page:hover {
  border-color: var(--primary-line);
  background: var(--primary-soft);
  transform: translateY(-1px);
}
.pg-page:active {
  transform: scale(0.98);
}
.pg-current {
  display: grid;
  place-items: center;
  min-width: 30px;
  height: 30px;
  padding: 0 7px;
  border-radius: var(--radius-control);
  background: var(--primary);
  color: var(--on-primary);
  font-size: 14px;
  font-weight: 800;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}
.pg-sep {
  color: var(--faint);
  font-size: 13px;
  font-weight: 600;
}
.pg-total {
  color: var(--dim);
  font-size: 13px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.pg-pencil {
  color: var(--faint);
  transition: color 0.2s var(--ease-out);
}
.pg-page:hover .pg-pencil {
  color: var(--primary-deep);
}
.pg-editor {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 112px;
  height: 44px;
  padding: 0 16px 0 5px;
  border-radius: var(--radius-control);
  border: 1px solid var(--primary);
  background: var(--surface);
  box-shadow: 0 0 0 3px color-mix(in oklch, var(--primary) 18%, transparent);
  transition:
    border-color 0.2s var(--ease-out),
    box-shadow 0.2s var(--ease-out);
}
.pg-editor.has-error {
  border-color: var(--err);
  box-shadow: 0 0 0 3px color-mix(in oklch, var(--err) 15%, transparent);
}
.pg-editor.has-error .pg-total {
  color: var(--err);
}
.pg-inline {
  width: 46px;
  height: 36px;
  padding: 0 4px;
  border: 1px solid transparent;
  border-radius: var(--radius-control);
  background: var(--primary-soft);
  color: var(--primary-deep);
  text-align: center;
  font-size: 16px;
  font-weight: 800;
  line-height: 1;
  outline: none;
  font-variant-numeric: tabular-nums;
  caret-color: var(--primary);
}
.pg-inline::placeholder {
  color: var(--faint);
  font-size: 12px;
  font-weight: 500;
}
.pg-inline:focus {
  border-color: var(--primary-line);
}
.pg-editor.has-error .pg-inline {
  border-color: var(--err);
  background: color-mix(in oklch, var(--err) 10%, var(--surface));
  color: var(--text);
}
.pg-page:focus-visible,
.pg-step:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 2px;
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
  .pager--jump {
    gap: 8px;
  }
  .pg-page,
  .pg-editor {
    min-width: 108px;
  }
}
</style>
