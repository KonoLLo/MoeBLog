<script setup lang="ts">
import MediaCover from '@/components/MediaCover.vue'
import MediaCard from '@/components/MediaCard.vue'
import ReaderImage from '@/features/reader/ReaderImage.vue'
import ComicPreview from './ComicPreview.vue'
import ComicSwitchDialog from './ComicSwitchDialog.vue'
import PageNav from '@/components/PageNav.vue'
import ChapterDirectory from '@/features/reader/ChapterDirectory.vue'
import DetailActions from '@/features/reader/DetailActions.vue'
import ComicChapterGroupPicker from './ComicChapterGroupPicker.vue'
import MediaGrid from '@/components/MediaGrid.vue'
import { episodeKey } from './navigation'
import { comicLabels } from './comicShelfScan'
import type { ComicPageModel } from './useComicPage'

const props = defineProps<{ model: ComicPageModel['detail'] }>()
const { err, fromStage } = props.model.nav
const { thumbWorker } = props.model.registry
const { shelf } = props.model.library
const {
  openComic, curComic, detail, episodes, recentEp, directory, chapterGroup, chapterPage,
  canJumpPreview, descending, chapterPages, chapterIndices, selectChapterGroup, changeChapterPage,
  chapterQuery, setChapterQuery, shownChapterCount,
  setChapterOrder, curComicSourceName, tagGroups, tagResults, tagBusy, closeTags, findTag,
  historyStack, retryDetail,
} = props.model.book
const { openReader, resumeComic, readFirst, jumpPreview } = props.model.reader
const { backHome, switching } = props.model
</script>

<template>
  <!-- ===== 详情 ===== -->
  <div class="c-detail">
    <DetailActions :origin="historyStack.length ? 'detail' : model.library.history.active.value && fromStage==='home' ? 'history' : fromStage" unit="书架"
      :ready="!!curComic && !!detail && !err" :saved="!!curComic && shelf.contains(curComic.sourceKey,curComic.comicId)"
      @back="backHome" @toggle="curComic && detail && shelf.toggle({source:curComic.sourceKey,id:curComic.comicId,title:detail.title,sub:curComicSourceName,cover:detail.cover,...comicLabels(detail)})" />

    <div v-if="err" class="card empty flex flex-col items-center gap-3">
      <span>{{ err }}</span>
      <a v-if="curComic?.sourceKey==='comicabc' && /^\d+$/.test(curComic.comicId)" :href="'https://www.8comic.com/html/'+curComic.comicId+'.html'" target="_blank" rel="noopener noreferrer" class="btn btn-soft btn-sm">原站目录</a>
      <button v-if="curComic" class="btn btn-soft btn-sm" type="button" @click="retryDetail">重试</button>
    </div>

    <section v-else-if="detail" class="card c-info">
      <ReaderImage
        v-if="detail.cover" cover
        :src="detail.cover"
        :worker="!!curComic && !!thumbWorker[curComic.sourceKey]"
        thumb
        :source-key="curComic?.sourceKey"
        :comic-id="curComic?.comicId"
        ep-id=""
        wrap-class="c-info-cover-box"
        img-class="c-info-cover"
      />
      <div v-else class="c-info-cover-box"><MediaCover kind="comic" /></div>
      <div class="c-info-body min-w-0 flex-1">
        <div class="c-summary">
        <h1>{{ detail.title }}</h1>
        <p v-if="detail.subTitle" class="c-info-sub">{{ detail.subTitle }}</p>
        <p v-if="curComic" class="c-info-src">书源：{{ curComicSourceName }}</p>
        </div>
        <div v-for="group in tagGroups" :key="group.namespace" class="c-info-tags items-center">
          <span v-if="group.title" class="text-xs text-faint">{{ group.title }}</span>
          <button v-for="t in group.labels" :key="t" class="chip"
            :class="{on:tagResults?.target.label === t}" @click="findTag(group.namespace,t)">
            {{ t }}
          </button>
        </div>
        <p v-if="tagBusy" role="status" class="mt-2 text-sm text-faint">正在查找同源作品…</p>
        <p v-if="detail.description" class="c-info-desc">{{ detail.description }}</p>

        <div v-if="episodes.length || switching.available.value" class="c-info-actions">
          <button v-if="recentEp" class="btn" @click="resumeComic">继续阅读</button>
          <button v-if="episodes.length" class="btn" :class="{ 'btn-soft': recentEp }" @click="readFirst">{{ recentEp ? '从头阅读' : '开始阅读' }}</button>
          <button v-if="switching.available.value" class="btn btn-soft" @click="switching.open">智能换源</button>
        </div>
      </div>
    </section>
    <div v-else class="skel h-56"></div>

    <section v-if="detail" class="card p-6 max-sm:p-4 chapter-heading scroll-mt-24">
      <ChapterDirectory :query="chapterQuery" :descending="descending" :shown-chapter-count="shownChapterCount"
        @update:query="setChapterQuery" @update:descending="setChapterOrder">
        <ComicChapterGroupPicker v-if="!chapterQuery.trim()" class="c-directory-groups mb-3" :groups="directory.groups" :selected="chapterGroup" @change="selectChapterGroup"/>
        <div v-if="episodes.length && !shownChapterCount" class="empty !py-8">没有匹配的章节</div>
        <div v-else-if="episodes.length" class="toc-list c-eps">
          <button
            v-for="index in chapterIndices"
            :key="index"
            class="c-ep"
            :aria-current="recentEp === episodes[index] ? 'true' : undefined"
            :title="episodes[index].title"
            @click="openReader(episodes[index])"
          >
            {{curComic&&shelf.positions.value[episodeKey(curComic,episodes[index])]!=null?"✓ ":""}}{{ chapterQuery.trim() && episodes[index].group ? episodes[index].group + ' · ' : '' }}{{ episodes[index].title || `第 ${index + 1} 话` }}
          </button>
        </div>
        <div v-else class="empty !py-8">
          <span>这个书源没有返回章节</span>
          <!-- 旧源没有 chapters 字段时仍允许按漫画 ID 直接阅读。 -->
          <button
            v-if="curComic && detail?.chapters === undefined"
            class="btn btn-sm mt-1"
            @click="openReader({ id: curComic.comicId, title: detail?.title || '正文' })"
          >
            直接阅读
          </button>
        </div>
        <PageNav v-if="chapterPages > 1" :page="chapterPage" :pages="chapterPages" jumpable @change="changeChapterPage"/>
      </ChapterDirectory>
    </section>

    <ComicPreview v-if="detail && curComic && (detail.hasThumbnailLoader || (Array.isArray(detail.thumbnails) && detail.thumbnails.length))"
      :key="JSON.stringify([curComic.sourceKey, curComic.comicId])" :raw="detail.thumbnails" :can-jump="canJumpPreview"
      :source-key="curComic.sourceKey" :comic-id="curComic.comicId" :has-thumbnail-loader="detail.hasThumbnailLoader"
      :thumb-worker="!!thumbWorker[curComic.sourceKey]" @jump="jumpPreview" />

    <section v-if="detail && curComic && tagResults" :ref="props.model.book.relatedPanel"
      class="card c-chapters scroll-mt-20">
      <div class="c-block-head">
        <h2 class="h-sec">标签筛选 · {{ tagResults.target.label }}</h2>
        <button class="chip" @click="closeTags">关闭筛选</button>
      </div>
      <MediaGrid :empty="tagResults.list.length ? '' : '这个书源没有找到其他相关作品'">
        <MediaCard kind="comic" v-for="item in tagResults.list" :key="item.id" :title="item.title || item.id"
          :sub="item.subTitle" :cover="item.cover" @click="curComic && openComic(curComic.sourceKey,item.id)">
          <template v-if="thumbWorker[curComic.sourceKey] && item.cover" #cover>
            <ReaderImage :src="item.cover" worker thumb cover :source-key="curComic.sourceKey" :comic-id="item.id"
              ep-id="" wrap-class="h-full" img-class="h-full w-full object-cover" />
          </template>
        </MediaCard>
      </MediaGrid>
      <PageNav v-if="!tagBusy" :page="tagResults.page" :pages="tagResults.max"
        :has-next="tagResults.more" @change="p => findTag('', '', p)" />
    </section>
    <ComicSwitchDialog v-if="switching.visible.value" :model="switching" />
  </div>
</template>

<style scoped>
.c-detail {
  display: flex;
  flex-direction: column;
  gap: 28px;
}

.c-cur {
  font-size: 12.5px;
  color: var(--color-primary);
}

.c-block-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

/* ---- 详情 ---- */
.c-info {
  display: flex;
  flex-direction: column;
  gap: 24px;
  padding: 24px clamp(20px, 4vw, 32px);
}
@media (min-width: 640px) {
  .c-info {
    flex-direction: row;
  }
}
.c-info-cover-box {
  width: 152px;
  aspect-ratio: 3 / 4;
  flex: none;
  align-self: flex-start;
  overflow: hidden;
  border-radius: var(--radius-image);
}
.c-info-cover-box :deep(.c-info-cover) {
  display: block;
  width: 100%;
  height: 100%;
  border-radius: var(--radius-image);
  object-fit: cover;
}
.c-info h1 {
  font-size: clamp(20px, 2.2vw, 26px);
  font-weight: 800;
  line-height: 1.3;
}
.c-info-sub {
  margin-top: 4px;
  font-size: 13.5px;
  color: var(--color-text-subtle);
}
.c-info-src {
  margin-top: 8px;
  font-size: 12.5px;
  color: var(--color-text-subtle);
}
.c-info-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 10px;
}
.c-info-desc {
  margin-top: 12px;
  font-size: 14px;
  line-height: 1.75;
  color: var(--color-text-muted);
}
.c-info-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 16px;
}

.c-chapters {
  padding: 20px clamp(20px, 4vw, 28px);
}
@media (max-width: 639px) {
  .c-detail { gap: 12px; }
  .c-info, .c-chapters { padding: 16px; }
  .c-info { display: grid; grid-template-columns: minmax(0, 26%) minmax(0, 1fr); gap: 12px; }
  .c-info-body { display: contents; }
  .c-info-cover-box { width: 100%; min-height: 0; }
  .c-summary { grid-column: 1 / -1; min-width: 0; overflow-wrap: anywhere; }
  .c-info-cover-box + .c-info-body .c-summary { grid-column: 2; }
  .c-info h1 { font-size: 18px; line-height: 1.4; }
  .c-info-body > :not(.c-summary) { grid-column: 1 / -1; margin-top: 0; }
  .c-info-actions { grid-row: 2; }
  .c-info-actions button { flex: 1; min-height: 46px; justify-content: center; }
  .c-info-tags button { min-height: 36px; max-width: 100%; white-space: normal; overflow-wrap: anywhere; }
  .c-info-desc { overflow-wrap: anywhere; }
}
</style>
