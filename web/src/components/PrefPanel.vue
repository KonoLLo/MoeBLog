<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { ImageOff, Layers, Maximize2, PictureInPicture2, RotateCcw, X } from 'lucide-vue-next'
import { prefs, resetPrefs, HUE_PRESETS, type Wallpaper } from '@/lib/prefs'
import { ui } from '@/lib/ui'

const TABS = [
  { id: 'look', name: '外观' },
  { id: 'wall', name: '壁纸' },
  { id: 'fx', name: '特效' },
] as const

const WALLPAPERS: { id: Wallpaper; name: string; icon: any }[] = [
  { id: 'solid', name: '纯色背景', icon: ImageOff },
  { id: 'banner', name: '横幅壁纸', icon: PictureInPicture2 },
  { id: 'full', name: '全屏壁纸', icon: Maximize2 },
  { id: 'transparent', name: '全屏透明', icon: Layers },
]

const tab = ref<'look' | 'wall' | 'fx'>('look')

// 点面板和按钮以外的地方就收起
function onDocClick(e: MouseEvent) {
  if (!ui.pref) return
  if ((e.target as HTMLElement).closest('[data-pref-wrap]')) return
  ui.pref = false
}

onMounted(() => document.addEventListener('click', onDocClick))
onBeforeUnmount(() => document.removeEventListener('click', onDocClick))
</script>

<template>
  <Transition name="pop">
    <div
      v-if="ui.pref"
      class="pref-panel absolute right-0 top-[calc(100%+12px)] z-50 w-[320px] float"
    >
      <!-- 标签页 -->
      <div class="flex items-center gap-1 border-b border-line px-2 pt-1">
        <button
          v-for="t in TABS"
          :key="t.id"
          class="tab"
          :class="{ on: tab === t.id }"
          @click="tab = t.id"
        >
          {{ t.name }}
        </button>
        <button class="ico !size-8 ml-auto" title="恢复默认" @click="resetPrefs">
          <RotateCcw class="size-4" />
        </button>
        <button class="ico !size-8" title="关闭" @click="ui.pref = false">
          <X class="size-4" />
        </button>
      </div>

      <div class="p-4">
        <!-- ===== 外观 ===== -->
        <template v-if="tab === 'look'">
          <div class="sec">
            <div class="sec-h">
              <i></i>主题色相
              <span class="val">{{ prefs.hue }}</span>
            </div>
            <input v-model.number="prefs.hue" type="range" min="0" max="360" class="hue-range" />
            <div class="mt-2.5 grid grid-cols-6 gap-1.5">
              <button
                v-for="p in HUE_PRESETS"
                :key="p.hue"
                class="grid h-8 place-items-center rounded-[var(--r-xs)] border text-[10px] font-bold text-white transition-all"
                :class="prefs.hue === p.hue ? 'border-primary ring-2 ring-primary/30' : 'border-transparent hover:opacity-90'"
                :title="p.name"
                :style="{ background: `oklch(62% 0.185 ${p.hue})` }"
                @click="prefs.hue = p.hue"
              >
                {{ p.name }}
              </button>
            </div>
          </div>

          <div class="sec !mb-0">
            <div class="sec-h"><i></i>卡片样式</div>
            <div class="space-y-1">
              <label class="sw-row">
                <span>卡片边框和阴影</span>
                <button type="button" role="switch" class="sw" :class="{ on: prefs.border }" @click="prefs.border = !prefs.border"><i></i></button>
              </label>
              <label class="sw-row">
                <span>卡片跟随主题色</span>
                <button type="button" role="switch" class="sw" :class="{ on: prefs.tint }" @click="prefs.tint = !prefs.tint"><i></i></button>
              </label>
              <label class="sw-row">
                <span>高级材质</span>
                <button type="button" role="switch" class="sw" :class="{ on: prefs.glass }" @click="prefs.glass = !prefs.glass"><i></i></button>
              </label>
            </div>
          </div>
        </template>

        <!-- ===== 壁纸 ===== -->
        <template v-else-if="tab === 'wall'">
          <div class="sec">
            <div class="sec-h"><i></i>壁纸模式</div>
            <div class="grid grid-cols-2 gap-2">
              <button
                v-for="w in WALLPAPERS"
                :key="w.id"
                class="opt"
                :class="{ on: prefs.wallpaper === w.id }"
                @click="prefs.wallpaper = w.id"
              >
                <component :is="w.icon" class="size-4" />{{ w.name }}
              </button>
            </div>
          </div>

          <!-- 只在「全屏透明」下出现：这一档才有半透明卡片可调 -->
          <div v-if="prefs.wallpaper === 'transparent'" class="sec">
            <div class="sec-h">
              <i></i>卡片透明度
              <span class="val">{{ Math.round(prefs.cardAlpha * 100) }}%</span>
            </div>
            <input v-model.number="prefs.cardAlpha" type="range" min="0.3" max="1" step="0.05" class="hue-range alpha-range" />
            <p class="mt-2 text-[11.5px] leading-relaxed text-faint">
              配合「外观 → 高级材质」才有磨砂，只拖这根则是纯色半透。
            </p>
          </div>

          <div class="sec !mb-0">
            <div class="sec-h"><i></i>壁纸设置</div>
            <div class="space-y-1">
              <label class="sw-row">
                <span>波浪</span>
                <button type="button" role="switch" class="sw" :class="{ on: prefs.wave }" @click="prefs.wave = !prefs.wave"><i></i></button>
              </label>
              <label class="sw-row">
                <span>头图轮播</span>
                <button type="button" role="switch" class="sw" :class="{ on: prefs.carousel }" @click="prefs.carousel = !prefs.carousel"><i></i></button>
              </label>
            </div>
          </div>
        </template>

        <!-- ===== 特效 ===== -->
        <template v-else>
          <div class="sec !mb-0">
            <div class="sec-h"><i></i>特效设置</div>
            <div class="space-y-1">
              <label class="sw-row">
                <span>樱花特效</span>
                <button type="button" role="switch" class="sw" :class="{ on: prefs.petals }" @click="prefs.petals = !prefs.petals"><i></i></button>
              </label>
              <label class="sw-row">
                <span>头图天空装饰</span>
                <button type="button" role="switch" class="sw" :class="{ on: prefs.decor }" @click="prefs.decor = !prefs.decor"><i></i></button>
              </label>
            </div>
          </div>
        </template>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
/*
 * 照 Ethereal 的 .user-panel 补视口感：它写的是 max-width: calc(100vw - 2rem)
 * 加 max-height: calc(100vh - 6rem) + overflow-y:auto + overscroll-behavior:contain。
 * 我们原来只有固定 320px 宽、没有高度上限：窄屏会顶出视口左边界，
 * 矮屏（手机横屏、笔记本缩窗口）「壁纸／特效」两栏的底部内容直接被裁掉且滚不到。
 * overflow-x 必须显式 hidden：只写 overflow-y 会让 visible 轴被算成 auto，
 * 色相滑块 hover 时 scale(1.18) 会顶出横向滚动条。
 */
.pref-panel {
  max-width: calc(100vw - 2rem);
  max-height: calc(100vh - 6rem);
  overflow: hidden auto;
  overscroll-behavior: contain;
}

.tab {
  position: relative;
  height: 38px;
  padding-inline: 12px;
  color: var(--dim);
  font-size: 14px;
  font-weight: 600;
  transition: color 0.2s ease;
}
.tab:hover {
  color: var(--text);
}
.tab.on {
  color: var(--primary);
}
.tab.on::after {
  content: '';
  position: absolute;
  inset-inline: 10px;
  bottom: 0;
  height: 2.5px;
  border-radius: 99px;
  background: var(--primary);
}

.sec {
  margin-bottom: 18px;
}
.sec-h {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
  font-size: 14px;
  font-weight: 700;
}
.sec-h i {
  width: 3.5px;
  height: 14px;
  border-radius: 99px;
  background: linear-gradient(var(--primary), var(--accent));
}
.sec-h .val {
  margin-left: auto;
  padding: 1px 9px;
  border-radius: var(--r-xs);
  background: var(--primary-soft);
  color: var(--primary-deep);
  font-family: var(--font-code);
  font-size: 12px;
  font-weight: 700;
}

.opt {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  height: 38px;
  border: 1px solid var(--line);
  border-radius: var(--r-s);
  background: var(--surface-2);
  color: var(--dim);
  font-size: 13.5px;
  font-weight: 600;
  transition: all 0.2s var(--ease-out);
}
.opt:hover {
  border-color: var(--primary-line);
  color: var(--primary-deep);
}
.opt.on {
  border-color: var(--primary);
  background: var(--primary);
  color: var(--on-primary);
}

.sw-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 10px;
  border-radius: var(--r-s);
  background: var(--surface-2);
  font-size: 13.5px;
  color: var(--dim);
  cursor: pointer;
}

/* 滑轨本身画一圈色相，拖到哪就是哪个颜色 */
.hue-range {
  -webkit-appearance: none;
  appearance: none;
  width: 100%;
  height: 12px;
  border-radius: 999px;
  background: linear-gradient(
    to right,
    oklch(62% 0.185 0),
    oklch(62% 0.185 60),
    oklch(62% 0.185 120),
    oklch(62% 0.185 180),
    oklch(62% 0.185 240),
    oklch(62% 0.185 300),
    oklch(62% 0.185 360)
  );
  cursor: pointer;
}
.hue-range::-webkit-slider-thumb {
  -webkit-appearance: none;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: #fff;
  border: 3px solid var(--primary);
  box-shadow: var(--sh-2);
  transition: transform 0.2s var(--ease);
}
.hue-range::-webkit-slider-thumb:hover {
  transform: scale(1.18);
}
.hue-range::-moz-range-thumb {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: #fff;
  border: 3px solid var(--primary);
  box-shadow: var(--sh-2);
}

/* 透明度滑块不套色相环，改成「越右越实」，读数才和名字对得上。
   滑轨本身是透明的，靠一圈内描边才看得见边界 */
.alpha-range {
  background: linear-gradient(to right, transparent, var(--color-primary));
  box-shadow: inset 0 0 0 1px var(--line);
}
</style>
