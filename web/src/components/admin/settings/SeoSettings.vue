<script setup lang="ts">
import { SEO_FIELDS, VERIFY_FIELDS } from './fields'
import type { SiteModel } from './useSiteSettings'

const props = defineProps<{ model: SiteModel['seo'] }>()
const {
  form,
} = props.model
</script>

<template>
  <div
    id="st-panel-seo"
    class="st-panel"
    role="tabpanel"
    aria-labelledby="st-tab-seo"
    tabindex="0"
  >
    <section class="card mb-4 p-5">
      <h3 class="h-sec mb-4">SEO</h3>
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
      <p class="mt-3 text-[12px] leading-relaxed text-faint">
        站点地址用于 canonical、robots.txt 和 sitemap.xml；留空时不输出 canonical，robots/sitemap
        使用当前请求域名兜底。站点 Logo 和 Favicon 在「基本设置」中配置。
      </p>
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
  </div>
</template>
