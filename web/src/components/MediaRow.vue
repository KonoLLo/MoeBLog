<script setup lang="ts">
import { ref } from 'vue'
import { ChevronLeft, ChevronRight } from 'lucide-vue-next'

defineProps<{ title: string; to?: string; sub?: string; more?: boolean }>()

const emit = defineEmits<{ more: [] }>()

const scroller = ref<HTMLElement>()

function scrollBy(dir: 1 | -1) {
  const el = scroller.value
  if (!el) return
  const step = Math.max(320, el.clientWidth * 0.82)
  el.scrollBy({ left: dir * step, behavior: 'smooth' })
}
</script>

<template>
  <section class="group/row">
    <div class="mb-4 flex items-end justify-between gap-4">
      <div>
        <h2 class="h-sec">{{ title }}</h2>
        <p v-if="sub" class="mt-1 pl-[15px] text-[13px] text-faint">{{ sub }}</p>
      </div>
      <RouterLink
        v-if="to"
        :to="to"
        class="shrink-0 text-[13px] font-semibold text-dim transition-colors hover:text-primary"
      >
        查看全部 ›
      </RouterLink>
      <!-- 没有路由可跳时（页内切换的分区），用按钮发 more 事件 -->
      <button
        v-else-if="more"
        type="button"
        class="shrink-0 text-[13px] font-semibold text-dim transition-colors hover:text-primary"
        @click="emit('more')"
      >
        查看全部 ›
      </button>
    </div>

    <div class="relative">
      <!-- 箭头平时藏起来，鼠标移进这一排才出现 -->
      <button
        class="row-arrow left-0 -translate-x-1/2 opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100"
        aria-label="向左滚动"
        @click="scrollBy(-1)"
      >
        <ChevronLeft class="size-5" />
      </button>

      <div ref="scroller" class="row-scroll">
        <slot />
      </div>

      <button
        class="row-arrow right-0 translate-x-1/2 opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100"
        aria-label="向右滚动"
        @click="scrollBy(1)"
      >
        <ChevronRight class="size-5" />
      </button>
    </div>
  </section>
</template>

<style scoped>
/* 横向滚动但不露滚动条：靠箭头和触摸滑动走 */
.row-scroll {
  display: flex;
  gap: 16px;
  overflow-x: auto;
  scroll-snap-type: x proximity;
  padding-bottom: 4px;
}
.row-scroll > :deep(*) {
  flex: 0 0 176px;
  /* 副标题是 nowrap 的 truncate，不设 min-width:0 会被内容顶宽，同行卡片宽窄不一 */
  min-width: 0;
  scroll-snap-align: start;
}
/* 手机上一屏放两到三张，和桌面同一套卡片只是窄一点 */
@media (max-width: 640px) {
  .row-scroll {
    gap: 12px;
  }
  .row-scroll > :deep(*) {
    flex: 0 0 40vw;
  }
}

.row-arrow {
  position: absolute;
  top: calc(50% - 46px);
  z-index: 5;
  display: grid;
  place-items: center;
  width: 42px;
  height: 42px;
  border-radius: var(--radius-control);
  border: 1px solid var(--line);
  background: color-mix(in oklch, var(--surface) 90%, transparent);
  color: var(--text);
  backdrop-filter: blur(12px);
  box-shadow: var(--sh-2);
  cursor: pointer;
  transition: opacity 0.22s ease, transform 0.24s var(--ease), background 0.2s ease;
}
.row-arrow:hover {
  background: var(--primary);
  color: var(--on-primary);
  border-color: var(--primary);
}
/* 放在基础规则后，避免隐藏的箭头截获点击或撑宽页面。 */
@media (max-width: 700px), (hover: none) {
  .row-arrow { display: none; }
}
</style>
