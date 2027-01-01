<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ChevronDown, List, X } from 'lucide-vue-next'
import type { TocItem } from './markdown'

const props = defineProps<{ items: TocItem[]; activeId: string; progress: number; compact?: boolean }>()
const current = computed(() => props.items.find(item => item.id === props.activeId) || props.items[0])
const base = computed(() => props.items.reduce((min, item) => Math.min(min, item.level), 3))
const panel = ref<HTMLElement>()
const list = ref<HTMLElement>()

// 仅滚动目录本身，避免用 scrollIntoView 把正文带走。
function followChapter() {
  const nav = list.value
  const item = nav?.querySelector<HTMLElement>('[aria-current="location"]')
  if (!nav || !item || !nav.clientHeight) return
  const y = item.offsetTop
  if (y < nav.scrollTop || y + item.offsetHeight > nav.scrollTop + nav.clientHeight) {
    nav.scrollTop = Math.max(0, y - (nav.clientHeight - item.offsetHeight) / 2)
  }
}
function show() {
  if (panel.value instanceof HTMLDialogElement) {
    panel.value.showModal()
    followChapter()
  }
}
function close() {
  if (panel.value instanceof HTMLDialogElement && panel.value.open) panel.value.close()
}
watch(() => props.activeId, followChapter, { flush: 'post' })
onMounted(followChapter)
onBeforeUnmount(close)
</script>

<template>
  <button v-if="compact" class="toc-trigger" type="button" aria-haspopup="dialog" aria-label="打开目录" @click="show">
    <List class="size-[18px]" />
    <span class="truncate">{{ current?.text || '文章目录' }}</span>
    <span class="toc-progress">{{ progress }}%</span>
    <ChevronDown class="size-4" />
  </button>
  <component
    :is="compact ? 'dialog' : 'section'"
    ref="panel"
    class="toc-card card"
    aria-label="文章目录"
    @click.self="close"
  >
    <div class="toc-content">
      <header>
        <List class="size-[18px] text-primary" />
        <h2>文章目录</h2>
        <span class="toc-progress">已读 {{ progress }}%</span>
        <button v-if="compact" class="ico" type="button" aria-label="关闭目录" @click="close"><X class="size-5" /></button>
      </header>
      <nav ref="list" class="toc" aria-label="文章章节">
        <a
          v-for="item in items" :key="item.id" :href="'#' + item.id"
          class="toc-item"
          :style="{ '--depth': item.level - base }"
          :aria-current="item.id === current?.id ? 'location' : undefined"
          @click="close"
        >{{ item.text }}</a>
      </nav>
    </div>
  </component>
</template>

<style scoped>
.toc-trigger, .toc-content header {
  display: flex;
  align-items: center;
  gap: 9px;
}
.toc-trigger {
  position: sticky;
  top: var(--post-top);
  z-index: 5;
  width: 100%;
  margin: 20px 0;
  height: 44px;
  padding: 0 12px;
  text-align: left;
  color: var(--color-primary);
  font-size: 14px;
  font-weight: 600;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-input);
  box-shadow: var(--sh-card);
}
.toc-trigger svg { flex-shrink: 0; }
.toc-progress {
  color: var(--color-primary);
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
  margin-left: auto;
  white-space: nowrap;
  font-weight: 600;
}
.toc-card { background: var(--color-surface); color: var(--color-text); }
.toc-content { padding: 20px; }
section.toc-card .toc-content {
  display: flex;
  flex-direction: column;
  max-height: calc(100dvh - var(--post-top) - 20px);
}
.toc-content header { flex: none; margin-bottom: 14px; }
.toc-content h2 {
  font-size: 18px;
  font-weight: 700;
  background: linear-gradient(-2deg, transparent 8%, var(--pencil) 9% 25%, transparent 26%);
}
.toc {
  position: relative;
  min-height: 0;
  overflow-y: auto;
}
.toc-item {
  position: relative;
  display: block;
  padding: 8px 10px 8px calc(14px + var(--depth) * 16px);
  font-size: 14px;
  line-height: 1.5;
  color: var(--color-text-muted);
  overflow-wrap: anywhere;
}
.toc-item::before {
  content: '';
  position: absolute;
  inset: 0 auto 0 0;
  width: 2px;
  background: var(--color-border);
}
.toc-item:hover { color: var(--color-primary); }
.toc-item[aria-current] {
  color: var(--color-primary);
  font-weight: 650;
  background: var(--color-primary-soft);
  border-radius: 0 var(--radius-tag) var(--radius-tag) 0;
}
.toc-item[aria-current]::before { width: 3px; background: currentColor; }
dialog.toc-card {
  position: fixed;
  inset: auto 0 0;
  margin: auto;
  width: min(100%, 620px);
  max-width: 100%;
  max-height: 78dvh;
  padding: 0;
  border-radius: var(--radius-panel-lg) var(--radius-panel-lg) 0 0;
}
dialog.toc-card::backdrop { background: rgb(12 14 28 / 42%); }
dialog .toc-content { padding: 14px 20px max(24px, env(safe-area-inset-bottom)); }
dialog .toc { max-height: 56dvh; overscroll-behavior: contain; }
dialog .toc-item { padding-block: 12px; font-size: 15px; }
:global(html:has(dialog.toc-card[open])) { overflow: hidden; }
</style>
