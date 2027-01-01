<script setup lang="ts">
import { computed } from 'vue'
import MediaCard from '@/components/MediaCard.vue'
import MediaGrid from '@/components/MediaGrid.vue'
import type { AnimeDay, AnimeItem } from './useVideoFeeds'

const props = defineProps<{ week: AnimeDay[]; today: number; loading: boolean; error: string }>()
const emit = defineEmits<{ open: [item: AnimeItem]; retry: [] }>()
const selected = defineModel<number>({ required: true })
const current = computed(() => props.week[selected.value - 1])
const emptyWeek = computed(() => props.week.every(day => !day.items.length))
</script>

<template>
  <section class="video-schedule" aria-label="番剧时刻表">
    <header>
      <h2 class="h-sec">番剧时刻表</h2>
      <button v-if="selected !== today" type="button" class="btn btn-soft btn-sm" @click="selected = today">回到今天</button>
    </header>
    <div class="weekdays" role="group" aria-label="选择放送日">
      <button v-for="day in week" :key="day.weekday" type="button"
        :aria-label="day.label" :aria-pressed="selected === day.weekday"
        :aria-current="today === day.weekday ? 'date' : undefined" @click="selected = day.weekday">
        {{ day.label }}
        <small v-if="day.weekday === today">今天</small>
        <small v-else>{{ loading || error ? '—' : day.items.length + ' 部' }}</small>
      </button>
    </div>
    <MediaGrid v-if="loading" loading :skeleton="6" aria-label="正在加载番剧时刻表" />
    <div v-else-if="error || emptyWeek" class="card empty" role="status">
      <p>{{ error || '本周暂无放送安排。' }}</p>
      <button type="button" class="btn btn-soft btn-sm mt-3" @click="emit('retry')">重试</button>
    </div>
    <div v-else-if="!current.items.length" class="card empty" role="status">{{ current.label }}暂无放送安排，可查看其他日期。</div>
    <template v-else>
      <p class="sr-only" role="status">{{ current.label }}放送 {{ current.items.length }} 部番剧</p>
      <MediaGrid>
        <MediaCard kind="video" v-for="item in current.items" :key="item.id" :title="item.title" :cover="item.cover"
          :score="item.score" @click="emit('open',item)" />
      </MediaGrid>
    </template>
  </section>
</template>

<style scoped>
.video-schedule { display: grid; min-width: 0; gap: 20px; }
header { display: flex; align-items: center; justify-content: space-between; min-height: 36px; }
.weekdays { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 8px; }
.weekdays button {
  display: flex; align-items: center; justify-content: center; gap: 8px;
  padding: 10px 0; min-height: 46px; white-space: nowrap;
  font-weight: 650; font-size: 15px; border: 1px solid var(--line);
  background: var(--surface); border-radius: var(--radius-control);
}
.weekdays small { font-size: 12px; color: var(--color-text-muted); font-weight: 500; }
.weekdays button[aria-current] small { color: var(--primary); font-weight: 650; }
.weekdays button:hover { border-color: var(--primary); }
.weekdays button[aria-pressed="true"] {
  border-color: var(--primary); color: var(--primary); background: var(--primary-soft);
}
.weekdays button[aria-pressed="true"] small { color: inherit; }
@media (max-width: 760px) {
  .video-schedule { gap: 14px; }
  .weekdays { gap: clamp(3px, 1.3vw, 7px); }
  .weekdays button { flex-direction: column; gap: 2px; font-size: 14px; padding: 7px 0; }
}
@media (max-width: 360px) {
  .weekdays button { font-size: 13px; }
  .weekdays small { font-size: 11px; }
}
</style>
