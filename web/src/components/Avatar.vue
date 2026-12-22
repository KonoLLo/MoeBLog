<script setup lang="ts">
import { imageVariantSrcset, fallbackImageVariant } from '@/lib/siteConfig'
/** square：侧栏个人卡用的是方形圆角封面，关于页仍是圆形 */
const props = defineProps<{ src?: string; square?: boolean }>()
const shape = () => (props.square ? 'rounded-[14px]' : 'rounded-full')
</script>

<template>
  <!-- 后台配了头像地址就用图片，否则退回内置的 SVG 头像 -->
  <img
    v-if="src"
    :src="src"
    :srcset="imageVariantSrcset(src)"
    :sizes="props.square ? '270px' : '96px'"
    @error="fallbackImageVariant"
    :class="[shape(), 'object-cover ring-2 ring-primary-line shadow-1']"
    alt=""
    loading="lazy"
    decoding="async"
    fetchpriority="low"
    referrerpolicy="no-referrer"
  />
  <svg v-else viewBox="0 0 200 200" :class="[shape(), 'ring-2 ring-primary-line shadow-1']" aria-hidden="true">
    <rect width="200" height="200" fill="#ffdce8" />
    <circle cx="100" cy="100" r="120" fill="#ffe9f1" />
    <ellipse cx="100" cy="112" rx="74" ry="78" fill="#8b5a4b" />
    <ellipse cx="100" cy="118" rx="54" ry="52" fill="#ffece4" />
    <path
      d="M46 98 Q50 54 100 50 Q150 54 154 98 Q142 76 126 88 Q112 68 100 88 Q88 68 74 88 Q58 76 46 98Z"
      fill="#9c6a58"
    />
    <path d="M100 52 L66 28 L66 72 Z" fill="#ff7fa8" />
    <path d="M100 52 L134 28 L134 72 Z" fill="#ff7fa8" />
    <circle cx="100" cy="52" r="11" fill="#ff5c8f" />
    <path d="M70 118 Q79 107 88 118" stroke="#5a3a34" stroke-width="4.2" fill="none" stroke-linecap="round" />
    <path d="M112 118 Q121 107 130 118" stroke="#5a3a34" stroke-width="4.2" fill="none" stroke-linecap="round" />
    <ellipse cx="68" cy="136" rx="12" ry="7" fill="#ff9db8" opacity=".72" />
    <ellipse cx="132" cy="136" rx="12" ry="7" fill="#ff9db8" opacity=".72" />
    <path d="M92 140 Q100 148 108 140" stroke="#c96a7f" stroke-width="3.4" fill="none" stroke-linecap="round" />
  </svg>
</template>
