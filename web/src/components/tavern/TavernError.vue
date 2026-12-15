<script setup lang="ts">
import { RotateCw, Settings2, TriangleAlert } from 'lucide-vue-next'

defineProps<{
  kind: 'config' | 'load'
}>()

const emit = defineEmits<{
  (event: 'retry'): void
}>()
</script>

<template>
  <div class="tavern-error" :class="`is-${kind}`" role="alert" data-testid="tavern-error">
    <span class="tavern-error__glyph" aria-hidden="true">
      <Settings2 v-if="kind === 'config'" class="size-6" />
      <TriangleAlert v-else class="size-6" />
    </span>

    <template v-if="kind === 'config'">
      <h2>还没有连接酒馆</h2>
      <p>
        在构建环境中配置 <code>VITE_TAVERN_URL</code>，填入自托管 SillyTavern 的 HTTPS 地址；留空时不显示酒馆入口。
      </p>
      <pre><code>VITE_TAVERN_URL=https://tavern.example.com/</code></pre>
      <p class="tavern-error__hint">只允许 https，本地开发可用 localhost。这里只放公开地址，不要写密码或 Token。</p>
    </template>

    <template v-else>
      <h2>暂时无法载入酒馆</h2>
      <p>没有收到正常的载入事件。请确认酒馆服务器在线、反向代理允许本站嵌入，或稍后再试。</p>
      <button type="button" class="tavern-error__retry" @click="emit('retry')">
        <RotateCw class="size-4" />
        重新连接
      </button>
    </template>
  </div>
</template>

<style scoped>
.tavern-error {
  position: absolute;
  z-index: 2;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 36px 28px;
  overflow-y: auto;
  text-align: center;
  color: color-mix(in oklch, var(--color-page) 12%, white);
  background:
    radial-gradient(circle at 50% 34%, color-mix(in oklch, var(--color-primary) 17%, transparent), transparent 42%),
    radial-gradient(circle at 76% 82%, color-mix(in oklch, var(--color-accent) 12%, transparent), transparent 38%),
    #080a12;
}

.tavern-error__glyph {
  display: grid;
  width: 56px;
  height: 56px;
  place-items: center;
  border: 1px solid color-mix(in oklch, var(--color-primary) 40%, transparent);
  border-radius: 18px;
  color: color-mix(in oklch, var(--color-primary) 78%, white);
  background: color-mix(in oklch, var(--color-primary) 12%, #0b0d17);
  box-shadow: 0 0 30px color-mix(in oklch, var(--color-primary) 18%, transparent);
}

.tavern-error h2 {
  margin: 2px 0 0;
  font-size: 18px;
  font-weight: 800;
  letter-spacing: 0.03em;
}

.tavern-error p {
  max-width: 500px;
  margin: 0;
  font-size: 13.5px;
  line-height: 1.75;
  color: color-mix(in oklch, var(--color-page) 42%, white);
}

.tavern-error code {
  padding: 0.1em 0.35em;
  border-radius: 5px;
  background: rgba(255, 255, 255, 0.08);
  color: color-mix(in oklch, var(--color-primary) 45%, white);
  font-family: var(--font-code);
  font-size: 0.9em;
}

.tavern-error pre {
  max-width: min(520px, 100%);
  margin: 2px 0;
  padding: 11px 16px;
  overflow-x: auto;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: var(--radius-control);
  background: rgba(255, 255, 255, 0.045);
  text-align: left;
}

.tavern-error pre code {
  padding: 0;
  background: none;
  color: color-mix(in oklch, var(--color-page) 20%, white);
  font-size: 12.5px;
}

.tavern-error .tavern-error__hint {
  font-size: 12px;
  color: color-mix(in oklch, var(--color-page) 55%, white);
}

.tavern-error__retry {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: 42px;
  margin-top: 8px;
  padding-inline: 18px;
  border: 1px solid color-mix(in oklch, var(--color-primary) 55%, transparent);
  border-radius: 999px;
  color: color-mix(in oklch, var(--color-on-primary) 72%, white);
  background: linear-gradient(135deg, color-mix(in oklch, var(--color-primary) 78%, #0b0d17), color-mix(in oklch, var(--color-accent) 46%, #0b0d17));
  font: inherit;
  font-size: 13.5px;
  font-weight: 700;
  cursor: pointer;
  transition:
    transform var(--dur-fast) var(--ease),
    filter var(--dur-fast) var(--ease-out);
}

.tavern-error__retry:hover {
  transform: translateY(-1px);
  filter: brightness(1.08);
}

.tavern-error__retry:active {
  transform: scale(0.98);
}

@media (max-width: 520px) {
  .tavern-error {
    gap: 10px;
    padding: 28px 18px;
  }
  .tavern-error h2 {
    font-size: 16.5px;
  }
  .tavern-error p {
    font-size: 13px;
  }
}
</style>
