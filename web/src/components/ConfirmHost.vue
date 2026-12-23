<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { answerConfirm, confirmState } from '@/lib/confirm'

const okBtn = ref<HTMLButtonElement>()

// 打开即把焦点放到确认钮，回车就是确认、Esc 取消
watch(
  () => confirmState.value?.open,
  (open) => {
    if (open) nextTick(() => okBtn.value?.focus())
  },
)

function onKey(e: KeyboardEvent) {
  if (!confirmState.value) return
  if (e.key === 'Escape') {
    e.preventDefault()
    answerConfirm(false)
  } else if (e.key === 'Enter') {
    e.preventDefault()
    answerConfirm(true)
  }
}
</script>

<template>
  <Teleport to="body">
    <Transition name="ui-layer" appear>
      <div
        v-if="confirmState"
        class="fixed inset-0 z-[130] grid place-items-center bg-black/35 p-5 backdrop-blur-[2px]"
        role="dialog"
        aria-modal="true"
        :aria-label="confirmState.title"
        @keydown="onKey"
        @click.self="answerConfirm(false)"
      >
        <div class="ui-layer-panel card w-[min(92vw,420px)] p-6">
          <h3 class="text-[17px] font-bold leading-[24px] text-text">{{ confirmState.title }}</h3>
          <p v-if="confirmState.text" class="mt-2 text-[14px] leading-[22px] text-dim">
            {{ confirmState.text }}
          </p>

          <div class="mt-6 flex items-center justify-end gap-2">
            <button class="btn btn-ghost btn-sm" @click="answerConfirm(false)">
              {{ confirmState.cancelText }}
            </button>
            <button
              ref="okBtn"
              class="btn btn-sm"
              :class="confirmState.danger ? 'bg-err text-[var(--on-status)]' : ''"
              @click="answerConfirm(true)"
            >
              {{ confirmState.okText }}
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
