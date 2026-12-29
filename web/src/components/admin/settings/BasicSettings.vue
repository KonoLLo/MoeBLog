<script setup lang="ts">
import { BASIC_FIELDS } from './fields'
import type { SiteModel } from './useSiteSettings'

const props = defineProps<{ model: SiteModel['basic'] }>()
const {
  form,
} = props.model
</script>

<template>
    <section class="card p-5">
      <h3 class="h-sec mb-4">基本信息</h3>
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
        站点地址用于搜索引擎收录和站点地图。Logo 和 Favicon 支持完整网址或站内根路径。
      </p>
    </section>
</template>
