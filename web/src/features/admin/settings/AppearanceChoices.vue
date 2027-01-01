<script setup lang="ts">
import { Check } from 'lucide-vue-next'
import { HOME_CARD_STYLES, type HomeCardStyle } from '@shared/appearance'
import HomeCardArt from '@/features/blog/HomeCardArt.vue'

defineProps<{ form: Record<string, string> }>()
const names: Record<HomeCardStyle, string> = {
  journal: '手账便签', landscape: '山水留白', glow: '封面晕染', plain: '无框书页', classic: '原版',
}
</script>

<template>
  <section class="card p-5">
    <h3 id="st-card-title" class="h-sec mb-4">首页卡片</h3>
    <div class="choices" role="group" aria-labelledby="st-card-title">
      <button v-for="id in HOME_CARD_STYLES" :key="id" type="button"
        class="choice" :aria-pressed="form.home_card_style === id" @click="form.home_card_style = id">
        <span class="sample" :class="id" aria-hidden="true">
          <span class="photo"></span>
          <span class="lines"></span>
          <HomeCardArt :theme="id" />
        </span>
        <span class="caption">{{ names[id] }}
          <Check v-if="form.home_card_style === id" :size="16" aria-hidden="true" />
        </span>
      </button>
    </div>
    <div class="font-picker">
      <div>
        <label for="st-site-font" class="font-semibold">全站字体</label>
        <p class="mt-1 text-[13px] text-muted">前台和后台一起切换，保留代码块和阅读器的字体设置。</p>
      </div>
      <select id="st-site-font" v-model="form.site_font" class="inp">
        <option value="wenkai">文楷＋手绘标题</option>
        <option value="system">系统默认</option>
      </select>
    </div>
  </section>
</template>

<style scoped>
.choices {
  display: grid;
  gap: 12px;
  grid-template-columns: repeat(5, minmax(0, 1fr));
}
.choice {
  display: grid;
  gap: 8px;
  padding: 8px;
  border: 1px solid var(--line);
  border-radius: 12px;
  cursor: pointer;
}
.choice:hover, .choice:focus-visible { border-color: var(--primary); }
.choice[aria-pressed="true"] {
  border-color: var(--primary);
  box-shadow: inset 0 0 0 1px var(--primary);
  color: var(--primary);
  background: var(--primary-soft);
}
.caption {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  font-size: 14px;
  font-weight: 600;
}
.sample {
  --card-spot: #4e9680;
  --card-sun: #f5c267;
  --card-paper: #fff9eb;
  display: flex;
  align-items: center;
  position: relative;
  overflow: hidden;
  height: 72px;
  gap: 7%;
  padding: 0 7%;
  background: #f3f3f4;
  border-radius: 7px;
}
.photo {
  width: 34%;
  height: 55%;
  border-radius: 4px;
  background:
    radial-gradient(circle at 32% 30%, #ffda98 0 10%, transparent 11%),
    linear-gradient(150deg, transparent 56%, #539288 57%),
    linear-gradient(35deg, #95bfac 42%, #d8e8eb 43%);
}
.lines {
  width: 50%;
  height: 5px;
  margin-top: -16px;
  background: #44605e;
  border-radius: 4px;
  position: relative;
}
.lines::after {
  content: "";
  position: absolute;
  inset: 11px 27% auto 0;
  height: 3px;
  background: #8eaaa8;
  border-radius: inherit;
  box-shadow: 0 7px #b3c4be;
}
.journal { background: radial-gradient(#deceb7 .7px, transparent .9px) 0 0 / 7px 7px var(--card-paper); }
.journal .photo {
  transform: rotate(-5deg);
  border: 3px solid white;
  border-bottom-width: 6px;
  box-shadow: 0 1px 4px #68451c44;
  border-radius: 0;
}
.journal .photo::before {
  content: "";
  position: absolute;
  inset: -6px 18% auto;
  height: 7px;
  background: #76b6a5aa;
}
.journal :deep(.sprig) { width: 17%; }
.landscape { background: #f4f9f8; }
.landscape :deep(.hills) { width: 37%; }
.glow { background: radial-gradient(ellipse at 98% 85%, #89c8af, transparent 57%), linear-gradient(115deg,#bbded9,#fffcf3 55%,#f5d6ac); }
.plain { background: none; border-block: 1px solid var(--line); border-radius: 0; }
.plain .lines { background: var(--primary); box-shadow: 0 3px #79bb9f77; }
.font-picker {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
  padding-top: 20px;
  margin-top: 20px;
  border-top: 1px solid var(--line);
}
.font-picker :deep(.inp) { max-width: 240px; }
@media (max-width: 1080px) {
  .choices { grid-template-columns: repeat(auto-fit, minmax(min(132px, 100%), 1fr)); }
}
@media (max-width: 520px) {
  .choices { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .font-picker :deep(.inp) { max-width: none; }
}
</style>
