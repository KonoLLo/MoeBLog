<script setup lang="ts">
import { ArrowLeft, ArrowLeftRight, Bookmark, Pause, Play, ChevronsLeft, ChevronsRight, LayoutGrid, Loader2, Settings2, X } from 'lucide-vue-next'
import ComicSwitchDialog from './ComicSwitchDialog.vue'
import ReaderSlider from '@/features/reader/ReaderSlider.vue'
import ReaderSettings from '@/features/reader/ReaderSettings.vue'
import ReaderImage from '@/features/reader/ReaderImage.vue'
import PageNav from '@/components/PageNav.vue'
import ComicChapterGroupPicker from './ComicChapterGroupPicker.vue'
import { episodeKey } from './navigation'
import { comicLabels } from './comicShelfScan'
import { itemKey } from '@/features/reader/shelfUpdates'
import { spreadEnd } from './comicReading'
import { computed } from 'vue'
import type { ComicPageModel } from './useComicPage'

const props = defineProps<{ model: ComicPageModel['reader'] }>()
const { err } = props.model.nav
const { switching } = props.model
const { shelf } = props.model.library
const { curComic, detail, episodes, directory, specificEligible } = props.model.book
const {
  curEp, chromeVisible, imageDecoded, tocOpen, tocGroup, tocPage,
  tocPages, tocIndices, selectTocGroup, changeTocPage, originalReader, retryEpisode, epIndex,
  stepEpisode, openToc, pickEpisode, openSettings, backDetail, WIDTHS, GAPS, page, auto,
  autoPageSeconds, toggleAuto, imageReady, seekPreview, seekImage, layout, toggleSingleCover,
  pages, pageLabel, showImmersivePage, progressPct, setOpen, comicTap, swipeStart, swipeEnd,
  cancelSwipe, verticalPageActive, flow, split, secondHalf, lastPage,
} = props.model.reader
const { images, imageWorker, loadingEp, pageCache } = props.model.media
const {
  rprefs, singleCover, specificKey, specificMode, savePrefs, immersivePageNumber,
  verticalSinglePage, tapToTurnPages, reverseTapToTurnPages, enableSpecific, clearSpecific,
} = props.model.reader.preferences
const pictures=computed(()=>{
  const ctx=curComic.value, ep=curEp.value
  if (!ctx || !ep || !images.value.length || !episodes.value.includes(ep)) return []
  const saved=shelf.items.value.find(item=>item.source===ctx.sourceKey && item.id===ctx.comicId)
  const chapter=episodeKey(ctx,ep)
  const end=spreadEnd(page.value,images.value.length,rprefs.pages||1,singleCover.value)
  return Array.from({length:end-page.value},(_,i)=>({index:page.value+i,
    saved:saved?.pictures?.some(p=>p.chapter===chapter&&p.page===page.value+i)}))
})
function togglePicture(index:number) {
  const ctx=curComic.value, ep=curEp.value, info=detail.value
  if (!ctx||!ep||!info) return
  const base={source:ctx.sourceKey,id:ctx.comicId,title:info.title,cover:info.cover,
    sub:props.model.book.curComicSourceName.value,...comicLabels(info)}
  const picture={chapter:episodeKey(ctx,ep),label:[ep.group,ep.title].filter(Boolean).join(' · '),page:index}
  if (!shelf.contains(base.source,base.id)) return shelf.toggle({...base,pictures:[picture]})
  shelf.edit(new Set([itemKey(base)]),item=>{
    const list=item.pictures??[]
    const other=list.filter(p=>p.chapter!==picture.chapter||p.page!==index)
    return {...item,pictures:other.length===list.length?[picture,...list]:other}
  })
}
let touchY = 0
function beginTouch(event: TouchEvent) {
  touchY = event.touches[0]?.clientY ?? 0
  swipeStart(event)
}
function moveTouch(event: TouchEvent) {
  if (event.touches.length === 1 && event.touches[0].clientY > touchY + 12) flow.readUp()
}
</script>

<template>
  <!-- ===== 阅读器 ===== -->
  <div class="c-reader rd-shell" :class="{ 'is-chrome-hidden': !chromeVisible }">
    <header class="rd-top c-top" :inert="!chromeVisible">
      <div class="rd-top-inner">
        <button class="rd-back" aria-label="返回章节目录" @click="backDetail">
          <ArrowLeft />返回
        </button>
        <div class="rd-top-title" :title="[detail?.title, curEp?.title].filter(Boolean).join(' · ')">
          {{ detail?.title }}<template v-if="curEp?.title"><span class="sep">·</span>{{ curEp.title }}</template>
        </div>
        <div class="rd-top-right">
          <span v-if="images.length" class="rd-page" aria-live="polite">
            <b>{{ pageLabel }}</b><span class="total">/{{ images.length }}</span>
          </span>
          <button v-if="switching.available.value" class="rd-top-btn" aria-label="智能换源" title="智能换源"
            :disabled="loadingEp" @click="switching.open"><ArrowLeftRight /></button>
          <button class="rd-top-btn" aria-label="阅读设置" @click="openSettings"><Settings2 /></button>
        </div>
      </div>
    </header>

    <div v-if="loadingEp" class="c-content c-state" role="status">
      <Loader2 class="size-5 animate-spin" />加载图片…
    </div>
    <div v-else-if="err" class="c-content c-state" role="alert">
      <span class="c-state-text">{{ err }}</span>
      <div class="c-state-actions">
        <a v-if="originalReader" :href="originalReader" target="_blank" rel="noopener noreferrer" class="c-state-btn">原站阅读</a>
        <button class="c-state-btn" type="button" @click="retryEpisode">重试</button>
      </div>
    </div>
    <div v-else-if="!images.length" class="c-content c-state">这一话没有图片</div>

    <div v-else class="c-content" @click="comicTap" @touchstart.passive="beginTouch"
      @wheel.passive="($event.deltaY < 0) && flow.readUp()" @touchmove.passive="moveTouch"
      @touchend="swipeEnd" @touchcancel.passive="cancelSwipe">
      <!-- 顶部入口在加载和失败时等高，插入上一话时由 keepAnchor 一起补偿。 -->
      <div v-if="flow.continuous.value && epIndex > 0 && !flow.adjacent(-1)" class="c-edge" role="status">
        <button type="button" class="c-chip" :disabled="flow.loadingPrevious.value" @click="flow.retryPrevious">
          {{ flow.loadingPrevious.value ? '正在准备上一话…' : flow.previousError.value ? '上一话加载失败，点击重试' : '载入上一话' }}
        </button>
      </div>
      <div class="overflow-x-auto" :class="{ 'c-paged': rprefs.pages, zoomed: rprefs.zoom !== 100, 'vertical-page-fit': verticalPageActive }">
        <div :ref="props.model.reader.strip" class="c-pages" :style="{width:rprefs.zoom+'%', flexDirection:rprefs.pages?(rprefs.rtl?'row-reverse':'row'):'column',gap:rprefs.gap+'px'}">
          <ReaderImage
            v-for="({url,i,ahead,ep,chapter},n) in pages"
            :key="rprefs.pages+'-'+chapter+'-'+i+'-'+url"
            v-show="!ahead"
            :paged="!!rprefs.pages"
            :ahead="ahead"
            :loading-rank="rprefs.pages ? undefined : flow.rank(n)"
            :cache-key="JSON.stringify([chapter,i,url])"
            :class="{ 'c-half': split && !ahead, 'c-right': secondHalf !== rprefs.rtl }"
            :style="{ '--half-width': rprefs.width*rprefs.zoom/100+'px', '--image-filter': rprefs.dim ? 'brightness('+(100-rprefs.dim)+'%)' : 'none' }"
            @ready="imageReady(i,chapter)"
            @decoded="(valid,wide) => imageDecoded(i,valid,wide,chapter)"
            :data-image-index="i"
            :data-chapter-index="chapter"
            :data-chapter-label="flow.continuous.value && !i ? ep.title : undefined"
            :page-cache="pageCache"
            :src="url"
            :max-width="rprefs.width*rprefs.zoom/100"
            :worker="imageWorker"
            :direct-first="!imageWorker"
            :source-key="curComic?.sourceKey"
            :comic-id="curComic?.comicId"
            :ep-id="ep.single ? null : ep.id ?? ep.url ?? ep.title"
          />
        </div>
      </div>
      <div v-if="flow.continuous.value && (flow.loadingNext.value || flow.nextError.value)" class="c-edge" role="status">
        <button type="button" class="c-chip" :disabled="flow.loadingNext.value" @click="flow.retryNext">
          {{ flow.loadingNext.value ? '正在准备下一话…' : '下一话加载失败，点击重试' }}
        </button>
      </div>
    </div>

    <div v-if="showImmersivePage" class="c-immersive-page" aria-live="off">
      <span class="sr-only">阅读页码 </span>{{ pageLabel }}/{{ images.length }}
    </div>

    <footer class="rd-bottom c-bottom" :inert="!chromeVisible">
      <div class="rd-progress" aria-hidden="true"><span :style="{ width: progressPct + '%' }"></span></div>
      <div class="rd-actions">
        <button class="rd-action" :disabled="loadingEp || epIndex <= 0" @click="stepEpisode(-1)">
          <ChevronsLeft /><span>上一章</span>
        </button>
        <button class="rd-action" :class="{ on: tocOpen }" :aria-expanded="tocOpen" @click="openToc">
          <LayoutGrid /><span>目录</span>
        </button>
        <button class="rd-action" :disabled="loadingEp || epIndex < 0 || epIndex >= episodes.length - 1" @click="stepEpisode(1)">
          <ChevronsRight /><span>下一章</span>
        </button>
      </div>
    </footer>

    <Transition name="rd-drawer">
      <div v-if="tocOpen" class="rd-mask" @click.self="tocOpen = false">
        <aside class="rd-drawer left c-toc" role="dialog" aria-modal="true" aria-label="话目录">
          <header class="rd-drawer-head">
            <div class="rd-drawer-title">
              <h3>目录</h3><span>{{ episodes.length }} 话</span>
            </div>
            <button class="rd-drawer-close" aria-label="关闭目录" @click="tocOpen = false"><X class="size-4" /></button>
          </header>
          <ComicChapterGroupPicker class="c-toc-groups" :groups="directory.groups" :selected="tocGroup" @change="selectTocGroup"/>
          <div :ref="props.model.reader.tocList" class="rd-drawer-body c-toc-list">
            <template v-if="episodes.length">
              <button
                v-for="i in tocIndices"
                :key="i"
                class="c-toc-item"
                :class="{ on: episodes[i] === curEp }"
                :aria-current="episodes[i] === curEp ? 'true' : undefined"
                :title="episodes[i].title"
                @click="pickEpisode(episodes[i])"
              >
                <span class="c-toc-name">
                  <span v-if="curComic && shelf.positions.value[episodeKey(curComic, episodes[i])] != null" class="c-toc-saved" aria-label="有阅读进度">✓ </span>{{ episodes[i].group ? episodes[i].group + ' · ' : '' }}{{ episodes[i].title || `第 ${i + 1} 话` }}
                </span>
                <span v-if="episodes[i] === curEp" class="c-toc-now">当前</span>
              </button>
            </template>
            <div v-else class="rd-empty">这个书源没有返回章节</div>
          </div>
          <div v-if="tocPages>1" class="c-toc-pager"><PageNav :page="tocPage" :pages="tocPages" jumpable @change="changeTocPage"/></div>
        </aside>
      </div>
    </Transition>

    <ComicSwitchDialog v-if="switching.visible.value" :model="switching" />
    <ReaderSettings v-model="setOpen">
      <section aria-label="画面">
        <div class="rs-segment" role="group" aria-label="阅读模式">
          <button v-for="(label, i) in ['条漫', '单页', '双页']" :key="label"
            :aria-pressed="rprefs.pages === i" @click="layout(i)">{{ label }}</button>
        </div>
        <label v-if="images.length" class="rs-row">
          <span>本话进度<small>{{ seekPreview ?? page + 1 }} / {{ images.length }}</small></span>
          <ReaderSlider aria-label="跳转到图片" :min="1" :max="images.length" :model-value="seekPreview ?? page + 1"
            @update:model-value="seekPreview = $event" @change="seekImage" @blur="seekPreview = null" />
        </label>
        <div class="rs-row">
          图片宽度
          <div class="rs-segment">
            <button v-for="w in WIDTHS" :key="w.v" :aria-pressed="rprefs.width === w.v"
              @click="rprefs.width = w.v; savePrefs('width')">{{ w.name }}</button>
          </div>
        </div>
        <div class="rs-row">
          图片间距
          <div class="rs-segment">
            <button v-for="g in GAPS" :key="g.v" :aria-pressed="rprefs.gap === g.v"
              @click="rprefs.gap = g.v; savePrefs('gap')">{{ g.name }}</button>
          </div>
        </div>
        <label class="rs-row">
          <span>缩放<small>{{ rprefs.zoom }}%</small></span>
          <ReaderSlider id="comic-zoom" aria-label="缩放" :min="100" :max="250" step="10" v-model="rprefs.zoom" @change="savePrefs('zoom')" />
        </label>
        <label class="rs-row">
          <span>夜间调光<small>{{ rprefs.dim }}%</small></span>
          <ReaderSlider aria-label="夜间调光" :min="0" :max="75" step="5" v-model="rprefs.dim" @change="savePrefs('dim')" />
        </label>
      </section>
      <section aria-label="阅读操作">
        <div v-if="pictures.length" class="rs-row">
          图片索引
          <div class="rs-tools">
            <button v-for="p in pictures" :key="p.index" class="rs-action" :aria-pressed="!!p.saved"
              :aria-label="(p.saved ? '取消收藏' : '收藏') + '第 ' + (p.index + 1) + ' 张'" @click="togglePicture(p.index)">
              <Bookmark :size="16" :fill="p.saved ? 'currentColor' : 'none'"/>第 {{ p.index + 1 }} 张
            </button>
          </div>
        </div>
        <p v-if="pictures.some(p => !p.saved)" class="rs-note">收藏后加入书架，仅记录章节和页码。</p>
        <div class="rs-row">
          自动阅读
          <button class="rs-action" :disabled="!auto && (loadingEp || !!err || !images.length || (!!rprefs.pages && lastPage))"
            :aria-pressed="auto" @click="toggleAuto(); setOpen = false">
            <component :is="auto ? Pause : Play" :size="15" />
            {{ rprefs.pages ? (auto ? '停止翻页' : '开始翻页') : (auto ? '停止滚动' : '自动滚动') }}
          </button>
        </div>
        <button v-if="!rprefs.pages" class="rs-switch" role="switch" :aria-checked="rprefs.continuous"
          @click="rprefs.continuous = !rprefs.continuous; savePrefs('continuous')">跨章瀑布流</button>
        <template v-else>
          <label class="rs-row">
            <span>翻页间隔<small>{{ autoPageSeconds }} 秒</small></span>
            <ReaderSlider aria-label="自动翻页间隔（秒）" :min="1" :max="20" step="1" v-model="autoPageSeconds" />
          </label>
          <div class="rs-row">
            翻页方向
            <div class="rs-segment">
              <button :aria-pressed="!rprefs.rtl" @click="rprefs.rtl = false; savePrefs('rtl')">从左到右</button>
              <button :aria-pressed="rprefs.rtl" @click="rprefs.rtl = true; savePrefs('rtl')">从右到左</button>
            </div>
          </div>
          <template v-if="rprefs.pages === 1">
            <button class="rs-switch" role="switch" :aria-checked="rprefs.splitWide"
              @click="rprefs.splitWide = !rprefs.splitWide; savePrefs('splitWide')">横图拆分</button>
            <button class="rs-switch" role="switch" :aria-checked="verticalSinglePage"
              @click="verticalSinglePage = !verticalSinglePage; savePrefs('verticalSinglePage')">单页竖向翻页</button>
          </template>
          <button v-if="rprefs.pages === 2" class="rs-switch" role="switch" :aria-checked="singleCover"
            :disabled="loadingEp || !!err || !images.length" @click="toggleSingleCover">双页首页单图</button>
          <button class="rs-switch" role="switch" :aria-checked="tapToTurnPages"
            @click="tapToTurnPages = !tapToTurnPages; savePrefs('tapToTurnPages')">轻点两侧翻页</button>
          <button v-if="tapToTurnPages" class="rs-switch" role="switch" :aria-checked="reverseTapToTurnPages"
            @click="reverseTapToTurnPages = !reverseTapToTurnPages; savePrefs('reverseTapToTurnPages')">反向轻点翻页</button>
        </template>
        <button class="rs-switch" role="switch" :aria-checked="immersivePageNumber"
          @click="immersivePageNumber = !immersivePageNumber; savePrefs('immersivePageNumber')">沉浸时显示页码</button>
      </section>
      <section>
        <button class="rs-switch" role="switch" :aria-checked="rprefs.lowMemory"
          @click="rprefs.lowMemory = !rprefs.lowMemory; savePrefs('lowMemory')">低内存模式</button>
        <template v-if="specificKey && specificEligible">
          <div class="rs-row">
            本作品独立设置
            <button v-if="specificMode === 'global'" class="rs-action" @click="enableSpecific">启用</button>
            <button v-else-if="specificMode === 'specific'" class="rs-action" @click="clearSpecific">清除并回到全局</button>
            <span v-else>下次进入生效</span>
          </div>
          <p class="rs-note">{{ specificMode === 'untilExit' ? '本次保留当前排版，下次阅读时恢复全局设置。' : '仅保存在此浏览器，未修改的选项沿用全局设置。' }}</p>
        </template>
      </section>
    </ReaderSettings>
  </div>
</template>

<style scoped>
/* ---- 阅读器：深色沉浸，图片是主体 ---- */
.c-reader {
  --c-pad-top: 8px;
  --c-pad-bottom: 10px;
  --c-pad-x: clamp(12px, 2vw, 24px);
  --rd-text: #eef1f7;
  --rd-muted: rgba(231, 235, 245, 0.64);
  --rd-bar-bg: rgba(8, 10, 16, 0.72);
  --rd-bar-border: rgba(255, 255, 255, 0.085);
  --rd-panel: #12151c;
  --rd-line: rgba(255, 255, 255, 0.09);
  --rd-btn-bg: rgba(255, 255, 255, 0.045);
  --rd-btn-border: rgba(255, 255, 255, 0.1);
  --rd-btn-bg-hover: rgba(255, 255, 255, 0.09);
  --rd-divider: rgba(255, 255, 255, 0.085);
  --rd-active-bg: rgba(182, 167, 243, 0.16);
  --rd-active-text: #f5eaff;
  --rd-active-border: rgba(182, 167, 243, 0.36);
  --rd-input-bg: rgba(255, 255, 255, 0.06);
  --rd-progress-track: rgba(255, 255, 255, 0.055);
  --rd-progress-bar: linear-gradient(90deg, #f29ac1 0%, #b6a7f3 52%, #8cbef8 100%);
  --rd-top-shadow: 0 10px 28px rgba(0, 0, 0, 0.32);
  --rd-bottom-shadow: 0 -14px 34px rgba(0, 0, 0, 0.34);
  position: relative;
  min-height: 100dvh;
  background: #0e0f12;
  color: #e6e7ea;
}
.c-immersive-page {
  position: fixed;
  z-index: 94;
  left: calc(12px + var(--rd-safe-left));
  bottom: calc(12px + var(--rd-bottom-h));
  padding: 4px 8px;
  border: 1px solid rgba(255,255,255,.55);
  border-radius: 8px;
  color: #fff;
  background: #17191d;
  font-size: 13px;
  line-height: 1.4;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  pointer-events: none;
  user-select: none;
}
.c-reader .rd-back {
  background: none;
  border: 0;
}
.c-content {
  min-height: 100dvh;
  padding: calc(var(--rd-top-h) + var(--c-pad-top)) max(var(--c-pad-x), var(--rd-safe-right)) calc(var(--rd-bottom-h) + var(--c-pad-bottom)) max(var(--c-pad-x), var(--rd-safe-left));
}
.c-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  text-align: center;
  font-size: 14px;
  color: var(--rd-muted);
}
.c-state-text {
  max-width: 480px;
  line-height: 1.65;
  color: var(--rd-text);
}
.c-state-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
}
.c-state-btn {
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
.c-state-btn:hover {
  background: var(--rd-btn-bg-hover);
}
.c-paged {
  display: flex;
  align-items: center;
  min-height: calc(100dvh - var(--rd-top-h) - var(--rd-bottom-h) - var(--c-pad-top) - var(--c-pad-bottom));
}
.c-paged .c-pages {
  flex: none;
}
.c-paged:not(.zoomed) {
  touch-action: pan-y pinch-zoom;
}
.c-paged.vertical-page-fit:not(.zoomed) {
  touch-action: pan-x pinch-zoom;
}
.c-pages {
  display: flex;
  flex-direction: column;
  align-items: center;
}
.c-edge { text-align: center; padding: 8px; color: var(--rd-muted); font-size: 13px; }
.c-edge .c-chip:disabled { cursor: wait; color: var(--rd-muted); }
.c-pages :deep(img) { filter: var(--image-filter); }
.c-pages > [data-chapter-label]::before {
  content: attr(data-chapter-label);
  display: block;
  text-align: center;
  color: var(--rd-muted);
  padding: 14px;
  font-size: 14px;
}
.c-half { overflow: hidden; max-width: var(--half-width); margin: auto; }
.c-half :deep(img) { width: 200%; max-width: none !important; }
.c-half.c-right :deep(img) { transform: translateX(-50%); }

.c-toc-groups { padding: 8px 10px 0; }
.c-toc-pager { padding: 4px 8px 12px; }
.c-toc-pager :deep(.pager){ padding-top:0; }
.c-toc-list {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 10px 10px 12px;
}
.c-toc-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  min-height: 42px;
  padding: 9px 12px;
  border-radius: 9px;
  text-align: left;
  color: var(--rd-text);
  font-size: 13.5px;
  line-height: 1.45;
  transition: background-color 0.15s ease, color 0.15s ease;
}
.c-toc-name {
  min-width: 0;
  overflow-wrap: anywhere;
}
.c-toc-item:hover {
  background: var(--rd-btn-bg-hover);
}
.c-toc-item.on {
  background: var(--rd-active-bg);
  color: var(--rd-active-text);
  font-weight: 600;
}
.c-toc-saved {
  color: #8cbef8;
  font-size: 11px;
  font-weight: 700;
}
.c-toc-now {
  flex: none;
  padding: 2px 6px;
  border: 1px solid var(--rd-active-border);
  border-radius: 999px;
  color: var(--rd-active-text);
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.04em;
}

.c-chip {
  flex: none;
  min-height: 36px;
  padding: 0 14px;
  border: 1px solid var(--rd-btn-border);
  border-radius: 9px;
  background: var(--rd-btn-bg);
  color: var(--rd-text);
  font-size: 12.5px;
  font-weight: 500;
  transition: background-color 0.15s ease;
}
.c-chip:hover {
  background: var(--rd-btn-bg-hover);
}

@media (max-width: 640px), (max-height: 500px) and (max-width: 960px) {
  .c-reader {
    --c-pad-top: 4px;
    --c-pad-bottom: 8px;
    --c-pad-x: 12px;
  }
  .c-toc-item {
    min-height: 46px;
    font-size: 14px;
  }
  .c-chip {
    min-height: 40px;
  }
}
</style>
