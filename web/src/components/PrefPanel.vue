<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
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

// 面板挂在 body 下，桌面端按触发按钮的位置算 fixed 坐标
const anchor = ref({ top: 76, right: 16 })
const anchorStyle = computed(() => ({
  '--pref-top': `${anchor.value.top}px`,
  '--pref-right': `${anchor.value.right}px`,
}))

function place() {
  const el = document.querySelector<HTMLElement>('[data-pref-wrap]')
  if (!el) return
  const r = el.getBoundingClientRect()
  anchor.value = {
    top: Math.round(r.bottom + 12),
    right: Math.max(16, Math.round(window.innerWidth - r.right)),
  }
}

watch(
  () => ui.pref,
  async (open) => {
    if (!open) return
    place()
    await nextTick()
    place()
  },
)

// 点面板和按钮以外的地方就收起
function onDocClick(e: MouseEvent) {
  if (!ui.pref) return
  if ((e.target as Element | null)?.closest?.('[data-pref-wrap]')) return
  ui.pref = false
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && ui.pref) ui.pref = false
}

function onResize() {
  if (ui.pref) place()
}

onMounted(() => {
  document.addEventListener('click', onDocClick)
  document.addEventListener('keydown', onKeydown)
  window.addEventListener('resize', onResize)
})
onBeforeUnmount(() => {
  document.removeEventListener('click', onDocClick)
  document.removeEventListener('keydown', onKeydown)
  window.removeEventListener('resize', onResize)
})
</script>

<template>
  <Teleport to="body">
    <Transition name="pref-fade">
      <div v-if="ui.pref" class="pref-backdrop" aria-hidden="true" @click="ui.pref = false"></div>
    </Transition>
    <Transition name="ui-menu">
      <div
        v-if="ui.pref"
        class="pref-panel float"
        :style="anchorStyle"
        role="dialog"
        aria-label="外观设置"
        @click.stop
      >
      <!-- 标签页 -->
      <div class="flex items-center gap-1 border-b border-line px-2 pt-1">
        <button
          v-for="t in TABS"
          :key="t.id"
          class="tab"
          :class="{ on: tab === t.id }"
          :aria-pressed="tab === t.id"
          @click="tab = t.id"
        >
          {{ t.name }}
        </button>
        <button class="ico ml-auto" title="恢复默认" @click="resetPrefs">
          <RotateCcw class="size-4" />
        </button>
        <button class="ico" title="关闭" @click="ui.pref = false">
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
                <button type="button" role="switch" class="sw" :class="{ on: prefs.border }" :aria-checked="prefs.border" aria-label="卡片边框和阴影" @click="prefs.border = !prefs.border"><i></i></button>
              </label>
              <label class="sw-row">
                <span>卡片跟随主题色</span>
                <button type="button" role="switch" class="sw" :class="{ on: prefs.tint }" :aria-checked="prefs.tint" aria-label="卡片跟随主题色" @click="prefs.tint = !prefs.tint"><i></i></button>
              </label>
              <label class="sw-row">
                <span>高级材质</span>
                <button type="button" role="switch" class="sw" :class="{ on: prefs.glass }" :aria-checked="prefs.glass" aria-label="高级材质" @click="prefs.glass = !prefs.glass"><i></i></button>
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
            <input v-model.number="prefs.cardAlpha" aria-label="卡片透明度" type="range" min="0.3" max="1" step="0.05" class="hue-range alpha-range" />
            <p class="mt-2 text-[11.5px] leading-relaxed text-faint">
              数值越低越透明，100% 为不透明。开启「高级材质」可叠加磨砂效果。
            </p>
          </div>

          <div class="sec !mb-0">
            <div class="sec-h"><i></i>壁纸设置</div>
            <div class="space-y-1">
              <label v-if="prefs.wallpaper === 'banner'" class="sw-row">
                <span>波浪</span>
                <button type="button" role="switch" class="sw" :class="{ on: prefs.wave }" :aria-checked="prefs.wave" aria-label="波浪" @click="prefs.wave = !prefs.wave"><i></i></button>
              </label>
              <label class="sw-row">
                <span>头图轮播</span>
                <button type="button" role="switch" class="sw" :class="{ on: prefs.carousel }" :aria-checked="prefs.carousel" aria-label="头图轮播" @click="prefs.carousel = !prefs.carousel"><i></i></button>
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
                <button type="button" role="switch" class="sw" :class="{ on: prefs.petals }" :aria-checked="prefs.petals" aria-label="樱花特效" @click="prefs.petals = !prefs.petals"><i></i></button>
              </label>
              <label class="sw-row">
                <span>头图天空装饰</span>
                <button type="button" role="switch" class="sw" :class="{ on: prefs.decor }" :aria-checked="prefs.decor" aria-label="头图天空装饰" @click="prefs.decor = !prefs.decor"><i></i></button>
              </label>
            </div>
          </div>
        </template>
      </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
/*
 * 面板挂到 body 后用 fixed 定位：桌面端按触发按钮算坐标、贴右展开；
 * 移动端（lg 以下，与手机端导航菜单同一断点）改成从导航栏下方弹出的面板，
 * 同宽、同圆角、同间距，加遮罩，点面板外/关闭按钮/Esc 收起。
 * overflow-x 必须显式 hidden：只写 overflow-y 会让 visible 轴被算成 auto，
 * 色相滑块 hover 时 scale(1.18) 会顶出横向滚动条。
 */
.pref-panel {
  position: fixed;
  z-index: 60;
  top: var(--pref-top, 76px);
  right: var(--pref-right, 16px);
  width: 320px;
  max-width: calc(100vw - 2rem);
  max-height: calc(100vh - var(--pref-top, 76px) - 16px);
  max-height: calc(100dvh - var(--pref-top, 76px) - 16px);
  overflow: hidden auto;
  overscroll-behavior: contain;
}

.pref-backdrop {
  display: none;
}

.pref-fade-enter-active,
.pref-fade-leave-active {
  transition: opacity var(--dur-normal) ease;
}
.pref-fade-enter-from,
.pref-fade-leave-to {
  opacity: 0;
}

@media (max-width: 1023px) {
  .pref-backdrop {
    display: block;
    position: fixed;
    inset: 0;
    z-index: 55;
    background: rgb(0 0 0 / 0.42);
    backdrop-filter: blur(2px);
    -webkit-backdrop-filter: blur(2px);
  }
  .pref-panel {
    /* 顶距 12 + 导航高 52 + 间距 8 = 72px，与导航栏下的手机菜单对齐 */
    top: 4.5rem;
    right: clamp(16px, 3vw, 36px);
    left: clamp(16px, 3vw, 36px);
    width: auto;
    max-width: none;
    max-height: calc(100vh - 4.5rem - 16px);
    max-height: calc(100dvh - 4.5rem - 16px);
  }
}

.tab {
  position: relative;
  min-height: var(--touch-target);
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
  min-height: var(--touch-target);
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
