<script setup lang="ts">
import { Minus, Plus, X } from 'lucide-vue-next'
import type { BookPage } from './useBookPage'

const props = defineProps<{ model: BookPage['reader']; changed: boolean; original: boolean }>()
defineEmits<{cleanup: []; compare: []; search: []}>()
const { html } = props.model.session
const { showSet } = props.model.nav
const { rprefs, R_SIZES, R_LHS, R_BGS, sizeIdx, stepSize, setBg, resetPrefs, savePrefs, perBook, toggleScope } = props.model.prefs
const { pageNumber, pageTotal, jumpPage, playback, readRatio, seek } = props.model.layout
const { auto, wakeAvailable, wakeError } = playback
const { texts } = props.model.reader
</script>

<template>
  <Transition name="rd-drawer">
    <div v-if="showSet" class="rd-mask" @click.self="showSet = false">
      <aside class="rd-drawer right b-set-drawer" role="dialog" aria-modal="true" aria-label="阅读设置">
        <header class="rd-drawer-head">
          <div class="rd-drawer-title"><h3>阅读设置</h3></div>
          <button class="rd-drawer-close" aria-label="关闭设置" @click="showSet = false"><X class="size-4" /></button>
        </header>
        <div class="rd-drawer-body b-set">
          <div class="b-set-group">
            <button class="b-set-chip" :class="{ on: rprefs.pages }" @click="rprefs.pages = !rprefs.pages; savePrefs()">{{ rprefs.pages ? '切为滚动' : '切为分页' }}</button>
            <button class="b-set-chip" :class="{ on: rprefs.serif }" @click="rprefs.serif = !rprefs.serif; savePrefs()">{{ rprefs.serif ? '默认字体' : '宋体' }}</button>
            <button class="b-set-chip" @click="texts('save')">保存本章</button>
            <button class="b-set-chip" :disabled="!html" @click="$emit('search')">正文搜索</button>
            <button class="b-set-chip" :disabled="!html" @click="$emit('cleanup')">正文净化与排版</button>
            <button v-if="changed && html" class="b-set-chip" @click="$emit('compare')">{{ original ? '查看处理后正文' : '查看原文' }}</button>
          </div>
          <div class="b-set-group">
            <button v-if="!rprefs.pages" class="b-set-chip" :aria-pressed="rprefs.continuous" :class="{on:rprefs.continuous}"
              @click="rprefs.continuous=!rprefs.continuous;savePrefs()">连续跨章</button>
            <button class="b-set-chip" :aria-pressed="auto" :class="{on:auto}" @click="auto=!auto;showSet=false">
              {{ rprefs.pages ? '定时翻页' : '自动滚动' }}
            </button>
            <button class="b-set-chip" :aria-pressed="perBook" :class="{on:perBook}" @click="toggleScope">单本设置</button>
            <button v-if="wakeAvailable" class="b-set-chip" :aria-pressed="rprefs.wake" :class="{on:rprefs.wake}"
              @click="rprefs.wake=!rprefs.wake;savePrefs()">屏幕常亮</button>
            <button v-if="rprefs.pages" class="b-set-chip" :aria-pressed="rprefs.animate" :class="{on:rprefs.animate}"
              @click="rprefs.animate=!rprefs.animate;savePrefs()">翻页淡入</button>
          </div>
          <p v-if="wakeError" role="status" class="b-set-hint">{{ wakeError }}</p>
          <label v-if="rprefs.pages" class="b-set-row">
            <span class="b-set-label">翻页间隔 · {{ rprefs.seconds }} 秒</span>
            <input aria-label="翻页间隔" type="range" min="2" max="45" step="1" v-model.number="rprefs.seconds" @change="savePrefs">
          </label>
          <label v-else class="b-set-row">
            <span class="b-set-label">滚速 · {{ rprefs.speed }} 像素/秒</span>
            <input aria-label="自动滚动速度" type="range" min="12" max="120" step="6" v-model.number="rprefs.speed" @change="savePrefs">
          </label>
          <label v-if="!rprefs.pages" class="b-set-row">
            <span class="b-set-label">本章进度 · {{ Math.round(readRatio*100) }}%</span>
            <input aria-label="本章进度" type="range" min="0" max="100" :value="Math.round(readRatio*100)" @input="seek(($event.target as HTMLInputElement).valueAsNumber)">
          </label>
          <label class="b-set-row">
            <span class="b-set-label">左右边距 · {{ rprefs.margin ? rprefs.margin+' px' : '默认' }}</span>
            <input aria-label="左右边距" type="range" min="0" max="72" step="4" v-model.number="rprefs.margin" @change="savePrefs">
          </label>
          <label class="b-set-row"><span class="b-set-label">段首缩进</span>
            <select v-model.number="rprefs.indent" @change="savePrefs"><option :value="-1">跟随正文净化</option>
              <option v-for="n in [0,1,2,3,4]" :key="n" :value="n">{{ n }} 字</option>
            </select>
          </label>
          <label v-if="rprefs.pages" class="b-set-row"><span class="b-set-label">点击区域</span>
            <select v-model="rprefs.zones" @change="savePrefs"><option value="horizontal">左右翻页</option>
              <option value="vertical">上下翻页</option><option value="toolbar">仅显隐工具栏</option>
            </select>
          </label>
          <label v-if="rprefs.bg==='night'" class="b-set-row"><span class="b-set-label">夜间调光 · {{ rprefs.dim }}%</span>
            <input aria-label="夜间调光" type="range" min="0" max="65" step="5" v-model.number="rprefs.dim" @change="savePrefs">
          </label>
          <p v-if="rprefs.pages" class="b-set-hint">左右滑动翻页 · 轻点中间显隐工具栏</p>
          <div v-if="rprefs.pages && pageTotal > 1" class="b-set-row">
            <span class="b-set-label">{{ pageNumber }}/{{ pageTotal }} 页</span>
            <input aria-label="跳转到分页" type="range" min="1" :max="pageTotal" :value="pageNumber" @input="jumpPage(($event.target as HTMLInputElement).valueAsNumber)" />
          </div>
          <div class="b-set-row">
            <span class="b-set-label">段间距</span>
            <input aria-label="段间距" type="range" min="0" max="2" step="0.2" v-model.number="rprefs.spacing" @change="savePrefs" />
          </div>
          <div class="b-set-row">
            <span class="b-set-label">字号</span>
            <div class="b-seg">
              <button aria-label="缩小字号" :disabled="sizeIdx <= 0" @click="stepSize(-1)">
                <Minus class="size-4" />
              </button>
              <span class="b-val">{{ rprefs.size }}</span>
              <button aria-label="增大字号" :disabled="sizeIdx >= R_SIZES.length - 1" @click="stepSize(1)">
                <Plus class="size-4" />
              </button>
            </div>
          </div>
          <div class="b-set-row">
            <span class="b-set-label">行距</span>
            <div class="b-seg">
              <button
                v-for="l in R_LHS"
                :key="l"
                :class="{ on: rprefs.lh === l }"
                @click="rprefs.lh = l; savePrefs()"
              >
                {{ l }}
              </button>
            </div>
          </div>
          <div class="b-set-row">
            <span class="b-set-label">背景</span>
            <div class="b-seg">
              <button
                v-for="b in R_BGS"
                :key="b.id"
                class="b-swatch"
                :class="{ on: rprefs.bg === b.id }"
                :style="{ background: b.color }"
                :title="b.name"
                :aria-label="b.name"
                :aria-pressed="rprefs.bg === b.id"
                @click="setBg(b.id)"
              ></button>
              <span class="b-val">{{ R_BGS.find((b) => b.id === rprefs.bg)?.name }}</span>
            </div>
          </div>
          <div class="b-set-footer">
            <button class="b-reset" @click="resetPrefs">恢复默认</button>
          </div>
        </div>
      </aside>
    </div>
  </Transition>
</template>

<style scoped>
.b-set-row select { max-width: 60%; padding: 5px 8px; background: var(--rd-input-bg); color: var(--rd-text); border-radius: 6px; }
.b-set {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding-top: 16px;
  padding-bottom: 20px;
}
.b-set-group {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.b-set-chip {
  min-height: 36px;
  padding: 0 14px;
  border: 1px solid var(--rd-btn-border);
  border-radius: 9px;
  background: var(--rd-btn-bg);
  color: var(--rd-text);
  font-size: 13px;
  font-weight: 500;
  transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}
.b-set-chip:hover {
  background: var(--rd-btn-bg-hover);
}
.b-set-chip.on {
  border-color: var(--rd-active-border);
  background: var(--rd-active-bg);
  color: var(--rd-active-text);
}
.b-set-hint {
  text-align: center;
  font-size: 12px;
  line-height: 1.5;
  color: var(--rd-muted);
}
.b-set-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 40px;
}
.b-set-label {
  flex: none;
  font-size: 13px;
  color: var(--rd-muted);
}
.b-set-row input[type="range"] {
  flex: 1;
  min-width: 0;
  height: 32px;
  accent-color: var(--b-accent);
}
.b-seg {
  display: flex;
  align-items: center;
  gap: 6px;
}
.b-seg button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 36px;
  height: 34px;
  padding: 0 10px;
  border: 1px solid var(--rd-btn-border);
  border-radius: 8px;
  background: var(--rd-btn-bg);
  color: var(--rd-text);
  font-size: 12.5px;
  font-weight: 600;
  transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}
.b-seg button:hover:not(:disabled) {
  background: var(--rd-btn-bg-hover);
}
.b-seg button.on {
  border-color: var(--rd-active-border);
  background: var(--rd-active-bg);
  color: var(--rd-active-text);
}
.b-seg button:disabled {
  opacity: 0.35;
}
.b-val {
  min-width: 36px;
  text-align: center;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--rd-text);
}
.b-seg .b-swatch {
  width: 32px;
  min-width: 32px;
  height: 32px;
  padding: 0;
  border: 2px solid var(--rd-btn-border);
  border-radius: 999px;
  box-shadow: inset 0 0 0 1px rgba(127, 127, 127, 0.16);
}
.b-seg .b-swatch.on {
  border-color: var(--b-accent);
  box-shadow: 0 0 0 2px var(--rd-active-bg);
}
.b-set-footer {
  display: flex;
  padding-top: 2px;
}
.b-reset {
  height: 34px;
  padding: 0 14px;
  border: 1px solid var(--rd-btn-border);
  border-radius: 8px;
  background: var(--rd-btn-bg);
  color: var(--rd-muted);
  font-size: 12.5px;
  font-weight: 600;
  transition: background-color 0.15s ease, color 0.15s ease;
}
.b-reset:hover {
  background: var(--rd-btn-bg-hover);
  color: var(--rd-text);
}

@media (max-width: 640px), (max-height: 500px) and (max-width: 960px) {
  .b-set-chip {
    min-height: 40px;
  }
  .b-seg button {
    min-width: 40px;
    height: 38px;
  }
  .b-seg .b-swatch {
    width: 36px;
    min-width: 36px;
    height: 36px;
  }
  .b-set-row input[type="range"] {
    height: 38px;
  }
  .b-reset {
    height: 38px;
  }
}
</style>
