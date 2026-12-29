<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'
import { Loader2, Search } from 'lucide-vue-next'

const props = withDefaults(
  defineProps<{
    modelValue: string
    placeholder?: string
    busy?: boolean
    disabled?: boolean
    suggestions?: readonly {value:string;label:string;detail:string}[]
  }>(),
  { placeholder: '搜索…', busy: false, disabled: false },
)

const emit = defineEmits<{ 'update:modelValue': [value: string]; submit: [] }>()

const blocked = computed(() => props.busy || props.disabled || !props.modelValue.trim())
const field = ref<HTMLInputElement>()
const listId = 'search-hints-'+useId()
const focused = ref(false)
const composing = ref(false)
const atEnd = ref(true)
const dismissed = ref(false)
const active = ref(-1)
const hintsOpen = computed(() => !!props.suggestions?.length && focused.value &&
  !props.disabled && !composing.value && atEnd.value && !dismissed.value)
watch(()=>props.suggestions,()=>{active.value=-1})
function caret() {
  const input=field.value
  atEnd.value=!!input && input.selectionStart===input.value.length && input.selectionEnd===input.value.length
}
function onFocus() { focused.value=true; dismissed.value=false; caret() }
function onBlur() { focused.value=false; active.value=-1; composing.value=false }
function onInput(event: Event) {
  dismissed.value=false
  caret()
  emit('update:modelValue', (event.target as HTMLInputElement).value)
}
function choose(index:number) {
  const option=props.suggestions?.[index]
  if (!hintsOpen.value || !option || option.value.length>40) return
  dismissed.value=true
  active.value=-1
  emit('update:modelValue',option.value)
  void nextTick(()=>{
    if(!focused.value||!field.value)return
    field.value.focus()
    field.value.setSelectionRange(field.value.value.length,field.value.value.length)
    caret()
  })
}
function onKey(event:KeyboardEvent) {
  if (!hintsOpen.value || composing.value || event.isComposing || event.keyCode===229) return
  const count=props.suggestions!.length
  if (event.key==='ArrowDown'||event.key==='ArrowUp') {
    event.preventDefault()
    active.value=event.key==='ArrowDown'?(active.value+1)%count:(active.value<=0?count-1:active.value-1)
  } else if (event.key==='Enter' && active.value>=0) {
    event.preventDefault()
    choose(active.value)
  } else if (event.key==='Escape') {
    event.preventDefault()
    dismissed.value=true
    active.value=-1
  }
}
function onSubmit() {
  if (!blocked.value && !composing.value) emit('submit')
}
</script>

<template>
  <form class="searchbar" @submit.prevent="onSubmit">
    <div class="searchbar__field">
      <Search class="searchbar__icon" />
      <input
        ref="field"
        class="inp searchbar__input"
        :value="modelValue"
        :placeholder="placeholder"
        :aria-label="placeholder"
        type="search"
        enterkeyhint="search"
        maxlength="40"
        :role="suggestions ? 'combobox' : undefined"
        :aria-autocomplete="suggestions ? 'list' : undefined"
        :aria-expanded="suggestions ? hintsOpen : undefined"
        :aria-controls="hintsOpen ? listId : undefined"
        :aria-activedescendant="hintsOpen && active>=0 ? listId+'-'+active : undefined"
        @input="onInput"
        @focus="onFocus"
        @blur="onBlur"
        @keydown="onKey"
        @keyup="caret"
        @click="caret"
        @select="caret"
        @compositionstart="composing=true"
        @compositionend="composing=false;onInput($event)"
      />
    </div>
    <slot />
    <button class="btn" type="submit" :disabled="blocked">
      <Loader2 v-if="busy" class="size-4 animate-spin" />
      <Search v-else class="size-4" />
      搜索
    </button>
    <div v-if="hintsOpen" :id="listId" class="searchbar__hints" role="listbox" aria-label="本地标签文本建议">
      <button v-for="(option,i) in suggestions" :id="listId+'-'+i" :key="option.value"
        type="button" tabindex="-1" role="option" :aria-selected="i===active"
        @pointerdown.prevent @mousedown.prevent @click.prevent="choose(i)">
        <span>{{ option.label }}</span><small>{{ option.detail }}</small>
      </button>
    </div>
  </form>
</template>

<style scoped>
.searchbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.searchbar__field {
  position: relative;
  flex: 1 1 220px;
  min-width: 0;
}

.searchbar__icon {
  position: absolute;
  left: 12px;
  top: 50%;
  width: 16px;
  height: 16px;
  margin-top: -8px;
  color: var(--color-text-subtle);
  pointer-events: none;
}

.searchbar__input {
  padding-left: 36px;
}
.searchbar__hints {
  flex: 1 1 100%;
  grid-column: 1 / -1;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.searchbar__hints button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 44px;
  padding: 6px 10px;
  border: 1px solid var(--line);
  border-radius: 10px;
  color: var(--color-text);
}
.searchbar__hints button[aria-selected='true'],
.searchbar__hints button:hover {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
}
.searchbar__hints small { color: var(--color-text-subtle); }
@media (max-width: 639px) {
  .searchbar { display: grid; grid-template-columns: minmax(0,1fr) auto; }
  .searchbar__input { font-size: 16px; height: 44px; }
  .searchbar > button { grid-column: 2; grid-row: 1; min-height: 44px; padding-inline: 14px; }
  .searchbar > button :deep(svg:not(.animate-spin)) { display: none; }
  .searchbar :deep(.inline-block) { grid-column: 1 / -1; min-width: 0; }
  .searchbar :deep(.sel-btn) { width: 100%; min-height: var(--touch-target); }
}
</style>
