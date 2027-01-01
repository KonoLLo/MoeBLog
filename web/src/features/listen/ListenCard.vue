<script setup lang="ts">
import { Headphones } from 'lucide-vue-next'
import { bookRoute } from './now'
import {
  cover, coverShown, curText, durText, errText, loading, playing, progress, songArtist, songName,
} from '@/features/music/player'
</script>

<template>
  <section class="card card-soft pb-4" aria-label="当前听书">
    <div class="flex items-baseline justify-between pr-4">
      <h2 class="h-side">听书</h2>
      <span class="text-xs text-primary" role="status">
        {{ loading ? '加载中' : errText ? '播放异常' : playing ? '正在收听' : '已暂停' }}
      </span>
    </div>
    <RouterLink :to="bookRoute" class="mx-4 flex scroll-mb-[var(--listen-clearance)] items-center gap-3 hover:text-primary" :title="songArtist + ' · ' + songName">
      <span class="relative grid h-[72px] w-12 shrink-0 place-items-center overflow-hidden rounded-[var(--r-xs)] bg-primary-soft text-primary">
        <Headphones :size="20" />
        <img v-if="cover && coverShown" :src="cover" alt="" referrerpolicy="no-referrer" class="absolute inset-0 size-full object-cover" />
      </span>
      <span class="min-w-0 flex-1">
        <strong class="block truncate text-[15px]">{{ songArtist }}</strong>
        <span class="mt-0.5 block truncate text-xs text-dim">{{ songName }}</span>
        <span class="num mt-1.5 flex items-center justify-between text-[11px] text-faint">
          <span>{{ curText }}</span><span>{{ durText }}</span>
        </span>
        <span class="mt-1 block h-1 overflow-hidden rounded-full bg-surface-3">
          <span class="block h-full origin-left rounded-full bg-primary" :style="{ transform: 'scaleX(' + progress + ')' }" />
        </span>
      </span>
    </RouterLink>
  </section>
</template>
