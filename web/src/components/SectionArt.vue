<script setup lang="ts">
defineProps<{ section: 'blog' | 'gallery' | 'monitor' | 'drive' | 'games' | 'gba' | 'links' | 'about' }>()
</script>

<template>
  <svg aria-hidden="true" viewBox="0 0 62 54" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">
    <g v-if="section==='blog'">
      <path class="mint" d="M7 13Q18 10 30 15Q42 10 54 13L55 43Q42 40 31 45Q19 41 6 44Z"/>
      <path class="paper" d="M10 9Q20 8 30 13Q39 8 51 9L52 38Q41 37 31 42Q22 37 10 39Z"/>
      <path d="M30 13L31 42M15 17l10 2M15 24l9 2M15 31l7 1M36 31l10-2"/>
      <path class="gold" d="M39 19 50 3l5 4-12 16-6 3zM39 19l4 4"/>
    </g>
    <g v-else-if="section==='gallery'">
      <path class="mint" d="M7 14 42 7l6 31-36 8Z"/>
      <path class="paper" d="M17 8 56 13l-4 35-40-5Z"/>
      <path class="sky" d="M21 13l30 4-3 22-31-4Z"/>
      <circle class="gold" cx="41" cy="22" r="3.5"/>
      <path class="mint" d="M17 35l12-13 9 10 6-4 5 6-1 5Z"/>
    </g>
    <g v-else-if="section==='monitor'">
      <path class="mint" d="M25 35h12l2 10h-16zM17 46h28"/>
      <path class="paper" d="M7 9Q31 8 54 9Q57 9 56 35Q56 38 53 38H8Q5 38 5 35L5 12Q5 9 7 9Z"/>
      <path class="sky" d="M10 14h41v18H10z"/>
      <path d="M14 24h7l4-6 5 11 5-9 3 4h9M46 35h2"/>
    </g>
    <g v-else-if="section==='drive'">
      <path class="gold" d="M7 41 5 12Q5 9 9 9L24 9l5 6h22q3 0 3 4v22Z"/>
      <path class="paper" d="M14 14 44 7l5 26-32 6Z"/>
      <path class="mint" d="M6 42 10 22q0-2 4-2h40q3 0 2 4l-4 18q0 2-3 2H10q-4 0-4-2Z"/>
      <path class="paper" d="M26 36c-8 0-6-9 0-8 1-6 11-6 11 1 7-1 7 8 0 7Z"/>
    </g>
    <g v-else-if="section==='games'">
      <path d="M30 17c-1-12 14-2 15-13"/>
      <path class="mint" d="M16 15Q30 17 45 15C55 13 62 45 53 45q-5 1-12-10H21Q9 50 5 43C2 37 7 13 16 15Z"/>
      <path class="paper" d="M16 20h5v5h5v5h-5v5h-5v-5h-5v-5h5Z"/>
      <circle class="gold" cx="45" cy="24" r="3"/><circle class="pink" cx="38" cy="30" r="3"/>
    </g>
    <g v-else-if="section==='gba'" transform="rotate(-8 31 27)">
      <path class="mint" d="M14 7q0-3 4-3h28q3 0 3 3v32q0 10-12 10H17q-3 0-3-4Z"/>
      <rect class="paper" x="19" y="9" width="25" height="18" rx="2"/>
      <path d="M21 36h9m-4-5v10m7 3h4M24 16h1m12 0h1m-10 4q3 4 6 0"/>
      <circle class="pink" cx="42" cy="33" r="2.5"/><circle class="gold" cx="36" cy="37" r="2.5"/>
    </g>
    <g v-else-if="section==='links'">
      <path class="paper" d="M6 20 30 4l25 16v24H6Z"/>
      <path class="mint" d="M6 20 31 35l24-15v24H6Z"/>
      <path d="M6 44l18-13m13 0 18 13"/>
      <path class="pink" d="M30 27c-15-8-6-16 0-10 5-7 15 1 0 10Z"/>
    </g>
    <g v-else>
      <path class="mint" d="M11 42Q12 31 30 30Q48 30 50 42L49 46H12Z"/>
      <path class="paper" d="M19 15l1-11 8 6q4-1 7 0l8-6 1 12c7 21-33 21-25-1Z"/>
      <path d="M25 18v2m12-2v2m-10 3q3 3 4 0 1 3 4 0M31 34v6"/>
    </g>
    <path class="gold" d="m7 3 1.4 3.6L12 8 8.4 9.3 7 13 5.6 9.3 2 8l3.6-1.4Z" stroke-width="1.1"/>
    <path d="m53 47 4-1m-2-2 1 5M8 49h34" stroke-width="1.2"/>
  </svg>
</template>

<style scoped>
svg { color: #29443e; flex: none; }
.mint { fill:oklch(87% .072 var(--hue)) }
.paper { fill:#fff9e9 }
.gold { fill:#ffda83 }
.pink { fill:#ffacac }
.sky { fill:#c3e5ec }
</style>
