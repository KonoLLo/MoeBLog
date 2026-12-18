<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { Check, ChevronDown } from 'lucide-vue-next'

export interface SelectOption {
  value: string | number
  label: string
}

const props = defineProps<{
  modelValue: string | number
  options: SelectOption[]
  /** 和输入框同宽时传 true */
  block?: boolean
}>()

const emit = defineEmits<{ 'update:modelValue': [value: string | number] }>()

const open = ref(false)
const wrap = ref<HTMLElement>()
const btn = ref<HTMLElement>()
const list = ref<HTMLElement>()

const current = computed(() => props.options.find((o) => o.value === props.modelValue))

/**
 * 面板 Teleport 到 body：卡片入场动画带 transform，会让祖先自成一层层叠上下文，
 * 面板的 z-index 就被关在里面，展开后被下一张卡片盖住。挂到 body 上不受影响。
 */
const pos = ref({ top: 0, left: 0, width: 160, height: 260, up: false })

function place() {
  const r = btn.value?.getBoundingClientRect()
  if (!r) return
  const width = Math.min(Math.max(r.width, 180), innerWidth - 24)
  const below = innerHeight - r.bottom - 18
  const above = r.top - 18
  const up = below < 200 && above > below
  const height = Math.min(260, Math.max(60, up ? above : below))
  pos.value = { top: up ? innerHeight - r.top + 6 : r.bottom + 6, up,
    left: Math.max(12, Math.min(r.left, innerWidth - width - 12)), width, height }
}

function toggle() {
  open.value = !open.value
  if (open.value) place()
}

function pick(value: string | number) {
  emit('update:modelValue', value)
  open.value = false
}

function close() {
  open.value = false
}

// 点组件和面板外面收起
function onDocClick(e: MouseEvent) {
  const t = e.target as Node
  if (wrap.value?.contains(t) || list.value?.contains(t)) return
  close()
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') close()
}

/** 面板自己内部滚动不能关，否则书源多到要滚动时根本选不到 */
function onScroll(e: Event) {
  if (list.value?.contains(e.target as Node)) return
  close()
}

onMounted(() => {
  document.addEventListener('click', onDocClick)
  document.addEventListener('keydown', onKeydown)
  // 面板坐标是打开那一刻算的，一滚动就该失效
  window.addEventListener('scroll', onScroll, true)
  window.addEventListener('resize', close)
})
onBeforeUnmount(() => {
  document.removeEventListener('click', onDocClick)
  document.removeEventListener('keydown', onKeydown)
  window.removeEventListener('scroll', onScroll, true)
  window.removeEventListener('resize', close)
})
</script>

<template>
  <div ref="wrap" class="relative" :class="props.block ? 'w-full' : 'inline-block'">
    <button
      ref="btn"
      type="button"
      class="inp sel-btn"
      :class="{ open }"
      :aria-expanded="open"
      @click="toggle"
    >
      <span class="truncate">{{ current?.label ?? '请选择' }}</span>
      <ChevronDown class="size-4 shrink-0 text-faint transition-transform duration-200" :class="{ 'rotate-180': open }" />
    </button>
  </div>

  <Teleport to="body">
    <Transition name="pop">
      <ul
        v-if="open"
        ref="list"
        class="sel-list"
        :style="{
          [pos.up ? 'bottom' : 'top']: pos.top + 'px', left: pos.left + 'px',
          minWidth: pos.width + 'px', maxWidth: 'calc(100vw - ' + (pos.left + 12) + 'px)',
          maxHeight: pos.height + 'px',
        }"
      >
        <li v-for="o in props.options" :key="o.value">
          <button
            type="button"
            class="sel-item"
            :class="{ on: o.value === props.modelValue }"
            @click="pick(o.value)"
          >
            <span class="truncate">{{ o.label }}</span>
            <Check v-if="o.value === props.modelValue" class="size-4 shrink-0" />
          </button>
        </li>
      </ul>
    </Transition>
  </Teleport>
</template>

<style scoped>
.sel-btn {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  cursor: pointer;
  text-align: left;
}
.sel-btn.open {
  border-color: var(--primary);
  box-shadow: var(--glow);
}

.sel-list {
  position: fixed;
  z-index: 900;
  max-height: 260px;
  overflow-y: auto;
  padding: 6px;
  border: 1px solid var(--line);
  border-radius: var(--r);
  background: var(--surface);
  box-shadow: var(--sh-3);
}

.sel-item {
  display: flex;
  width: 100%;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  border-radius: var(--r-s);
  color: var(--dim);
  font-size: 14px;
  text-align: left;
  transition: background 0.15s ease, color 0.15s ease;
}
.sel-item:hover {
  background: var(--primary-soft);
  color: var(--primary-deep);
}
.sel-item.on {
  color: var(--primary);
  font-weight: 700;
}
@media (max-width: 639px) { .sel-item { min-height: 44px; } }
</style>
