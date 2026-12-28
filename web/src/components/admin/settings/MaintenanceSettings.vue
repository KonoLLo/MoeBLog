<script setup lang="ts">
import { Eraser, Loader2 } from 'lucide-vue-next'
import { MAINT_FIELDS } from './fields'
import type { SiteModel } from './useSiteSettings'

const props = defineProps<{ model: SiteModel['maintenance'] }>()
const {
  maintenanceOn, form, clearing, clearCache,
} = props.model
</script>

<template>
  <div
    id="st-panel-maintenance"
    class="st-panel"
    role="tabpanel"
    aria-labelledby="st-tab-maintenance"
    tabindex="0"
  >
    <section class="card mb-4 p-5">
      <h3 class="h-sec mb-4">维护模式</h3>
      <div class="kv">
        <span>开启维护模式</span>
        <button
          class="sw"
          :class="{ on: maintenanceOn }"
          type="button"
          role="switch"
          :aria-checked="maintenanceOn"
          @click="maintenanceOn = !maintenanceOn"
        >
          <i></i>
        </button>
      </div>
      <div class="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
        <div
          v-for="f in MAINT_FIELDS"
          :key="f.key"
          class="field !mb-0"
          :class="{ 'md:col-span-2': f.key === 'maintenance_message' }"
        >
          <label :for="`st-${f.key}`">{{ f.label }}</label>
          <textarea
            v-if="f.key === 'maintenance_message'"
            :id="`st-${f.key}`"
            v-model="form[f.key]"
            class="ta !min-h-[92px]"
            :placeholder="f.placeholder"
            :maxlength="f.maxlength"
          ></textarea>
          <input
            v-else
            :id="`st-${f.key}`"
            v-model="form[f.key]"
            class="inp"
            :placeholder="f.placeholder"
            :maxlength="f.maxlength"
          />
        </div>
      </div>
      <p class="mt-3 text-[12px] leading-relaxed text-faint">
        开启后非管理员访问前台会看到维护提示页（HTTP 503），前台接口返回维护提示；后台
        <code>/admin/</code>、登录接口和已登录管理员不受限。关闭并保存后恢复。
      </p>
    </section>

    <section class="card p-5">
      <h3 class="h-sec mb-4">缓存维护</h3>
      <p class="text-[12.5px] leading-relaxed text-faint">
        清空服务端 KV 缓存：站点配置、文章元信息、漫画/小说源清单、代理规则、播放地址解析、
        首页/豆瓣/搜索缓存等。清完后下一次请求会重新从数据库读取最新配置。
      </p>
      <div class="mt-4 flex flex-wrap items-center gap-2">
        <button class="btn btn-sm btn-ghost" type="button" :disabled="clearing" @click="clearCache">
          <Loader2 v-if="clearing" class="size-4 animate-spin" />
          <Eraser v-else class="size-4" />
          一键清理缓存
        </button>
      </div>
    </section>
  </div>
</template>
