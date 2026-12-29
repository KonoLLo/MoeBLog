<script setup lang="ts">
import SelectMenu from '@/components/SelectMenu.vue'
import { PROFILE_FIELDS, STATUS_OPTIONS, SOCIALS, HITOKOTO } from './fields'
import type { SiteModel } from './useSiteSettings'

const props = defineProps<{ part: 'basic' | 'layout' | 'quote'; model: SiteModel['profile'] }>()
const {
  form, statusOn, statusCur, curStatus,
} = props.model
</script>

<template>
    <section v-if="part === 'basic'" class="card p-5">
      <h3 class="h-sec mb-4">个人资料</h3>
      <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div v-for="f in PROFILE_FIELDS" :key="f.key" class="field !mb-0">
          <label :for="`st-${f.key}`">{{ f.label }}</label>
          <input
            :id="`st-${f.key}`"
            v-model="form[f.key]"
            class="inp"
            :placeholder="f.placeholder"
            maxlength="300"
          />
        </div>
      </div>
      <p class="mt-3 text-[12px] leading-relaxed text-faint">
        头像留空时，侧栏显示默认头像，关于页显示站点 Logo。「头像点击跳转」支持站内路径或完整链接。
      </p>
    </section>

    <section v-if="part === 'basic'" class="card p-5">
      <h3 class="h-sec mb-4">社交账号</h3>
      <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div v-for="f in SOCIALS" :key="f.key" class="field !mb-0">
          <label :for="`st-${f.key}`">{{ f.label }}</label>
          <input
            :id="`st-${f.key}`"
            v-model="form[f.key]"
            class="inp"
            :placeholder="f.placeholder"
            maxlength="300"
          />
        </div>
      </div>
      <p class="mt-3 text-[12px] leading-relaxed text-faint">
        社交链接显示在侧栏个人卡和关于页，留空即可隐藏。页脚的 GitHub 固定指向 MoeBLog 项目仓库。
      </p>
    </section>

    <section v-if="part === 'layout'" class="card p-5">
      <h3 class="h-sec mb-4">在线状态</h3>
      <div class="kv">
        <span>显示状态徽章</span>
        <button
          aria-label="显示状态徽章"
          class="sw"
          :class="{ on: statusOn }"
          type="button"
          role="switch"
          :aria-checked="statusOn"
          @click="statusOn = !statusOn"
        >
          <i></i>
        </button>
      </div>
      <template v-if="statusOn">
        <div class="field mt-4">
          <label>当前状态</label>
          <SelectMenu v-model="statusCur" block :options="STATUS_OPTIONS" />
        </div>
        <div class="field">
          <label>{{ curStatus.n }}的文案</label>
          <input
            v-model="form[curStatus.key]"
            class="inp"
            :placeholder="curStatus.n"
            maxlength="10"
          />
        </div>
      </template>
      <p class="mt-3 text-[12px] leading-relaxed text-faint">
        徽章显示在侧栏昵称右侧，鼠标悬停能看到文案；每种状态的文案都随配置保存，登录后台后在侧栏直接点徽章也能切换。
      </p>
    </section>

    <section v-if="part === 'quote'" class="card p-5">
      <h3 class="h-sec mb-4">每日一言</h3>
      <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div v-for="f in HITOKOTO" :key="f.key" class="field !mb-0">
          <label :for="`st-${f.key}`">{{ f.label }}</label>
          <input
            :id="`st-${f.key}`"
            v-model="form[f.key]"
            class="inp"
            :placeholder="f.placeholder"
            maxlength="300"
          />
        </div>
      </div>
      <p class="mt-3 text-[12px] leading-relaxed text-faint">
        接口不通或超时就用「获取失败文案」顶上，侧栏不会出现空白块。
      </p>
    </section>
</template>
