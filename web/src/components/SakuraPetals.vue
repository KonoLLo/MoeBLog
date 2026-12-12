<script setup lang="ts">
import { prefs } from '@/lib/prefs'

// 位置和节奏错开，避免看起来像复制粘贴的一排
const petals = Array.from({ length: 14 }, (_, i) => ({
  id: i,
  left: (i * 7.3 + 3) % 100,
  size: 11 + (i % 4) * 3,
  dur: 13 + (i % 5) * 3,
  delay: -(i * 2.3),
  drift: (i % 2 ? 1 : -1) * (24 + (i % 3) * 16),
}))
</script>

<template>
  <div v-if="prefs.petals" class="pointer-events-none fixed inset-0 z-0 overflow-hidden" aria-hidden="true">
    <span
      v-for="p in petals"
      :key="p.id"
      class="petal"
      :style="{
        left: p.left + '%',
        width: p.size + 'px',
        height: p.size * 0.74 + 'px',
        animationDuration: p.dur + 's',
        animationDelay: p.delay + 's',
        '--drift': p.drift + 'px',
      }"
    ></span>
  </div>
</template>

<style scoped>
.petal {
  position: absolute;
  top: -32px;
  border-radius: 62% 0 62% 0;
  background: linear-gradient(135deg, oklch(86% 0.1 345), oklch(74% 0.16 350));
  box-shadow: 0 1px 4px oklch(60% 0.16 350 / 0.28);
  opacity: 0.72;
  animation: fall linear infinite;
}

@keyframes fall {
  to {
    transform: translate(var(--drift), 106vh) rotate(540deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .petal {
    display: none;
  }
}
</style>
