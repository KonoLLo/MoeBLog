<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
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
  /** 无障碍前缀，例如「音源」 */
  srLabel?: string
  disabled?: boolean
}>()

const emit = defineEmits<{ 'update:modelValue': [value: string | number] }>()

const open = ref(false)
const wrap = ref<HTMLElement>()
const btn = ref<HTMLElement>()
const list = ref<HTMLElement>()
const listId = 'sel-' + useId()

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

function optionButtons() {
  return Array.from(list.value?.querySelectorAll<HTMLButtonElement>('.sel-item') ?? [])
}

function focusOption(which: 'selected' | 'first' | 'last') {
  const items = optionButtons()
  if (!items.length) return
  let index = 0
  if (which === 'selected')
    index = Math.max(0, props.options.findIndex((o) => o.value === props.modelValue))
  else if (which === 'last') index = items.length - 1
  items[Math.min(index, items.length - 1)]?.focus()
}

function moveFocus(key: string) {
  const items = optionButtons()
  if (!items.length) return false
  const at = items.indexOf(document.activeElement as HTMLButtonElement)
  let next = at
  if (key === 'ArrowDown') next = at < 0 ? 0 : (at + 1) % items.length
  else if (key === 'ArrowUp') next = at < 0 ? items.length - 1 : (at - 1 + items.length) % items.length
  else if (key === 'Home') next = 0
  else if (key === 'End') next = items.length - 1
  else return false
  items[next]?.focus()
  return true
}

function openMenu(focus?: 'selected' | 'first' | 'last') {
  if(props.disabled)return
  open.value = true
  place()
  if (focus) void nextTick(() => focusOption(focus))
}

function close(focus = false) {
  if (!open.value) return
  open.value = false
  if (focus) void nextTick(() => btn.value?.focus({ preventScroll: true }))
}

function onBtnClick(e: MouseEvent) {
  if (open.value) close()
  else openMenu(e.detail === 0 ? 'selected' : undefined)
}

function onBtnKeydown(e: KeyboardEvent) {
  if (e.key === 'Tab') {
    close()
    return
  }
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
  e.preventDefault()
  if (!open.value) openMenu(e.key === 'ArrowUp' || e.key === 'End' ? 'last' : 'selected')
  else moveFocus(e.key)
}

function onListKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.preventDefault()
    close(true)
  } else if (e.key === 'Tab') {
    e.preventDefault()
    close(true)
  } else if (moveFocus(e.key)) e.preventDefault()
}

function pick(value: string | number) {
  emit('update:modelValue', value)
  close(true)
}

// 点组件和面板外面收起
function onDocClick(e: MouseEvent) {
  const t = e.target as Node
  if (wrap.value?.contains(t) || list.value?.contains(t)) return
  close()
}

function onKeydown(e: KeyboardEvent) {
  if (e.key !== 'Escape' || !open.value) return
  const inMenu = !!list.value?.contains(document.activeElement)
  close(inMenu)
}

/** 面板自己内部滚动不能关，否则书源多到要滚动时根本选不到 */
function onScroll(e: Event) {
  if (list.value?.contains(e.target as Node)) return
  close()
}

const onResize = () => close(true)
watch(()=>props.disabled,disabled=>{if(disabled)close()})

onMounted(() => {
  document.addEventListener('click', onDocClick)
  document.addEventListener('keydown', onKeydown)
  // 面板坐标是打开那一刻算的，一滚动就该失效
  window.addEventListener('scroll', onScroll, true)
  window.addEventListener('resize', onResize)
})
onBeforeUnmount(() => {
  document.removeEventListener('click', onDocClick)
  document.removeEventListener('keydown', onKeydown)
  window.removeEventListener('scroll', onScroll, true)
  window.removeEventListener('resize', onResize)
})
</script>

<template>
  <div ref="wrap" class="relative" :class="props.block ? 'w-full' : 'inline-block'">
    <button
      ref="btn"
      type="button"
      :disabled="props.disabled"
      class="inp sel-btn"
      :class="{ open }"
      aria-haspopup="listbox"
      :aria-expanded="open"
      :aria-controls="open ? listId : undefined"
      @click="onBtnClick"
      @keydown="onBtnKeydown"
    >
      <span v-if="props.srLabel" class="sr-only">{{ props.srLabel }}：</span>
      <slot name="trigger" :label="current?.label ?? '请选择'">
        <span class="truncate">{{ current?.label ?? '请选择' }}</span>
        <ChevronDown class="size-4 shrink-0 text-faint transition-transform duration-200" :class="{ 'rotate-180': open }" />
      </slot>
    </button>
  </div>

  <Teleport to="body">
    <Transition name="ui-menu">
      <ul
        v-if="open"
        :id="listId"
        ref="list"
        class="sel-list"
        :data-placement="pos.up ? 'up' : 'down'"
        role="listbox"
        :aria-label="props.srLabel || '选项'"
        :style="{
          [pos.up ? 'bottom' : 'top']: pos.top + 'px', left: pos.left + 'px',
          minWidth: pos.width + 'px', maxWidth: 'calc(100vw - ' + (pos.left + 12) + 'px)',
          maxHeight: pos.height + 'px',
        }"
        @keydown="onListKeydown"
      >
        <li v-for="o in props.options" :key="o.value" role="presentation">
          <button
            type="button"
            class="sel-item"
            role="option"
            tabindex="-1"
            :aria-selected="o.value === props.modelValue"
            :class="{ on: o.value === props.modelValue }"
            @click="pick(o.value)"
          >
            <span>{{ o.label }}</span>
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
  max-width: 100%;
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
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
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
  border-radius: var(--radius-control);
  color: var(--dim);
  font-size: var(--type-callout);
  min-height: 40px;
  text-align: left;
  overflow-wrap: anywhere;
  transition: background 0.15s ease, color 0.15s ease;
}
.sel-item:hover {
  background: var(--primary-soft);
  color: var(--primary-deep);
}
.sel-item.on {
  color: var(--primary-deep);
  background: var(--primary-soft);
  font-weight: 650;
}
@media (pointer: coarse), (max-width: 639px) { .sel-item { min-height: var(--touch-target); } }
</style>
