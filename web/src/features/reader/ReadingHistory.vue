<script setup lang="ts">
import { computed } from 'vue'
import { History, Play, Trash2, X } from 'lucide-vue-next'
import type { HistoryRow, ReadingHistory } from './readingHistory'

const props = defineProps<{ history: ReadingHistory; loading: boolean }>()
const emit = defineEmits<{ open: [entry: HistoryRow, resume: boolean] }>()
const { verb, rows, query, count, clear, hide, more, showMore } = props.history
const visits = computed(() => {
  const now = new Date()
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  const two = (n: number) => String(n).padStart(2, '0')
  return rows.value.map(row => {
    const date = new Date(row.at)
    const day = date.toDateString() === now.toDateString() ? '今天'
      : date.toDateString() === yesterday.toDateString() ? '昨天'
      : (date.getFullYear() === now.getFullYear() ? '' : date.getFullYear() + '/') +
        two(date.getMonth() + 1) + '/' + two(date.getDate())
    return { row, day, time: two(date.getHours()) + ':' + two(date.getMinutes()), date }
  })
})
</script>

<template>
  <section class="reading-history" :aria-label="verb+'历史'">
    <header>
      <h2><History :size="18" />{{ verb }}历史 <small>{{ count }}</small></h2>
      <button v-if="count && !query.trim()" class="clear" type="button" @click="clear">
        <Trash2 :size="15" />清空本机列表
      </button>
    </header>
    <p v-if="!visits.length" class="empty" role="status">
      {{ count ? `没有匹配的${verb}记录` : `还没有${verb}记录。打开章节后，未加入书架的作品也会出现在这里。` }}
    </p>
    <ul v-else>
      <li v-for="{row, day, time, date} in visits" :key="row.key">
        <time :datetime="date.toISOString()" :title="date.toLocaleString()">{{ day }}<small>{{ time }}</small></time>
        <button class="entry" type="button" :disabled="!row.available" :aria-label="'查看详情《' + row.title + '》'"
          @click="emit('open', row, false)">
          <b :title="row.title">{{ row.title }}</b>
          <small>{{ [row.sourceName, row.chapter, row.position].filter(Boolean).join(' · ') }}</small>
        </button>
        <button v-if="row.available" type="button" class="resume" :aria-label="'继续'+verb+'《' + row.title + '》'"
          @click="emit('open', row, true)"><Play :size="14" fill="currentColor" />{{ verb==='收听'?'续听':'续读' }}</button>
        <small v-else>{{ loading ? '加载中' : '源不可用' }}</small>
        <button class="hide" type="button" :aria-label="'从本机历史隐藏《' + row.title + '》'"
          :title="'隐藏此记录，保留'+verb+'进度'" @click="hide([row])"><X :size="17" /></button>
      </li>
    </ul>
    <button v-if="more" type="button" class="btn btn-soft load-more" @click="showMore">显示更多</button>
  </section>
</template>

<style scoped>
.reading-history { min-width:0 }
header, h2, button:not(.entry) { display:flex; align-items:center; gap:6px }
header { justify-content:space-between; margin-bottom:8px }
h2 { font-weight:650; font-size:var(--type-title) }
h2 svg { color:var(--ed-blue) }
small, time, .clear, .hide { font-size:var(--type-caption); color:var(--soft-type); font-weight:400 }
button { min-height:var(--touch-target); justify-content:center }
li { display:grid; grid-template-columns:7rem minmax(0,1fr) auto var(--touch-target); align-items:center; gap:12px;
  padding:14px 0; border-top:1px solid var(--rule) }
time { font-variant-numeric:tabular-nums }
time small { display:block }
.entry { text-align:left; min-width:0 }
.entry b,.entry small { display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
.entry b { font-weight:600; margin-bottom:3px }
.entry:disabled { opacity:.7 }
.resume { background:var(--primary-soft); color:var(--ed-blue); padding:0 15px; border-radius:var(--radius-control); font-size:14px }
.resume:hover { color:var(--on-primary,white); background:var(--primary) }
.hide:hover,.clear:hover { color:var(--ed-blue) }
.load-more { margin:16px auto }
@media(max-width:640px) {
  li { grid-template-columns:minmax(0,1fr) auto var(--touch-target); gap:4px; padding:11px 0 }
  time { grid-column:1; grid-row:2; font-size:12px }
  time small { display:inline; margin-left:5px; font-size:inherit }
  .entry { grid-column:1; grid-row:1 }
  .entry small,.clear,li>small { font-size:12px }
  li>:nth-child(n+3) { grid-row:1/3 }
  .resume { padding:0 9px; font-size:13px; gap:3px }
}
</style>
