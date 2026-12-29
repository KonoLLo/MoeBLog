<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, useId } from 'vue'
import { X } from 'lucide-vue-next'

const props = withDefaults(
  defineProps<{
    title: string
    description?: string
    size?: 'md' | 'sm'
    busy?: boolean
    closable?: boolean
    closeLabel?: string
  }>(),
  {
    size: 'md',
    busy: false,
    closable: true,
    closeLabel: '关闭弹窗',
  },
)

const emit = defineEmits<{ close: []; submit: [] }>()

const box = ref<HTMLElement>()
const titleId = `src-modal-title-${useId()}`
let previousFocus: HTMLElement | null = null

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

function focusables() {
  const root = box.value
  if (!root) return []
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => el.getAttribute('aria-hidden') !== 'true' && el.getClientRects().length > 0,
  )
}

function requestClose() {
  if (!props.closable || props.busy) return
  emit('close')
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    if (!props.closable || props.busy) return
    e.preventDefault()
    e.stopPropagation()
    requestClose()
    return
  }
  if (e.key !== 'Tab') return
  const list = focusables()
  if (!list.length) {
    e.preventDefault()
    box.value?.focus()
    return
  }
  const first = list[0]
  const last = list[list.length - 1]
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
  if (!active || !box.value?.contains(active)) {
    e.preventDefault()
    first.focus()
    return
  }
  if (e.shiftKey && (active === first || active === box.value)) {
    e.preventDefault()
    last.focus()
  } else if (!e.shiftKey && active === last) {
    e.preventDefault()
    first.focus()
  }
}

onMounted(() => {
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  void nextTick(() => box.value?.focus())
  window.addEventListener('keydown', onKeydown, true)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown, true)
  if (previousFocus && document.contains(previousFocus)) previousFocus.focus()
})
</script>

<template>
  <div class="src-overlay" @click.self="requestClose">
    <div
      ref="box"
      class="src-modal"
      :class="{ 'src-modal-sm': size === 'sm' }"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      tabindex="-1"
    >
      <div class="src-modal-head">
        <div>
          <h2 :id="titleId">{{ title }}</h2>
          <p v-if="description || $slots.description">
            <slot name="description">{{ description }}</slot>
          </p>
        </div>
        <button
          v-if="closable"
          type="button"
          class="src-modal-close"
          :aria-label="closeLabel"
          :disabled="busy"
          @click="requestClose"
        >
          <X class="size-4" />
        </button>
      </div>
      <slot name="tabs" />
      <form class="src-modal-form" @submit.prevent="emit('submit')">
        <div class="src-modal-body">
          <slot />
        </div>
        <div v-if="$slots.footer" class="src-modal-foot">
          <slot name="footer" />
        </div>
      </form>
    </div>
  </div>
</template>
