<script setup lang="ts">
import { computed, watch } from 'vue'
import { Heart, Loader2 } from 'lucide-vue-next'
import { seriesId, type EmbyItem } from './catalog'
import type { EmbyFollows } from './follows'

const props = defineProps<{ follows: EmbyFollows; item: EmbyItem }>()
const id = computed(() => seriesId(props.item))
const state = computed(() => props.follows.states.get(id.value || ''))
watch([id, () => props.follows], () => { void props.follows.load(props.item) }, { immediate: true })
</script>

<template>
  <span v-if="id" class="emby-follow inline-flex flex-wrap items-center gap-2">
    <button v-if="state?.failed && state.followed == null" type="button" class="btn btn-soft btn-sm"
      @click="follows.load(item)">重试读取追剧状态</button>
    <button v-else type="button" class="btn btn-sm" :class="{ 'btn-soft': state?.followed }"
      :aria-pressed="state?.followed" :disabled="state?.busy || state?.followed == null" @click="follows.toggle(item)">
      <Loader2 v-if="state?.busy" class="size-4 animate-spin" aria-hidden="true" />
      <Heart v-else class="size-4" :class="{ 'fill-current': state?.followed }" aria-hidden="true" />
      {{ state?.followed ? '取消追剧' : '追剧' }}
    </button>
    <span class="text-xs text-dim">同步 Emby 收藏</span>
    <span v-if="state?.failed && state.followed != null" class="text-xs" role="alert">同步失败，请重试</span>
  </span>
</template>
