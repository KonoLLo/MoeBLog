<script setup lang="ts">
import { Eraser, Loader2, Wrench } from 'lucide-vue-next'
import { MAINT_FIELDS } from './fields'
import type { SiteModel } from './useSiteSettings'

const props = defineProps<{ model: SiteModel['maintenance'] }>()
const {
  maintenanceOn, form, clearing, clearCache,
} = props.model
</script>

<template>
  <section class="card maint-box">
    <div class="maint-row">
      <div>
        <h3 class="maint-title"><Wrench />维护模式</h3>
        <p class="maint-note">{{ maintenanceOn ? '保存后访客将看到维护页，管理员仍可访问。' : '关闭时访客可正常浏览本站。' }}</p>
      </div>
      <button aria-label="开启维护模式" class="sw" :class="{ on: maintenanceOn }" type="button"
        role="switch" :aria-checked="maintenanceOn" @click="maintenanceOn = !maintenanceOn"><i></i></button>
    </div>
    <details :open="maintenanceOn" class="maint-inline">
      <summary>编辑维护页提示</summary>
      <div class="maint-fields">
        <div v-for="f in MAINT_FIELDS" :key="f.key" class="field !mb-0">
          <label :for="'st-'+f.key">{{ f.label }}</label>
          <textarea v-if="f.key === 'maintenance_message'" :id="'st-'+f.key" v-model="form[f.key]"
            class="ta !min-h-[80px]" :placeholder="f.placeholder" :maxlength="f.maxlength"></textarea>
          <input v-else :id="'st-'+f.key" v-model="form[f.key]" class="inp" :placeholder="f.placeholder" :maxlength="f.maxlength" />
        </div>
      </div>
    </details>
    <div class="maint-row maint-rule">
      <div>
        <h3 class="maint-title"><Eraser />站点缓存</h3>
        <p class="maint-note">清理后，下次访问会重新读取配置、文章、媒体源和搜索结果。</p>
      </div>
      <button class="btn btn-sm btn-ghost" type="button" :disabled="clearing" @click="clearCache">
        <Loader2 v-if="clearing" class="size-4 animate-spin" />清理缓存
      </button>
    </div>
  </section>
</template>
