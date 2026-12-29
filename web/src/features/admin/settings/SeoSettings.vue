<script setup lang="ts">
import { SEO_FIELDS, VERIFY_FIELDS } from './fields'
import type { SiteModel } from './useSiteSettings'

const props = defineProps<{ model: SiteModel['seo'] }>()
const {
  form,
} = props.model
</script>

<template>
    <section class="card p-5">
      <h3 class="h-sec mb-4">搜索优化</h3>
      <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div v-for="f in SEO_FIELDS" :key="f.key" class="field !mb-0">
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
    </section>

    <section class="card p-5">
      <h3 class="h-sec mb-4">站点验证</h3>
      <div class="grid grid-cols-1 gap-3 md:grid-cols-3">
        <div v-for="f in VERIFY_FIELDS" :key="f.key" class="field !mb-0">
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
        留空不输出；填写后会在前台页面 <code>&lt;head&gt;</code> 输出对应的验证 meta，后台页面不输出。
      </p>
    </section>
</template>
