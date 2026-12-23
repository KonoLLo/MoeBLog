<script setup lang="ts">
import { toasts } from '@/lib/toast'
</script>

<template>
  <div class="fixed bottom-7 left-1/2 z-[120] flex -translate-x-1/2 flex-col items-center gap-2 pointer-events-none">
    <TransitionGroup name="toast">
      <div
        v-for="t in toasts"
        :key="t.id"
        class="flex items-center gap-2 rounded-[var(--r-s)] px-4 py-2.5 text-[13.5px] font-semibold shadow-3 backdrop-blur-xl"
        :class="{
          'bg-text/92 text-surface': t.kind === 'info',
          'bg-ok text-[var(--on-status)]': t.kind === 'ok',
          'bg-err text-[var(--on-status)]': t.kind === 'err',
        }"
      >
        <span
          class="size-1.5 rounded-[var(--r-s)]"
          :class="t.kind === 'info' ? 'bg-primary' : 'bg-white/90'"
        ></span>
        {{ t.text }}
      </div>
    </TransitionGroup>
  </div>
</template>

<style scoped>
.toast-enter-active {
  transition: opacity var(--dur-normal) var(--ease-out), transform var(--dur-normal) var(--ease-out);
}
.toast-leave-active {
  transition: opacity var(--dur-fast) var(--ease-out), transform var(--dur-fast) var(--ease-out);
}
.toast-enter-from {
  opacity: 0;
  transform: translateY(8px) scale(0.98);
}
.toast-leave-to {
  opacity: 0;
  transform: translateY(-4px) scale(0.99);
}
</style>
