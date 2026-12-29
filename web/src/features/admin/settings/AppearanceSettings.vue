<script setup lang="ts">
import { assetDisplayUrl } from '@/lib/siteConfig'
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

    <section v-if="part === 'appearance'" class="card p-5">
      <h3 class="h-sec mb-4">装饰插画</h3>
      <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div v-for="f in DECOS" :key="f.key" class="field !mb-0">
          <label :for="`st-${f.key}`">{{ f.label }}</label>
          <input
            :id="`st-${f.key}`"
            v-model="form[f.key]"
            class="inp"
            :placeholder="f.placeholder"
            maxlength="500"
          />
        </div>
      </div>
      <p class="mt-3 text-[12px] leading-relaxed text-faint">
        三格留空就完全不渲染，不会给你留空框。头图立绘建议竖构图、透明底，最高显示 200px；
        背景插画贴在视口右下角、压在内容层下面，属于背景的一部分，不可点击也不会动，
        建议透明底 PNG、宽 280px 以内，窄于 820px 不显示；页脚剪影用透明底 PNG，最高 64px。
      </p>
      <div class="mt-3 flex flex-wrap gap-3">
        <img
          v-for="f in DECOS"
          :key="f.key + '-pv'"
          v-show="hasAsset(form[f.key])"
          :src="assetDisplayUrl(form[f.key])"
          :alt="f.label"
          referrerpolicy="no-referrer"
          class="h-16 rounded-md border border-line bg-surface-2 object-contain"
        />
      </div>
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
