<script setup lang="ts">
import { computed } from 'vue'
import { Expand, LogOut, Martini, Maximize, Minimize, RefreshCw, Shrink } from 'lucide-vue-next'
import { TAVERN_STATUS_TEXT, type TavernStatus } from '@/lib/tavern'

const props = defineProps<{
  immersive: boolean
  fullscreen: boolean
  status: TavernStatus
}>()

const emit = defineEmits<{
  (event: 'toggle-layout'): void
  (event: 'reload'): void
  (event: 'toggle-fullscreen'): void
  (event: 'exit'): void
}>()

const statusText = computed(() => TAVERN_STATUS_TEXT[props.status])
const busy = computed(() => props.status === 'loading')
</script>

<template>
  <header
    class="tavern-bar float"
    :class="{ 'is-immersive': immersive }"
    data-testid="tavern-toolbar"
  >
    <div class="tavern-bar__brand">
      <span class="tavern-bar__mark" aria-hidden="true"><Martini class="size-[18px]" /></span>
      <div class="tavern-bar__title">
        <h1>酒馆 <span>TAVERN</span></h1>
        <p class="tavern-bar__sub">Personal AI workspace</p>
      </div>
    </div>

    <div class="tavern-bar__tools">
      <span
        class="tavern-status"
        :class="`is-${status}`"
        :title="statusText"
        data-testid="tavern-status"
      >
        <i class="tavern-status__dot" aria-hidden="true"></i>
        <span class="tavern-status__text">{{ statusText }}</span>
      </span>

      <div class="tavern-bar__actions">
        <button
          type="button"
          class="tavern-action"
          :aria-label="immersive ? '退出沉浸模式' : '进入沉浸模式'"
          :title="immersive ? '退出沉浸模式' : '进入沉浸模式'"
          :aria-pressed="immersive"
          data-testid="tavern-toggle-immersive"
          @click="emit('toggle-layout')"
        >
          <Shrink v-if="immersive" class="size-4" />
          <Expand v-else class="size-4" />
          <span class="tavern-action__text">{{ immersive ? '退出沉浸' : '沉浸模式' }}</span>
        </button>

        <button
          type="button"
          class="tavern-action"
          aria-label="重新载入酒馆"
          title="重新载入酒馆"
          :disabled="status === 'unconfigured'"
          data-testid="tavern-reload"
          @click="emit('reload')"
        >
          <RefreshCw class="size-4" :class="{ 'tavern-spin': busy }" />
          <span class="tavern-action__text">刷新</span>
        </button>

        <button
          type="button"
          class="tavern-action"
          :aria-label="fullscreen ? '退出浏览器全屏' : '浏览器全屏'"
          :title="fullscreen ? '退出浏览器全屏' : '浏览器全屏'"
          :aria-pressed="fullscreen"
          data-testid="tavern-toggle-fullscreen"
          @click="emit('toggle-fullscreen')"
        >
          <Minimize v-if="fullscreen" class="size-4" />
          <Maximize v-else class="size-4" />
          <span class="tavern-action__text">{{ fullscreen ? '退出全屏' : '全屏' }}</span>
        </button>

        <button
          type="button"
          class="tavern-action tavern-action--exit"
          aria-label="退出酒馆"
          title="退出酒馆"
          data-testid="tavern-exit"
          @click="emit('exit')"
        >
          <LogOut class="size-4" />
          <span class="tavern-action__text">退出酒馆</span>
        </button>
      </div>
    </div>
  </header>
</template>

<style scoped>
.tavern-bar {
  --bar-ink: var(--color-text);
  --bar-muted: var(--color-text-muted);
  --bar-faint: var(--color-text-subtle);
  --bar-line: var(--color-border);
  --bar-button-bg: color-mix(in oklch, var(--color-surface) 72%, transparent);
  --bar-button-hover: var(--color-primary-soft);
  --bar-button-ink: var(--color-text-muted);

  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  min-height: 54px;
  padding: 8px 10px 8px 12px;
  border-radius: var(--r-l);
  color: var(--bar-ink);
}

.tavern-bar.is-immersive {
  --bar-ink: color-mix(in oklch, var(--color-page) 8%, white);
  --bar-muted: color-mix(in oklch, var(--color-page) 40%, white);
  --bar-faint: color-mix(in oklch, var(--color-page) 58%, white);
  --bar-line: color-mix(in oklch, var(--color-primary) 22%, transparent);
  --bar-button-bg: rgba(255, 255, 255, 0.045);
  --bar-button-hover: color-mix(in oklch, var(--color-primary) 26%, transparent);
  --bar-button-ink: color-mix(in oklch, var(--color-page) 22%, white);

  border-color: color-mix(in oklch, var(--color-primary) 20%, transparent);
  background: color-mix(in oklch, var(--color-page) 16%, #070912);
  box-shadow:
    0 12px 34px rgba(0, 0, 0, 0.28),
    inset 0 1px 0 rgba(255, 255, 255, 0.05);
}

.tavern-bar__brand {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 10px;
}

.tavern-bar__mark {
  display: grid;
  flex: none;
  width: 36px;
  height: 36px;
  place-items: center;
  border: 1px solid color-mix(in oklch, var(--color-primary) 38%, transparent);
  border-radius: 12px;
  color: color-mix(in oklch, var(--color-on-primary) 78%, white);
  background: linear-gradient(135deg, var(--color-primary), var(--color-accent));
  box-shadow:
    0 4px 14px color-mix(in oklch, var(--color-primary) 24%, transparent),
    inset 0 1px 0 rgba(255, 255, 255, 0.35);
}

.tavern-bar__title {
  min-width: 0;
}

.tavern-bar__title h1 {
  display: flex;
  align-items: baseline;
  gap: 7px;
  font-size: 15px;
  font-weight: 800;
  line-height: 1.25;
  letter-spacing: 0.02em;
  white-space: nowrap;
}

.tavern-bar__title h1 span {
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.22em;
  color: var(--bar-faint);
}

.tavern-bar__sub {
  overflow: hidden;
  margin-top: 1px;
  color: var(--bar-faint);
  font-size: 10px;
  letter-spacing: 0.12em;
  text-overflow: ellipsis;
  text-transform: uppercase;
  white-space: nowrap;
}

.tavern-bar__tools {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 8px;
}

.tavern-status {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding-inline: 10px;
  border: 1px solid var(--bar-line);
  border-radius: 999px;
  color: var(--bar-muted);
  background: var(--bar-button-bg);
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: 0.03em;
  white-space: nowrap;
}

.tavern-status__dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--bar-faint);
}

.tavern-status.is-loading .tavern-status__dot {
  background: var(--color-primary);
  box-shadow: 0 0 0 0 color-mix(in oklch, var(--color-primary) 46%, transparent);
  animation: tavern-pulse 1.6s var(--ease-out) infinite;
}
.tavern-status.is-loaded .tavern-status__dot {
  background: var(--ok);
  box-shadow: 0 0 8px color-mix(in oklch, var(--ok) 62%, transparent);
}
.tavern-status.is-slow .tavern-status__dot {
  background: var(--warn);
}
.tavern-status.is-error .tavern-status__dot {
  background: var(--err);
}
.tavern-status.is-unconfigured .tavern-status__dot {
  background: var(--color-text-subtle);
}

.tavern-bar__actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 5px;
}

.tavern-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: var(--touch-target);
  height: var(--touch-target);
  padding-inline: 12px;
  border: 1px solid var(--bar-line);
  border-radius: var(--radius-control);
  color: var(--bar-button-ink);
  background: var(--bar-button-bg);
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  transition:
    transform var(--dur-fast) var(--ease),
    background var(--dur-fast) var(--ease-out),
    border-color var(--dur-fast) var(--ease-out),
    color var(--dur-fast) var(--ease-out);
}

.tavern-action:hover:not(:disabled) {
  transform: translateY(-1px);
  border-color: color-mix(in oklch, var(--color-primary) 52%, transparent);
  color: var(--color-primary);
  background: var(--bar-button-hover);
}

.tavern-bar.is-immersive .tavern-action:hover:not(:disabled) {
  color: color-mix(in oklch, var(--color-primary) 50%, white);
}

.tavern-action:active:not(:disabled) {
  transform: scale(0.97);
}

.tavern-action--exit {
  margin-left: 3px;
  color: color-mix(in oklch, var(--color-primary) 42%, var(--bar-button-ink));
}

.tavern-action:disabled {
  opacity: 0.38;
  cursor: not-allowed;
}

.tavern-spin {
  animation: tavern-spin 0.9s linear infinite;
}

@keyframes tavern-spin {
  to {
    transform: rotate(360deg);
  }
}

@keyframes tavern-pulse {
  70% {
    box-shadow: 0 0 0 7px transparent;
  }
  100% {
    box-shadow: 0 0 0 0 transparent;
  }
}

@media (prefers-reduced-motion: reduce) {
  .tavern-status.is-loading .tavern-status__dot,
  .tavern-spin {
    animation: none;
  }
}

@media (max-width: 760px) {
  .tavern-bar {
    gap: 8px;
    padding: 7px 8px 7px 10px;
  }
  .tavern-bar__sub {
    display: none;
  }
  .tavern-action {
    width: var(--touch-target);
    padding: 0;
  }
  .tavern-action__text {
    display: none;
  }
}

@media (max-width: 430px) {
  .tavern-bar__mark {
    width: 32px;
    height: 32px;
    border-radius: 10px;
  }
  .tavern-bar__title h1 {
    font-size: 14px;
  }
  .tavern-bar__title h1 span {
    display: none;
  }
  .tavern-status {
    padding-inline: 8px;
  }
  .tavern-status__text {
    display: none;
  }
  .tavern-status {
    width: 28px;
    justify-content: center;
    padding: 0;
  }
}
@media (max-width: 365px) {
  .tavern-bar__mark { display: none }
  .tavern-bar__actions { gap: 2px }
}
</style>
