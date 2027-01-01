<script setup lang="ts">
import { assetDisplayUrl } from '@/lib/siteConfig'
import AppearanceChoices from './AppearanceChoices.vue'
import { DECOS } from './fields'
import type { SiteModel } from './useSiteSettings'

const props = defineProps<{ part: 'live2d' | 'appearance'; model: SiteModel['appearance'] }>()
const {
  live2d, modelText, modelPreview, modelHint, form, hasAsset, defaultDark,
} = props.model
</script>

<template>
    <section v-if="part === 'live2d'" class="card p-5">
      <h3 class="h-sec mb-4">Live2D 看板娘</h3>
      <div class="kv">
        <span>看板娘</span>
        <button
          aria-label="看板娘"
          class="sw"
          :class="{ on: live2d }"
          type="button"
          role="switch"
          :aria-checked="live2d"
          @click="live2d = !live2d"
        >
          <i></i>
        </button>
      </div>
      <p class="mt-2 text-[12px] leading-relaxed text-faint">
        关掉后前台不再加载 Live2D 的运行时脚本和模型，手机端默认隐藏并可按需展开；后台页面始终不显示看板娘。运行时已内置于仓库
        <code>public/live2d/</code>，无需配置脚本目录；旧的脚本目录配置会被自动忽略。
      </p>

      <div v-if="live2d" class="field mt-4">
        <label for="st-live2d-position">看板娘位置</label>
        <select id="st-live2d-position" v-model="form.live2d_position" class="inp">
          <option value="left">左下角 · 操作按钮在右侧</option>
          <option value="right">右下角 · 操作按钮在左侧</option>
        </select>
      </div>
      <div v-if="live2d" class="field mt-4">
        <label>看板娘模型，一行一个 model3.json 地址</label>
        <textarea
          v-model="modelText"
          class="ta !min-h-[110px]"
          placeholder="/deco/Whale/whale.model3.json"
        ></textarea>
        <p class="mt-2 text-[12px] leading-relaxed text-faint">
          留空使用小鲸鱼（Whale）。支持站内根路径或完整
          http(s) 地址，填多个时点模型旁的换角色按钮可以轮流切换。仓库 <code>public/</code>
          下的模型会自动映射到「扩展服务 → CDN 加速」里配置的资源 CDN 基址，未配置时走站内路径；旧版看板娘模型地址会被自动过滤。
        </p>
        <div v-if="modelPreview.length" class="mt-2 flex flex-wrap gap-1.5">
          <span v-for="(u, i) in modelPreview" :key="i" class="chip" :title="u">
            {{ u.replace(/^https?:\/\//, '').slice(0, 42) }}
          </span>
          <span v-if="modelHint" class="chip">{{ modelHint }}</span>
        </div>
      </div>
    </section>

    <AppearanceChoices v-if="part === 'appearance'" :form="form" />
    <section v-if="part === 'appearance'" class="card p-5">
      <h3 class="h-sec mb-4">装饰插画</h3>
      <div class="grid gap-4 grid-cols-[repeat(auto-fit,minmax(min(100%,248px),1fr))]">
        <div v-for="f in DECOS" :key="f.key" class="field !mb-0">
          <div class="flex min-h-11 items-center justify-between gap-2">
            <label :for="`st-${f.key}`" class="!mb-0">{{ f.label }}</label>
            <button class="btn btn-ghost btn-sm" type="button"
              :aria-label="f.label + (form[f.key] === f.preset ? '清空' : '使用默认图')"
              @click="form[f.key] = form[f.key] === f.preset ? '' : f.preset">
              {{ form[f.key] === f.preset ? '清空' : '使用默认图' }}
            </button>
          </div>
          <input
            :id="`st-${f.key}`"
            v-model="form[f.key]"
            class="inp"
            :placeholder="f.placeholder"
            maxlength="500"
          />
          <img v-if="hasAsset(form[f.key])" :src="assetDisplayUrl(form[f.key])"
            :alt="f.label + '预览'" referrerpolicy="no-referrer"
            class="mt-2 h-24 w-full rounded-md bg-surface-2 object-contain p-2" />
        </div>
      </div>
      <p class="mt-3 text-[12px] leading-relaxed text-faint">
        留空隐藏，建议用透明底图片。头像装饰请留空中间区域，背景插画会平铺全页，页脚剪影会在文字两侧半透明对称显示。
      </p>
    </section>

    <section v-if="part === 'appearance'" class="card p-5">
      <h3 class="h-sec mb-4">默认主题</h3>
      <div class="kv">
        <span>默认暗色模式</span>
        <button
          aria-label="默认暗色模式"
          class="sw"
          :class="{ on: defaultDark }"
          type="button"
          role="switch"
          :aria-checked="defaultDark"
          @click="defaultDark = !defaultDark"
        >
          <i></i>
        </button>
      </div>
      <div class="field mt-4">
        <label for="st-default_hue">默认主题色相</label>
        <input id="st-default_hue" v-model="form.default_hue" class="inp" placeholder="345（0–360，留空用 345）" maxlength="4" />
      </div>
      <p class="mt-3 text-[12px] leading-relaxed text-faint">
        仅影响没有本地外观偏好的首次访问，已有访客自己保存的主题色和亮暗模式不会被覆盖。
      </p>
    </section>
</template>
