<script setup lang="ts">
import { INTEGRATION_FIELDS, TAB_KEYS } from './fields'
import type { SiteModel } from './useSiteSettings'

const props = defineProps<{ part: 'tavern' | 'cdn' | 'bangumi'; model: SiteModel['integrations'] }>()
const {
  form,
} = props.model
</script>

<template>
    <section v-if="part === 'tavern'" class="card p-5">
      <h3 class="h-sec mb-4">酒馆</h3>
      <div class="field">
        <label for="st-tavern_url">酒馆地址</label>
        <input
          id="st-tavern_url"
          v-model="form.tavern_url"
          class="inp"
          :placeholder="INTEGRATION_FIELDS[0].placeholder"
          :maxlength="INTEGRATION_FIELDS[0].maxlength"
        />
      </div>
      <p class="text-[12px] leading-relaxed text-faint">
        填自托管 SillyTavern 的地址并保存后，顶部导航的 ✨ 图标会进入酒馆，<code>/tavern/</code> 用 iframe
        嵌入该地址；留空则不显示该入口，直接访问只显示未配置提示。支持 http(s)，建议使用 HTTPS（HTTPS
        站点嵌入 http 地址会被浏览器拦截）；保存后无需重新构建，刷新页面即可生效。酒馆反代需允许本站作为父页面
        （不要返回 <code>X-Frame-Options: DENY/SAMEORIGIN</code>，并让 CSP frame-ancestors 包含本站域名）。
      </p>
    </section>

    <section v-else class="card p-5">
      <h3 class="h-sec mb-4">{{ part === 'cdn' ? '静态资源加速' : '番剧时刻表' }}</h3>
      <div class="grid grid-cols-1 gap-4">
        <div v-for="f in INTEGRATION_FIELDS.filter(field => TAB_KEYS[part].includes(field.key))" :key="f.key" class="field !mb-0">
          <label :for="`st-${f.key}`">{{ f.label }}</label>
          <input
            :id="`st-${f.key}`"
            v-model="form[f.key]"
            class="inp"
            :placeholder="f.placeholder"
            :maxlength="f.maxlength"
          />
          <p class="mt-1 text-[12px] leading-relaxed text-faint">{{ f.hint }}</p>
        </div>
      </div>

    </section>
</template>
