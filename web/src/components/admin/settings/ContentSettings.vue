<script setup lang="ts">
import { BLOG_FIELDS, RSS_FIELDS } from './fields'
import type { SiteModel } from './useSiteSettings'

const props = defineProps<{ model: SiteModel['content'] }>()
const {
  form, commentsOn, rssOn,
} = props.model
</script>

<template>
  <div
    id="st-panel-content"
    class="st-panel"
    role="tabpanel"
    aria-labelledby="st-tab-content"
    tabindex="0"
  >
    <section class="card mb-4 p-5">
      <h3 class="h-sec mb-4">博客与评论</h3>
      <div class="grid grid-cols-1 gap-3 md:grid-cols-3">
        <div v-for="f in BLOG_FIELDS" :key="f.key" class="field !mb-0">
          <label :for="`st-${f.key}`">{{ f.label }}</label>
          <input
            :id="`st-${f.key}`"
            v-model="form[f.key]"
            class="inp"
            :placeholder="f.placeholder"
            :maxlength="f.maxlength"
          />
        </div>
      </div>
      <div class="kv mt-4">
        <span>开启评论</span>
        <button
          class="sw"
          :class="{ on: commentsOn }"
          type="button"
          role="switch"
          :aria-checked="commentsOn"
          @click="commentsOn = !commentsOn"
        >
          <i></i>
        </button>
      </div>
      <p class="mt-3 text-[12px] leading-relaxed text-faint">
        关闭评论后前台隐藏评论区，评论接口也会拒绝新评论；字数限制前后端同时生效。
      </p>
    </section>

    <section class="card p-5">
      <h3 class="h-sec mb-4">RSS</h3>
      <div class="kv">
        <span>开启 RSS 订阅</span>
        <button
          class="sw"
          :class="{ on: rssOn }"
          type="button"
          role="switch"
          :aria-checked="rssOn"
          @click="rssOn = !rssOn"
        >
          <i></i>
        </button>
      </div>
      <div class="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
        <div v-for="f in RSS_FIELDS" :key="f.key" class="field !mb-0">
          <label :for="`st-${f.key}`">{{ f.label }}</label>
          <input
            :id="`st-${f.key}`"
            v-model="form[f.key]"
            class="inp"
            :placeholder="f.placeholder"
            :maxlength="f.maxlength"
          />
        </div>
      </div>
      <p class="mt-3 text-[12px] leading-relaxed text-faint">
        /rss.xml 输出最新已发布文章；关闭开关或篇数填 0 时返回 404，默认输出 50 篇。
      </p>
    </section>
  </div>
</template>
