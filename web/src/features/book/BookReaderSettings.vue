<script setup lang="ts">
import { ArrowLeftRight, Check, Download, Minus, NotebookPen, Pause, Play, Plus, Search, TextQuote } from 'lucide-vue-next'
import ReaderSlider from '@/features/reader/ReaderSlider.vue'
import ReaderSettings from '@/features/reader/ReaderSettings.vue'
import type { BookPage } from './useBookPage'

const props = defineProps<{ model: BookPage['reader']; changed: boolean; original: boolean }>()
defineEmits<{cleanup: []; compare: []; notes: [view: 'marks' | 'search']}>()
const { html, loadingChapter } = props.model.session
const { sources } = props.model.registry
const { showSet } = props.model.nav
const { rprefs, R_SIZES, R_LHS, R_BGS, sizeIdx, stepSize, setBg, resetPrefs, savePrefs, perBook, toggleScope } = props.model.prefs
const { isImageReader, pageNumber, pageTotal, jumpPage, playback, readRatio, seek } = props.model.layout
const { auto, wakeAvailable, wakeError } = playback
const { texts, currentSourceName, temporarySource } = props.model.reader
</script>

<template>
  <ReaderSettings v-model="showSet">
    <section v-if="!isImageReader" aria-label="阅读外观">
      <div class="rs-segment" role="group" aria-label="阅读模式">
        <button :aria-pressed="!rprefs.pages" @click="rprefs.pages = false; savePrefs()">滚动</button>
        <button :aria-pressed="rprefs.pages" @click="rprefs.pages = true; savePrefs()">分页</button>
      </div>
      <div class="rs-row">
        字号
        <div class="rs-segment rs-numbers">
          <button aria-label="缩小字号" :disabled="sizeIdx <= 0" @click="stepSize(-1)"><Minus :size="17" /></button>
          <output>{{ rprefs.size }}</output>
          <button aria-label="增大字号" :disabled="sizeIdx >= R_SIZES.length - 1" @click="stepSize(1)"><Plus :size="17" /></button>
        </div>
      </div>
      <div class="rs-row">
        <span>背景<small>{{ R_BGS.find(b => b.id === rprefs.bg)?.name }}</small></span>
        <div class="swatches">
          <button v-for="b in R_BGS" :key="b.id" :title="b.name" :aria-label="b.name"
            :aria-pressed="rprefs.bg === b.id" @click="setBg(b.id)">
            <span :style="{ background: b.color, color: b.id === 'night' ? '#fff' : '#343434' }">
              <Check v-if="rprefs.bg === b.id" :size="17" :stroke-width="2.5" />
            </span>
          </button>
        </div>
      </div>
      <label v-if="rprefs.bg === 'night'" class="rs-row">
        <span>夜间调光<small>{{ rprefs.dim }}%</small></span>
        <ReaderSlider aria-label="夜间调光" :min="0" :max="65" step="5" v-model="rprefs.dim" @change="savePrefs" />
      </label>
      <div class="rs-row">
        字体
        <div class="rs-segment">
          <button :aria-pressed="!rprefs.serif" @click="rprefs.serif = false; savePrefs()">默认</button>
          <button :aria-pressed="rprefs.serif" @click="rprefs.serif = true; savePrefs()">宋体</button>
        </div>
      </div>
      <div class="rs-row">
        行距
        <div class="rs-segment rs-numbers">
          <button v-for="l in R_LHS" :key="l" :aria-pressed="rprefs.lh === l" @click="rprefs.lh = l; savePrefs()">{{ l }}</button>
        </div>
      </div>
    </section>
    <section aria-label="章节操作">
      <div v-if="!isImageReader" class="rs-tools">
        <button class="rs-action" :disabled="!html" @click="$emit('notes', 'marks')"><NotebookPen :size="16" />书签笔记</button>
        <button class="rs-action" :disabled="!html" @click="$emit('notes', 'search')"><Search :size="16" />正文搜索</button>
      </div>
      <div class="rs-tools">
        <button v-if="sources.length > 1" class="rs-action" :disabled="loadingChapter"
          :title="currentSourceName" @click="showSet = false; model.switcher.open()">
          <ArrowLeftRight :size="16" />{{ temporarySource ? '本章换源' : '换源' }}
        </button>
        <button v-if="!isImageReader" class="rs-action" aria-label="正文净化与排版" :disabled="!html" @click="$emit('cleanup')"><TextQuote :size="16" />净化排版</button>
        <button v-if="!isImageReader" class="rs-action rs-icon" aria-label="保存本章" title="保存本章" @click="texts('save')"><Download :size="18" /></button>
      </div>
    </section>
    <section v-if="!isImageReader" aria-label="阅读进度与自动阅读">
      <label v-if="!rprefs.pages" class="rs-row">
        <span>本章进度<small>{{ Math.round(readRatio * 100) }}%</small></span>
        <ReaderSlider aria-label="本章进度" :min="0" :max="100" :model-value="Math.round(readRatio * 100)" @update:model-value="seek" />
      </label>
      <label v-else-if="pageTotal > 1" class="rs-row">
        <span>页码<small>{{ pageNumber }} / {{ pageTotal }}</small></span>
        <ReaderSlider aria-label="跳转到分页" :min="1" :max="pageTotal" :model-value="pageNumber" @update:model-value="jumpPage" />
      </label>
      <div class="rs-row">
        自动阅读
        <button class="rs-action" :aria-pressed="auto" @click="auto = !auto; showSet = false">
          <component :is="auto ? Pause : Play" :size="15" />
          {{ auto ? '停止' : rprefs.pages ? '定时翻页' : '自动滚动' }}
        </button>
      </div>
      <label v-if="rprefs.pages" class="rs-row">
        <span>翻页间隔<small>{{ rprefs.seconds }} 秒</small></span>
        <ReaderSlider aria-label="翻页间隔" :min="2" :max="45" v-model="rprefs.seconds" @change="savePrefs" />
      </label>
      <label v-else class="rs-row">
        <span>滚速<small>{{ rprefs.speed }} 像素/秒</small></span>
        <ReaderSlider aria-label="自动滚动速度" :min="12" :max="120" step="6" v-model="rprefs.speed" @change="savePrefs" />
      </label>
      <button v-if="!rprefs.pages" class="rs-switch" role="switch" :aria-checked="rprefs.continuous"
        @click="rprefs.continuous = !rprefs.continuous; savePrefs()">连续跨章</button>
      <template v-else>
        <label class="rs-row">点击区域
          <select v-model="rprefs.zones" @change="savePrefs">
            <option value="horizontal">左右翻页</option><option value="vertical">上下翻页</option><option value="toolbar">仅显隐上下栏</option>
          </select>
        </label>
        <button class="rs-switch" role="switch" :aria-checked="rprefs.animate" @click="rprefs.animate = !rprefs.animate; savePrefs()">翻页淡入</button>
      </template>
      <button v-if="wakeAvailable" class="rs-switch" role="switch" :aria-checked="rprefs.wake"
        @click="rprefs.wake = !rprefs.wake; savePrefs()">屏幕常亮</button>
      <p v-if="wakeError" role="status" class="rs-note">{{ wakeError }}</p>
    </section>
    <section v-if="!isImageReader">
      <h4>正文净化与排版</h4>
      <button v-if="changed && html" class="rs-switch" role="switch" :aria-checked="original"
        @click="$emit('compare')">显示本章净化前正文</button>
      <label class="rs-row">
        <span>左右边距<small>{{ rprefs.margin ? rprefs.margin + ' px' : '默认' }}</small></span>
        <ReaderSlider aria-label="左右边距" :min="0" :max="72" step="4" v-model="rprefs.margin" @change="savePrefs" />
      </label>
      <label class="rs-row">
        <span>段间距<small>{{ rprefs.spacing }}</small></span>
        <ReaderSlider aria-label="段间距" :min="0" :max="2" step="0.2" v-model="rprefs.spacing" @change="savePrefs" />
      </label>
      <label class="rs-row">段首缩进
        <select v-model.number="rprefs.indent" @change="savePrefs">
          <option :value="-1">跟随正文净化</option>
          <option v-for="n in [0,1,2,3,4]" :key="n" :value="n">{{ n }} 字</option>
        </select>
      </label>
    </section>
    <section v-if="!isImageReader">
      <button class="rs-switch" role="switch" :aria-checked="perBook" @click="toggleScope">单本设置</button>
      <button class="rs-action" @click="resetPrefs">恢复默认</button>
    </section>
  </ReaderSettings>
</template>

<style scoped>
.swatches { display: flex; gap: 3px }
.swatches button { display: grid; place-items: center; width: 44px; height: 44px; border-radius: 50% }
.swatches span {
  display: grid; place-items: center; width: 32px; height: 32px;
  border-radius: 50%; box-shadow: inset 0 0 0 1px #0002;
}
.swatches [aria-pressed="true"] span { outline: 2px solid var(--rs-accent); outline-offset: 2px }
</style>
