<script setup lang="ts">
import { computed, defineAsyncComponent } from 'vue'
import { ArrowLeft, ChevronsLeft, ChevronsRight, LayoutGrid, Loader2, Moon, Settings2, Sun, ArrowLeftRight, NotebookPen } from 'lucide-vue-next'
import BookReaderDirectory from './BookReaderDirectory.vue'
import BookReaderSettings from './BookReaderSettings.vue'
import { useChapterCleanup } from './useChapterCleanup'
import BookCleanupDialog from './BookCleanupDialog.vue'
import { useBookAnnotations } from './useBookAnnotations'
import BookAnnotationDialog from './BookAnnotationDialog.vue'
import type { BookPage } from './useBookPage'

const ReaderImage=defineAsyncComponent(()=>import('@/components/ComicImage.vue'))
const props = defineProps<{ model: BookPage['reader'] }>()
const { err, chromeVisible, showToc, showSet, cleaning, switching } = props.model.nav
const cleanup=useChapterCleanup(props.model)
const { streamDisplay, display, indent, changed, original, selection, dialogContext, dialogHtml, dialogSource, settings, initial, open, apply } = cleanup
const {annotating}=props.model.nav
const notes=useBookAnnotations(props.model,cleanup)
const { sources } = props.model.registry
const { book } = props.model.detail
const { shownChapterTitle, curChapter, loadingChapter, html, imagePages } = props.model.session
const {
  readerPaged, showTop, scrollTop, pageNumber, pageTotal, progressPct, isImageReader, bookTap,
  beginSwipe, finishSwipe, cancelSwipe, queuePosition, seek, readRatio, playback,
} = props.model.layout
const { rprefs, isNight, toggleNight } = props.model.prefs
const { openSettings, pendingStep, cancelTurn, read, previousReadable, nextReadable, stepChapter, openToc, backToDetail } = props.model.reader
const { findOtherEdition, switcher } = props.model
const { currentSourceName, temporarySource } = props.model.reader
const { enabled:continuous, rows, loading:streamLoading, failed, previous, next, extend, nearEdge } = props.model.reader.stream
const proseStyle=computed(()=>({
  maxWidth:rprefs.margin ? 'min(100%, '+(800-rprefs.margin*2)+'px)' : undefined,
  '--gap':rprefs.spacing+'em', '--indent':(rprefs.indent<0 ? indent.value : rprefs.indent)+'em',
  fontFamily:rprefs.serif?'serif':undefined,fontSize:rprefs.size+'px',lineHeight:String(rprefs.lh),
}))
let touchY=0
function streamTouchStart(e:TouchEvent) { touchY=e.touches[0]?.clientY || 0 }
function streamTouchMove(e:TouchEvent) {
  if (e.touches.length===1 && e.touches[0].clientY>touchY+12) nearEdge(true)
}
</script>

<template>
  <!-- ===== 阅读器 ===== -->
  <div class="b-reader breader rd-shell" :class="{ 'is-chrome-hidden': !chromeVisible }" :data-bg="rprefs.bg"
    :style="{ '--b-pad-x':rprefs.margin ? rprefs.margin+'px' : undefined }">
    <header class="rd-top b-top" :inert="!chromeVisible">
      <div class="rd-top-inner">
        <button class="rd-back" aria-label="返回目录" @click="backToDetail">
          <ArrowLeft />返回
        </button>
        <div class="rd-top-title" :title="[book?.name, shownChapterTitle].filter(Boolean).join(' · ')">
          {{ book?.name }}<template v-if="shownChapterTitle"><span class="sep">·</span>{{ shownChapterTitle }}</template>
        </div>
        <div class="rd-top-right">
          <button v-if="!readerPaged && showTop" class="rd-top-textbtn" @click="scrollTop">回到顶部</button>
          <span v-else-if="readerPaged && html" class="rd-page" aria-live="polite">
            <b>{{ pageNumber }}</b><span class="total">/{{ pageTotal }}</span>
          </span>
          <button class="rd-top-btn" :aria-label="isNight ? '切换为白天' : '切换为夜间'" :aria-pressed="isNight" @click="toggleNight">
            <component :is="isNight ? Sun : Moon" />
          </button>
          <button v-if="!isImageReader" class="rd-top-btn" aria-label="阅读设置" @click="openSettings"><Settings2 /></button>
        </div>
      </div>
    </header>

    <div v-if="loadingChapter" class="b-content b-state" role="status">
      <Loader2 class="size-5 animate-spin" />加载正文…
    </div>
    <div v-else-if="err" class="b-content b-state" role="alert">
      <p class="b-state-text">{{ err }}</p>
      <div class="b-state-actions">
        <a v-if="!isImageReader && curChapter && /^https?:\/\//i.test(curChapter.url)" :href="curChapter.url" target="_blank" rel="noopener noreferrer" class="b-state-btn">原站阅读</a>
        <button v-if="err.includes('爱下电子书') && book?.name && sources.length > 1" class="b-state-btn" @click="findOtherEdition">搜索同名书</button>
        <button v-if="curChapter" class="b-state-btn" @click="read(curChapter, true, true)">重试本章</button>
        <button v-if="sources.length > 1" class="b-state-btn" @click="switcher.open()">智能换源</button>
      </div>
    </div>

    <!-- 正文来自源站，已经过白名单过滤。整页底色已跟着 data-bg 走，这里不再套卡片 -->
    <div v-else class="b-content" @click="bookTap"
      @touchstart.passive="beginSwipe" @touchend="finishSwipe" @touchcancel.passive="cancelSwipe">
      <div v-if="isImageReader" :ref="model.session.pageBox" class="mx-auto w-full" @scroll="queuePosition">
        <ReaderImage v-for="(url,index) in imagePages" :key="index+'-'+url" :src="url" public-only
          :alt="'第 '+(index+1)+' 页'" :max-width="900" />
      </div>
      <div v-else-if="continuous" :ref="model.session.pageBox" class="chapter-stream"
        @wheel.passive="nearEdge($event.deltaY<0)" @touchstart.passive="streamTouchStart" @touchmove.passive="streamTouchMove">
        <button v-if="previous" class="stream-edge" :disabled="!!streamLoading" @click="extend(-1)">
          {{ streamLoading===-1 ? '正在载入上一章…' : failed===-1 ? '重试上一章' : '载入上一章' }}
        </button>
        <section v-for="(row,i) in rows" :key="row.chapter.url" class="stream-chapter" :data-chapter="row.chapter.url">
          <h2>{{ row.title || row.chapter.name }}</h2>
          <div class="prose" :style="proseStyle" v-html="streamDisplay[i]"></div>
        </section>
        <button v-if="next" class="stream-edge" :disabled="!!streamLoading" @click="extend(1)">
          {{ streamLoading===1 ? '正在载入下一章…' : failed===1 ? '重试下一章' : '载入下一章' }}
        </button>
      </div>
      <div v-else
        :ref="model.session.pageBox" class="prose" :class="{paged:readerPaged}" @scroll="queuePosition"
        :style="proseStyle"
        v-html="display"
      ></div>
    </div>

    <footer class="rd-bottom b-bottom" :inert="!chromeVisible">
      <div class="rd-progress" aria-hidden="true"><span :style="{ width: progressPct + '%' }"></span></div>
      <input v-if="html" class="progress-scrub" type="range" aria-label="拖动本章进度" min="0" max="100"
        :value="Math.round(readRatio*100)" @input="seek(($event.target as HTMLInputElement).valueAsNumber)" />
      <div class="rd-actions">
        <button class="rd-action" :disabled="!previousReadable" @click="stepChapter(-1)">
          <ChevronsLeft /><span>上一章</span>
        </button>
        <button class="rd-action" :class="{ on: showToc }" :aria-expanded="showToc" @click="openToc">
          <LayoutGrid /><span>目录</span>
        </button>
        <button v-if="html && !isImageReader" class="rd-action" aria-label="书签、笔记与正文搜索" @click="notes.open()">
          <NotebookPen /><span>书签笔记</span>
        </button>
        <button v-if="sources.length > 1" class="rd-action" aria-label="换源" :disabled="loadingChapter"
          :title="currentSourceName" @click="switcher.open()">
          <ArrowLeftRight /><span>{{ temporarySource ? '本章换源' : '换源' }}</span>
        </button>
        <button class="rd-action" :disabled="!nextReadable" @click="stepChapter(1)">
          <ChevronsRight /><span>下一章</span>
        </button>
      </div>
    </footer>

    <button v-if="pendingStep" class="turn-pending" role="status" @click="cancelTurn">正在载入{{ pendingStep>0 ? '下一章' : '上一章' }}… 取消</button>
    <button v-if="playback.auto.value && !showSet" class="auto-stop" @click="playback.auto.value=false">暂停自动阅读</button>
    <div v-if="isNight && rprefs.dim" class="night-shade" :style="{opacity:rprefs.dim/100}" aria-hidden="true"></div>
    <BookReaderDirectory :model="model" />
    <BookReaderSettings :model="model" :changed="changed" :original="original"
      @cleanup="open()" @compare="original=!original; showSet=false" @search="showSet=false;notes.open('search')" />
    <div v-if="selection && !showSet && !showToc && !switching && !cleaning && !annotating" class="rule-select"
      role="group" aria-label="选中文字" @pointerdown.prevent>
      <button @click="notes.copy">复制</button>
      <button @click="notes.create('highlight',true)">划线</button>
      <button @click="notes.create('highlight')">记笔记</button>
      <button @click="open(selection)">创建替换规则</button>
    </div>
    <BookAnnotationDialog v-if="annotating" :model="notes" :title="book?.name||''"/>
    <BookCleanupDialog v-if="cleaning" :html="dialogHtml" :settings="settings" :context="dialogContext"
      :source="dialogSource" :book="book?.name || ''" :initial="initial"
      :apply="apply" @close="cleaning=false"/>
  </div>
</template>

<style scoped>
.chapter-stream { overflow-anchor: none; }
.stream-chapter { display: flow-root; min-height: calc(100dvh - var(--rd-top-h)); }
.stream-chapter h2 { max-width: 720px; margin: 1.2em auto; color: var(--b-accent); font-size: 1.15rem; }
.stream-edge { display: block; margin: 0 auto; padding: 10px 18px; color: var(--b-accent); }
.progress-scrub { position: absolute; inset: -9px 0 auto; width: 100%; height: 14px; opacity: 0; cursor: pointer; }
.progress-scrub:focus-visible { opacity: 1; }
.night-shade { position: fixed; inset: 0; z-index: 150; pointer-events: none; background: black; }
.turn-pending { position:fixed; bottom:calc(var(--rd-bottom-h) + 44px); left:50%; transform:translateX(-50%); padding:6px 10px; background:var(--b-panel); color:var(--b-ink); z-index:4; }
.auto-stop { position: fixed; right: 12px; bottom: calc(var(--rd-bottom-h) + 12px); z-index: 3; padding: 6px 12px; border-radius: 8px; background: var(--b-panel); color: var(--b-accent); }

.b-reader {
  --b-page: #f6f1e4;
  --b-ink: #3a3328;
  --b-muted: #7f7564;
  --b-panel: #fbf8ef;
  --b-line: rgba(58, 51, 40, 0.13);
  --b-accent: #8a6236;
  --b-pad-top: 28px;
  --b-pad-bottom: 32px;
  --b-pad-x: clamp(20px, 5vw, 40px);
  --rd-text: var(--b-ink);
  --rd-muted: var(--b-muted);
  --rd-bar-bg: rgba(246, 241, 228, 0.86);
  --rd-bar-border: var(--b-line);
  --rd-panel: var(--b-panel);
  --rd-line: var(--b-line);
  --rd-btn-bg: rgba(58, 51, 40, 0.04);
  --rd-btn-border: var(--b-line);
  --rd-btn-bg-hover: rgba(58, 51, 40, 0.08);
  --rd-divider: rgba(58, 51, 40, 0.1);
  --rd-active-bg: rgba(138, 98, 54, 0.1);
  --rd-active-text: var(--b-accent);
  --rd-active-border: rgba(138, 98, 54, 0.32);
  --rd-input-bg: rgba(58, 51, 40, 0.055);
  --rd-progress-track: rgba(58, 51, 40, 0.08);
  --rd-progress-bar: linear-gradient(90deg, #c29968, #8a6236);
  --rd-top-shadow: 0 10px 28px rgba(58, 51, 40, 0.08);
  --rd-bottom-shadow: 0 -12px 30px rgba(58, 51, 40, 0.08);
  position: relative;
  min-height: 100dvh;
  background: var(--b-page);
  color: var(--b-ink);
  transition: background-color 0.25s ease, color 0.25s ease;
}
.b-reader[data-bg="green"] {
  --b-page: #dfeadb;
  --b-ink: #2c3a2a;
  --b-muted: #61745e;
  --b-panel: #e9f2e6;
  --b-line: rgba(44, 58, 42, 0.14);
  --b-accent: #4d7148;
  --rd-bar-bg: rgba(223, 234, 219, 0.88);
  --rd-btn-bg: rgba(44, 58, 42, 0.04);
  --rd-btn-bg-hover: rgba(44, 58, 42, 0.09);
  --rd-divider: rgba(44, 58, 42, 0.11);
  --rd-active-bg: rgba(77, 113, 72, 0.12);
  --rd-active-border: rgba(77, 113, 72, 0.32);
  --rd-input-bg: rgba(44, 58, 42, 0.055);
  --rd-progress-track: rgba(44, 58, 42, 0.08);
  --rd-progress-bar: linear-gradient(90deg, #95b78f, #4d7148);
  --rd-top-shadow: 0 10px 28px rgba(44, 58, 42, 0.09);
  --rd-bottom-shadow: 0 -12px 30px rgba(44, 58, 42, 0.09);
}
.b-reader[data-bg="gray"] {
  --b-page: #d9dde2;
  --b-ink: #2b3038;
  --b-muted: #68707d;
  --b-panel: #e7eaee;
  --b-line: rgba(43, 48, 56, 0.14);
  --b-accent: #4f627a;
  --rd-bar-bg: rgba(217, 221, 226, 0.88);
  --rd-btn-bg: rgba(43, 48, 56, 0.04);
  --rd-btn-bg-hover: rgba(43, 48, 56, 0.09);
  --rd-divider: rgba(43, 48, 56, 0.11);
  --rd-active-bg: rgba(79, 98, 122, 0.12);
  --rd-active-border: rgba(79, 98, 122, 0.32);
  --rd-input-bg: rgba(43, 48, 56, 0.055);
  --rd-progress-track: rgba(43, 48, 56, 0.08);
  --rd-progress-bar: linear-gradient(90deg, #8497ad, #4f627a);
  --rd-top-shadow: 0 10px 28px rgba(43, 48, 56, 0.09);
  --rd-bottom-shadow: 0 -12px 30px rgba(43, 48, 56, 0.09);
}
.b-reader[data-bg="night"] {
  --b-page: #1a1c20;
  --b-ink: #b9bec7;
  --b-muted: #8b92a0;
  --b-panel: #21242a;
  --b-line: rgba(255, 255, 255, 0.1);
  --b-accent: #d0a66d;
  --rd-text: #e7eaf0;
  --rd-muted: #98a1b0;
  --rd-bar-bg: rgba(20, 22, 26, 0.76);
  --rd-panel: #202329;
  --rd-line: rgba(255, 255, 255, 0.1);
  --rd-btn-bg: rgba(255, 255, 255, 0.05);
  --rd-btn-border: rgba(255, 255, 255, 0.11);
  --rd-btn-bg-hover: rgba(255, 255, 255, 0.1);
  --rd-divider: rgba(255, 255, 255, 0.09);
  --rd-active-bg: rgba(208, 166, 109, 0.14);
  --rd-active-text: #f0cf9f;
  --rd-active-border: rgba(208, 166, 109, 0.35);
  --rd-input-bg: rgba(255, 255, 255, 0.06);
  --rd-progress-track: rgba(255, 255, 255, 0.07);
  --rd-progress-bar: linear-gradient(90deg, #c29968, #e0bd86);
  --rd-top-shadow: 0 10px 28px rgba(0, 0, 0, 0.28);
  --rd-bottom-shadow: 0 -12px 30px rgba(0, 0, 0, 0.3);
}
.b-reader[data-bg="night"] :deep(.prose a) {
  color: #8ea2ff;
}
.b-reader .rd-back {
  background: none;
  border: 0;
}
.b-content {
  padding: calc(var(--rd-top-h) + var(--b-pad-top)) max(var(--b-pad-x), var(--rd-safe-right)) calc(var(--rd-bottom-h) + var(--b-pad-bottom)) max(var(--b-pad-x), var(--rd-safe-left));
  transition: background-color 0.25s ease, color 0.25s ease;
}
.b-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  min-height: 100dvh;
  text-align: center;
  color: var(--b-muted);
  font-size: 13.5px;
}
.b-state-text {
  max-width: 480px;
  line-height: 1.65;
  color: var(--b-ink);
}
.b-state-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
}
.b-state-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 38px;
  padding: 0 14px;
  border: 1px solid var(--rd-btn-border);
  border-radius: 9px;
  background: var(--rd-btn-bg);
  color: var(--rd-text);
  font-size: 13px;
  font-weight: 600;
}
.b-state-btn:hover {
  background: var(--rd-btn-bg-hover);
}
.b-reader :deep(.prose) {
  max-width: 720px;
  margin-top: 0;
  margin-inline: auto;
  color: var(--b-ink);
  /* 长链接、长串不加约束会撑破 720px，整页多出一条横向滚动条 */
  overflow-wrap: anywhere;
}
.b-reader :deep(.prose blockquote) {
  color: var(--b-muted);
}
.b-reader :deep(.prose p) {
  margin-block: var(--gap, 1.2em);
  text-indent: var(--indent, 2em);
}
.rule-select {
  display:flex;
  width:max-content;
  max-width:96vw;
  flex-wrap:wrap;
  justify-content:center;
  position: fixed;
  z-index: 120;
  bottom: calc(var(--rd-bottom-h) + 15px);
  left: 50%;
  transform: translateX(-50%);
  border: 1px solid var(--b-line);
  border-radius: 999px;
  padding: 2px 8px;
  background: var(--b-panel);
  color: var(--b-accent);
  font-size: 14px;
  font-weight: 600;
  box-shadow: 0 4px 20px #0002;
}
.rule-select button { min-height:42px; padding:0 9px; }
.b-reader :deep(.prose)::highlight(book-underline) {
  text-decoration: underline solid var(--b-accent);
  background-color: rgb(214 157 48 / 16%);
}
.b-reader :deep(.prose)::highlight(book-match) { background-color: rgb(255 177 33 / 52%); }
.b-reader :deep(.prose img) {
  max-width: 100%;
  height: auto;
  margin-inline: auto;
}
.b-reader .paged :deep(img) {
  max-height: calc(100dvh - var(--rd-top-h) - var(--rd-bottom-h) - var(--b-pad-top) - var(--b-pad-bottom));
  object-fit: contain;
}
.b-reader .paged {
  height: calc(100dvh - var(--rd-top-h) - var(--rd-bottom-h) - var(--b-pad-top) - var(--b-pad-bottom));
  column-width: 100vw;
  column-count: 1;
  column-gap: 0;
  overflow: hidden;
  touch-action: pan-y pinch-zoom;
}

@media (max-width: 640px), (max-height: 500px) and (max-width: 960px) {
  .b-reader {
    --b-pad-top: 16px;
    --b-pad-bottom: 22px;
    --b-pad-x: 20px;
  }
  .b-reader .rd-top-inner {
    grid-template-columns: auto minmax(0, 1fr) auto;
  }
}
</style>
