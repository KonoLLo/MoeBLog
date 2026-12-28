<script setup lang="ts">
import { BASIC_FIELDS } from './fields'
import type { SiteModel } from './useSiteSettings'

const props = defineProps<{ model: SiteModel['basic'] }>()
const {
  form,
} = props.model
</script>

<template>
  <div
    id="st-panel-basic"
    class="st-panel"
    role="tabpanel"
    aria-labelledby="st-tab-basic"
    tabindex="0"
  >
    <section class="card p-5">
      <h3 class="h-sec mb-4">站点基础</h3>
      <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div v-for="f in BASIC_FIELDS" :key="f.key" class="field !mb-0">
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
        站点名用于导航栏、页脚、浏览器标题兜底；Logo 显示在导航栏，Favicon 留空用默认图标，两者都支持完整
        http(s) 地址或站内根路径。
      </p>
    </section>
  </div>
</template>
