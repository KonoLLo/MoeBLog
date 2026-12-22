<script setup lang="ts">
import { prefs } from '@/lib/prefs'
import { useAmbientPolicy } from '@/lib/ambientPolicy'
const { reduced, saveData, visible } = useAmbientPolicy()

/**
 * 樱花飘落：可选的氛围装饰（设计案 3.5）。
 * 默认就压低数量、速度和幅度，不抢内容；阅读器和后台由 reader.css / admin.css 直接关掉。
 */
const petals = Array.from({ length: 8 }, (_, i) => ({
  id: i,
  left: (i * 12.7 + 5) % 100,
  size: 10 + (i % 3) * 3,
  dur: 18 + (i % 4) * 4,
  delay: -(i * 3.1),
  drift: (i % 2 ? 1 : -1) * (16 + (i % 3) * 12),
}))
</script>

<template>
  <div v-if="prefs.petals && !reduced && !saveData && visible" class="petals-layer pointer-events-none fixed inset-0 z-0 overflow-hidden" aria-hidden="true">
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
/* 桌面 144Hz 实测开/关读数一致，这条是给弱机和手机兜底：装饰层不参与全站重排 */
.petals-layer {
  contain: layout paint style;
}

.petal {
  position: absolute;
  top: -32px;
  border-radius: 62% 0 62% 0;
  /* 颜色跟着主题走，换色相时不会留一片与主色无关的粉 */
  background: linear-gradient(135deg, color-mix(in oklch, var(--primary) 35%, white), var(--color-primary));
  opacity: 0.42;
  animation: fall linear infinite;
  will-change: transform;
}

@keyframes fall {
  to {
    transform: translate(var(--drift), 106vh) rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .petal {
    display: none;
  }
}
</style>
