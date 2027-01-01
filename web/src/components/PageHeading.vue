<script setup lang="ts">
import SectionArt from './SectionArt.vue'

const titles = { blog:'文章', gallery:'相册', monitor:'服务器看板', drive:'网盘', games:'小游戏', gba:'模拟器', links:'友链' }
defineProps<{ section: keyof typeof titles; title?: string; note?: string }>()
</script>

<template>
  <div class="page-heading">
    <SectionArt :section="section" />
    <div class="copy">
      <h1 class="page-title" :class="{ custom: title }">{{ title || titles[section] }}</h1>
      <p v-if="note">{{ note }}</p>
    </div>
  </div>
</template>

<style scoped>
.page-heading { display:flex; gap:14px; align-items:center; min-width:0 }
svg { width:58px }
.copy { min-width:0; overflow-wrap:anywhere }
.page-title { width:fit-content; max-width:100%; background:linear-gradient(-2deg,transparent 8%,var(--pencil) 9% 25%,transparent 26%) }
html.front h1.custom { font:700 1.5rem/1.35 var(--font-ui); white-space:normal }
p { margin-top:4px; color:var(--dim); font-size:14px; line-height:1.5 }
@media(max-width:640px) {
  svg { width:43px }
  .page-heading { gap:9px }
  p { font-size:13px }
}
</style>
