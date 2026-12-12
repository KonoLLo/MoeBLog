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

const current = computed(() => props.options.find((o) => o.value === props.modelValue))

function pick(value: string | number) {
  emit('update:modelValue', value)
  open.value = false
}

// 点组件外面收起
function onDocClick(e: MouseEvent) {
  if (open.value && !wrap.value?.contains(e.target as Node)) open.value = false
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') open.value = false
}

onMounted(() => {
  document.addEventListener('click', onDocClick)
  document.addEventListener('keydown', onKeydown)
})
onBeforeUnmount(() => {
  document.removeEventListener('click', onDocClick)
  document.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <div ref="wrap" class="relative" :class="props.block ? 'w-full' : 'inline-block'">
    <button
      type="button"
      class="inp sel-btn"
      :class="{ open }"
      :aria-expanded="open"
      @click="open = !open"
    >
      <span class="truncate">{{ current?.label ?? '请选择' }}</span>
      <ChevronDown class="size-4 shrink-0 text-faint transition-transform duration-200" :class="{ 'rotate-180': open }" />
    </button>

    <Transition name="pop">
      <ul v-if="open" class="sel-list">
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
  </div>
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
  position: absolute;
  z-index: 40;
  top: calc(100% + 6px);
  left: 0;
  right: 0;
  min-width: 160px;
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
</style>
