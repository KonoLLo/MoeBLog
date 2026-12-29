<script setup lang="ts">
import { ANALYTICS_FIELDS, CUSTOM_FIELDS } from './fields'
import type { SiteModel } from './useSiteSettings'

const props = defineProps<{ part: 'seo' | 'code' | 'video'; model: SiteModel['code'] }>()
const {
  analyticsOn, form, customCodeOn, adFilterCode,
} = props.model
</script>

<template>
    <section v-if="part === 'seo'" class="card p-5">
      <h3 class="h-sec mb-4">统计代码</h3>
      <div class="kv">
        <span>在前台注入统计代码</span>
        <button
          aria-label="在前台注入统计代码"
          class="sw"
          :class="{ on: analyticsOn }"
          type="button"
          role="switch"
          :aria-checked="analyticsOn"
          @click="analyticsOn = !analyticsOn"
        >
          <i></i>
        </button>
      </div>
      <div class="mt-4 grid grid-cols-1 gap-4">
        <div v-for="f in ANALYTICS_FIELDS" :key="f.key" class="field !mb-0">
          <label :for="`st-${f.key}`">{{ f.label }}</label>
          <textarea
            :id="`st-${f.key}`"
            v-model="form[f.key]"
            class="ta !min-h-[120px] font-mono text-[12.5px]"
            :placeholder="f.placeholder"
            maxlength="20000"
          ></textarea>
          <p class="mt-1 text-[12px] leading-relaxed text-faint">{{ f.hint }}</p>
        </div>
      </div>
      <p class="mt-3 text-[12px] leading-relaxed text-faint">
        仅在开关开启且访问前台页面时注入；后台页面、酒馆工作区和关闭开关时都不会输出。保存后最迟一分钟生效，
        可到「维护与缓存」一键清理缓存加速。
      </p>
    </section>

    <section v-if="part === 'code'" class="card p-5">
      <h3 class="h-sec mb-4">自定义 CSS / JS</h3>
      <div class="kv">
        <span>在前台注入自定义样式和脚本</span>
        <button
          aria-label="在前台注入自定义样式和脚本"
          class="sw"
          :class="{ on: customCodeOn }"
          type="button"
          role="switch"
          :aria-checked="customCodeOn"
          @click="customCodeOn = !customCodeOn"
        >
          <i></i>
        </button>
      </div>
      <div class="mt-4 grid grid-cols-1 gap-4">
        <div v-for="f in CUSTOM_FIELDS" :key="f.key" class="field !mb-0">
          <label :for="`st-${f.key}`">{{ f.label }}</label>
          <textarea
            :id="`st-${f.key}`"
            v-model="form[f.key]"
            class="ta !min-h-[120px] font-mono text-[12.5px]"
            :placeholder="f.placeholder"
            maxlength="20000"
          ></textarea>
          <p class="mt-1 text-[12px] leading-relaxed text-faint">{{ f.hint }}</p>
        </div>
      </div>
      <p class="mt-3 text-[12px] leading-relaxed text-faint">
        与统计代码独立开关；只在开关开启且访问前台页面时注入，后台页面不会加载。
      </p>
    </section>

    <section v-if="part === 'video'" class="card p-5">
      <h3 class="h-sec mb-4">自定义过滤规则</h3>
      <p class="mb-3 text-[12.5px] leading-relaxed text-faint">
        内置规则已经在用：丢掉地址含广告关键字（sponsor、/ad/、/ads/、advert、advertisement、/adjump、redtraffic）的分段，
        并跳过 #EXT-X-DISCONTINUITY。填了这里就以你的代码为准，内置规则不再介入。
      </p>

      <div class="field">
        <label :for="'st-ad-filter-code'">过滤脚本（可选）</label>
        <textarea
          id="st-ad-filter-code"
          v-model="adFilterCode"
          class="ta !min-h-[130px] font-mono text-[12.5px]"
          placeholder="function run(m3u8) {
    return m3u8.split('\n').filter(function (l) {
      return !/xxx\.ts/.test(l)
    }).join('\n')
  }"
        ></textarea>
        <p class="mt-2 text-[12px] leading-relaxed text-faint">
          要定义 <code>function run(m3u8)</code>，返回处理后的播放列表字符串。留空、执行报错、或者返回值不像播放列表，
          都会自动退回内置规则，不会把流清空。
        </p>
        <p class="mt-1 text-[12px] leading-relaxed text-faint">
          这段代码会随站点配置下发给每个访客，控制在几 KB 内；改完最迟一分钟生效。
        </p>
      </div>
    </section>
</template>
