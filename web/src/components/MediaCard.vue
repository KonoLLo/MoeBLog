<script setup lang="ts">
import { ref, watch } from 'vue'
import { Star } from 'lucide-vue-next'
import LazyImage from '@/components/LazyImage.vue'

const props = withDefaults(
  defineProps<{
    title: string
    cover?: string | null
    score?: number | string | null
    tag?: string
    /** 方形封面（小游戏、图集） */
    square?: boolean
    /** 副标题：集数、更新日期等 */
    sub?: string
    /** 悬停时浮在封面上的动作字样，如「开始」。不传就不显示 */
    action?: string
  }>(),
  { cover: null, score: null, tag: '', square: false, sub: '', action: '' },
)

defineEmits<{ click: [] }>()

// 采集站给的封面地址经常失效，挂了就退回渐变占位，不留破图
const broken = ref(false)
watch(
  () => props.cover,
  () => (broken.value = false),
)
</script>

<template>
  <button class="mcard group text-left" :class="{ square }" @click="$emit('click')">
    <div class="mcover">
      <slot name="cover" :cover="cover" :title="title">
        <LazyImage
          v-if="cover && !broken"
          :src="cover"
          :alt="title"
          class="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.04]"
          @error="broken = true"
        />
        <div v-else class="nopic">{{ title || '无封面' }}</div>
      </slot>

      <span v-if="score" class="score">
        <Star class="size-3 fill-current" />{{ score }}
      </span>
      <span v-if="tag" class="tag">{{ tag }}</span>
      <span v-if="action" class="go">{{ action }}</span>
    </div>

    <div class="mt-2.5 px-0.5">
      <div class="mname line-clamp-2">{{ title }}</div>
      <div v-if="sub" class="mt-0.5 truncate text-[12px] text-faint">{{ sub }}</div>
    </div>
  </button>
</template>

<style scoped>
.mcard {
  /* button 的内容默认垂直居中：同行卡片被 flex 拉齐高度后，矮的那张封面会往下沉，
     封面顶边就对不齐了。改成列向 flex 并贴顶，内容再高矮不一封面也在同一条线上 */
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  width: 100%;
  cursor: pointer;
  transition: transform var(--dur-normal) var(--ease-out);
}
.mcard:hover {
  transform: translateY(-2px);
}

.mcover {
  position: relative;
  flex: none;
  aspect-ratio: 2 / 3;
  overflow: hidden;
  border-radius: var(--r);
  background: var(--surface-3);
  border: 1px solid var(--line);
  box-shadow: var(--sh-1);
  transition: box-shadow 0.3s var(--ease-out), border-color 0.3s var(--ease-out);
}
.mcard.square .mcover {
  aspect-ratio: 1;
}
.mcard:hover .mcover {
  border-color: var(--primary-line);
  box-shadow: var(--sh-2);
}

.nopic {
  display: grid;
  place-items: center;
  height: 100%;
  padding: 12px;
  text-align: center;
  font-size: 13px;
  font-weight: 600;
  color: var(--faint);
  background: linear-gradient(140deg, var(--surface-2), var(--surface-3));
}

.score {
  position: absolute;
  left: 8px;
  top: 8px;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 22px;
  padding-inline: 7px;
  border-radius: var(--r-xs);
  background: rgba(0, 0, 0, 0.55);
  backdrop-filter: blur(6px);
  color: #ffd66b;
  font-size: 12px;
  font-weight: 700;
}

.tag {
  max-width: calc(100% - 16px);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  position: absolute;
  right: 8px;
  top: 8px;
  height: 22px;
  padding-inline: 8px;
  border-radius: var(--r-xs);
  background: color-mix(in oklch, var(--primary) 88%, transparent);
  color: var(--on-primary);
  font-size: 11.5px;
  font-weight: 700;
  line-height: 22px;
}

/* 动作浮标只做提示：卡片本身就能点，触屏没有 hover 就不显示 */
.go {
  position: absolute;
  left: 50%;
  top: 50%;
  translate: -50% -50%;
  height: 32px;
  padding-inline: 16px;
  border-radius: var(--r-full);
  background: color-mix(in oklch, var(--primary) 92%, transparent);
  color: var(--on-primary);
  font-size: 13px;
  font-weight: 700;
  line-height: 32px;
  white-space: nowrap;
  opacity: 0;
  transition: opacity var(--dur-fast) var(--ease-out);
}
.mcard:hover .go {
  opacity: 1;
}

.mname {
  font-size: 14px;
  font-weight: 600;
  line-height: 1.45;
  /* 标题区固定两行高：一行标题的卡片也占两行，同一排卡片底部才对得齐 */
  min-height: 2.9em;
  color: var(--text);
  transition: color 0.2s ease;
}
.mcard:hover .mname {
  color: var(--primary-deep);
}
</style>
