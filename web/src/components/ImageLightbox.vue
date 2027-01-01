<script setup lang="ts">
import { computed, nextTick, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { ChevronLeft, ChevronRight, X } from 'lucide-vue-next'
import { fmtDate, fmtSize } from '@/lib/format'

interface PreviewImage {
  name: string
  url: string
  size?: number | null
  created_at?: number | null
}

const props = defineProps<{ images: PreviewImage[] }>()
const idx = defineModel<number>({ required: true })
const preview = computed(() => idx.value >= 0 ? props.images[idx.value] ?? null : null)
const dialog = ref<HTMLElement>()
const closeButton = ref<HTMLButtonElement>()
let previousFocus: HTMLElement | null = null
watch(() => !!preview.value, async open => {
  if (open) {
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    await nextTick()
    if (preview.value) closeButton.value?.focus()
  } else {
    previousFocus?.focus()
    previousFocus = null
  }
})

function step(d: number) {
  const n = props.images.length
  if (!n || !preview.value) return
  idx.value = (idx.value + d + n) % n
}

function onKey(e: KeyboardEvent) {
  if (!preview.value) return
  if (e.key === 'Escape' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault()
    if (e.key === 'Escape') idx.value = -1
    else step(e.key === 'ArrowLeft' ? -1 : 1)
  } else if (e.key === 'Tab') {
    const buttons = Array.from(dialog.value?.querySelectorAll('button') ?? []).filter(b => b.getClientRects().length)
    if (!buttons.length) return
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
    if (current < 0 || (e.shiftKey ? current === 0 : current === buttons.length - 1)) {
      e.preventDefault()
      buttons[e.shiftKey ? buttons.length - 1 : 0]?.focus()
    }
  }
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  previousFocus?.focus()
})
</script>

<template>
  <!-- 大图预览：顶栏、中间图、底栏三段分开，图片永远不会被按钮和信息压住 -->
  <Teleport to="body">
    <Transition name="ui-layer">
      <div v-if="preview" ref="dialog" role="dialog" aria-modal="true" :aria-label="preview.name" class="lightbox fixed inset-0 z-[80] flex flex-col bg-black/88 backdrop-blur-sm">
        <div class="flex shrink-0 items-center gap-3 px-4 py-3 text-white sm:px-6">
          <b class="min-w-0 flex-1 truncate text-[14.5px]">{{ preview.name }}</b>
          <span class="num shrink-0 text-[12.5px] text-white/60">{{ idx + 1 }} / {{ images.length }}</span>
          <button ref="closeButton" class="lb-btn" @click="idx = -1"><X class="size-4" />关闭</button>
        </div>

        <div
          class="relative flex min-h-0 flex-1 items-center justify-center px-3 sm:px-16"
          @click.self="idx = -1"
        >
          <button
            class="lb-arrow left-4 hidden sm:grid"
            aria-label="上一张"
            @click="step(-1)"
          >
            <ChevronLeft class="size-5" />
          </button>
          <img
            :src="preview.url"
            :alt="preview.name"
            referrerpolicy="no-referrer"
            class="max-h-full max-w-full rounded-[var(--radius-image)] object-contain"
          />
          <button
            class="lb-arrow right-4 hidden sm:grid"
            aria-label="下一张"
            @click="step(1)"
          >
            <ChevronRight class="size-5" />
          </button>
        </div>

        <div class="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-[12.5px] text-white/70 sm:px-6">
          <span v-if="preview.name">{{ preview.name }}</span>
          <span v-if="preview.size">{{ fmtSize(preview.size) }}</span>
          <span v-if="preview.created_at">{{ fmtDate(preview.created_at) }}</span>
          <span class="ml-auto flex items-center gap-2 sm:hidden">
            <button class="lb-btn" aria-label="上一张" @click="step(-1)"><ChevronLeft class="size-4" /></button>
            <button class="lb-btn" aria-label="下一张" @click="step(1)"><ChevronRight class="size-4" /></button>
          </span>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.lightbox {
  padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
}
.lightbox > div:last-child > span:first-child {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.lb-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 44px;
  min-width: 44px;
  justify-content: center;
  padding-inline: 12px;
  border-radius: var(--radius-control);
  border: 1px solid rgba(255, 255, 255, 0.22);
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  transition: background var(--dur-fast) var(--ease-out);
}
.lb-btn:hover {
  background: rgba(255, 255, 255, 0.22);
}

.lb-arrow {
  position: absolute;
  top: 50%;
  translate: 0 -50%;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: var(--radius-control);
  border: 1px solid rgba(255, 255, 255, 0.22);
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
  transition: background var(--dur-fast) var(--ease-out);
}
.lb-arrow:hover {
  background: rgba(255, 255, 255, 0.24);
}
</style>
