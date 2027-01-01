<script setup lang="ts">
import type { HomeCardStyle } from '@shared/appearance'
defineProps<{ theme: HomeCardStyle }>()
</script>

<template>
  <svg v-if="theme === 'landscape'" class="hills" viewBox="0 0 240 110" aria-hidden="true" fill="none">
      <circle cx="171" cy="49" r="19" fill="var(--card-sun)" opacity=".67"/>
      <path fill="currentColor" opacity=".16" d="M0 106Q22 101 62 77T115 61Q127 60 141 70T179 68Q200 50 223 57L245 69V111H0Z"/>
      <path fill="currentColor" opacity=".22" d="M45 111Q78 88 113 85T182 61Q225 31 246 33V111Z"/>
      <path stroke="currentColor" opacity=".55" stroke-width="1.2" d="M66 103C97 85 132 97 176 65S224 47 240 37"/>
      <path fill="currentColor" opacity=".35" d="M115 111Q162 94 190 94T240 68V111Z"/>
      <path d="M120 27q6-3 10 3 1-6 8-7m-34 12q4-2 7 2 2-4 6-4m73-15q5-2 8 2 3-5 7-4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" opacity=".82"/>
      <path stroke="currentColor" stroke-linejoin="round" fill="currentColor" opacity=".6" d="M215 85V54l-6 12 3-1-7 11 5-2-7 10h24l-7-10 5 2-7-11 3 1-6-12M232 83V62l-6 11 3-1-8 10h21l-7-10 3 1-6-11"/>
    </svg>
  <svg v-else-if="theme === 'journal'" class="sprig" viewBox="0 0 105 90" aria-hidden="true" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="1.8">
      <path d="M18 80Q63 52 82 18M35 68Q49 54 44 34M63 45L85 43M18 73q12 1 14 7"/>
      <path fill="currentColor" fill-opacity=".2" d="M44 47Q26 38 37 22Q46 27 44 47ZM54 54Q51 33 61 30Q66 41 54 54ZM65 45Q77 34 95 41Q89 52 65 45ZM40 64Q53 55 68 65Q63 74 40 64Z"/>
      <path fill="var(--card-paper)" d="M79 13c-6-14 10-15 8 0 13-10 16 5 3 6 11 7 2 15-6 4-6 13-16 3-6-5-13 5-14-11 1-5Z"/>
      <circle cx="83" cy="17" r="3.5" fill="var(--card-sun)"/>
      <path d="M16 40v11m-5-6h10M61 11v6m-3-3h6M82 73v8m-4-4h8"/>
    </svg>
</template>

<style scoped>
svg {
  position: absolute;
  pointer-events: none;
  right: 0;
  bottom: 0;
  color: var(--card-spot);
  opacity: .85;
}
.hills { width: 29%; max-width: 255px; }
.sprig { width: 10%; right: 1.5%; bottom: 4%; max-width: 86px; }
</style>
