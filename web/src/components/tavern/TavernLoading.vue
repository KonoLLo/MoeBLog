<script setup lang="ts">
import { Martini } from 'lucide-vue-next'
</script>

<template>
  <div class="tavern-loading" role="status" aria-live="polite" data-testid="tavern-loading">
    <div class="tavern-loading__orb" aria-hidden="true">
      <span class="tavern-loading__ring tavern-loading__ring--outer"></span>
      <span class="tavern-loading__ring tavern-loading__ring--inner"></span>
      <span class="tavern-loading__core"><Martini class="size-5" /></span>
    </div>

    <div class="tavern-loading__copy">
      <strong>正在连接酒馆</strong>
      <p>正在载入你的私人空间…</p>
    </div>

    <span class="tavern-loading__track" aria-hidden="true"><i></i></span>
  </div>
</template>

<style scoped>
.tavern-loading {
  position: absolute;
  z-index: 2;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 18px;
  padding: 32px 24px;
  text-align: center;
  color: color-mix(in oklch, var(--color-page) 12%, white);
  background:
    radial-gradient(circle at 20% 18%, color-mix(in oklch, var(--color-primary) 24%, transparent), transparent 34%),
    radial-gradient(circle at 82% 78%, color-mix(in oklch, var(--color-accent) 20%, transparent), transparent 36%),
    radial-gradient(circle at 50% 46%, color-mix(in oklch, var(--color-primary) 9%, transparent), transparent 54%),
    #080a12;
}

/* 低对比度星点，只在深色舞台上做质感，不参与信息表达 */
.tavern-loading::before {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  background-image:
    radial-gradient(circle, rgba(255, 255, 255, 0.42) 0.8px, transparent 1px),
    radial-gradient(circle, color-mix(in oklch, var(--color-primary) 45%, transparent) 1px, transparent 1.3px);
  background-position: 0 0, 14px 18px;
  background-size: 34px 34px, 52px 52px;
  opacity: 0.28;
}

.tavern-loading__orb {
  position: relative;
  display: grid;
  width: 104px;
  height: 104px;
  place-items: center;
}

.tavern-loading__ring {
  position: absolute;
  border-radius: 50%;
}

.tavern-loading__ring--outer {
  inset: 0;
  border: 1px solid color-mix(in oklch, var(--color-primary) 46%, transparent);
  border-block-color: color-mix(in oklch, var(--color-accent) 70%, transparent);
  animation: tavern-orbit 3.2s linear infinite;
}

.tavern-loading__ring--inner {
  inset: 13px;
  border: 1px dashed color-mix(in oklch, var(--color-accent) 40%, transparent);
  animation: tavern-orbit 5.4s linear infinite reverse;
}

.tavern-loading__core {
  display: grid;
  width: 52px;
  height: 52px;
  place-items: center;
  border: 1px solid color-mix(in oklch, var(--color-primary) 65%, transparent);
  border-radius: 18px;
  color: color-mix(in oklch, var(--color-on-primary) 70%, white);
  background: linear-gradient(135deg, color-mix(in oklch, var(--color-primary) 82%, #0a0c15), color-mix(in oklch, var(--color-accent) 52%, #0a0c15));
  box-shadow:
    0 0 26px color-mix(in oklch, var(--color-primary) 36%, transparent),
    inset 0 1px 0 rgba(255, 255, 255, 0.24);
}

.tavern-loading__copy strong {
  display: block;
  font-size: 16px;
  font-weight: 800;
  letter-spacing: 0.08em;
}

.tavern-loading__copy p {
  margin-top: 6px;
  font-size: 13px;
  letter-spacing: 0.04em;
  color: color-mix(in oklch, var(--color-page) 38%, white);
}

.tavern-loading__track {
  position: relative;
  width: min(190px, 52%);
  height: 2px;
  overflow: hidden;
  border-radius: 99px;
  background: rgba(255, 255, 255, 0.1);
}

.tavern-loading__track i {
  position: absolute;
  inset-block: 0;
  left: -38%;
  width: 38%;
  border-radius: inherit;
  background: linear-gradient(90deg, transparent, var(--color-primary), var(--color-accent), transparent);
  animation: tavern-scan 1.7s var(--ease-out) infinite;
}

@keyframes tavern-orbit {
  to {
    transform: rotate(360deg);
  }
}

@keyframes tavern-scan {
  to {
    left: 100%;
  }
}

@media (prefers-reduced-motion: reduce) {
  .tavern-loading__ring,
  .tavern-loading__track i {
    animation: none;
  }
  .tavern-loading__track i {
    left: 0;
    width: 100%;
    opacity: 0.55;
  }
}
</style>
