<script setup lang="ts">
import MediaCard from '@/components/MediaCard.vue'
import ComicImage from '@/components/ComicImage.vue'
import ComicPreview from '@/components/ComicPreview.vue'
import PageNav from '@/components/PageNav.vue'
import DetailActions from '@/components/DetailActions.vue'
import ComicChapterGroupPicker from '@/components/ComicChapterGroupPicker.vue'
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
  setChapterOrder, curComicSourceName, tagGroups, tagResults, related, recommendationPage,
  recommendationMore, recommendationPages, shownRecommendationPage, recommendationRows,
  changeRecommendationPage, openRecommendation, tagBusy, closeTags, findTag,
  historyStack, retryDetail,
} = props.model.book
const { openReader, resumeComic, readFirst, jumpPreview } = props.model.reader
const { backHome } = props.model
</script>

<template>
  <!-- ===== 详情 ===== -->
  <div class="c-detail">
    <DetailActions :origin="historyStack.length ? 'detail' : fromStage" unit="收藏"
      :ready="!!curComic && !!detail && !err" :saved="!!curComic && shelf.contains(curComic.sourceKey,curComic.comicId)"
      @back="backHome" @toggle="curComic && detail && shelf.toggle({source:curComic.sourceKey,id:curComic.comicId,title:detail.title,sub:curComicSourceName,cover:detail.cover,...comicLabels(detail)})" />

    <div v-if="err" class="card empty flex flex-col items-center gap-3">
      <span>{{ err }}</span>
      <a v-if="curComic?.sourceKey==='comicabc' && /^\d+$/.test(curComic.comicId)" :href="'https://www.8comic.com/html/'+curComic.comicId+'.html'" target="_blank" rel="noopener noreferrer" class="btn btn-soft btn-sm">原站目录</a>
      <button v-if="curComic" class="btn btn-soft btn-sm" type="button" @click="retryDetail">重试</button>
    </div>

    <section v-else-if="detail" class="card c-info">
      <ComicImage
        v-if="detail.cover"
        :src="detail.cover"
        :worker="!!curComic && !!thumbWorker[curComic.sourceKey]"
        thumb
        :source-key="curComic?.sourceKey"
        :comic-id="curComic?.comicId"
        ep-id=""
        wrap-class="c-info-cover-box"
        img-class="c-info-cover"
      />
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

        <div v-if="episodes.length" class="c-info-actions">
          <button v-if="recentEp" class="btn" @click="resumeComic">继续阅读</button>
          <button class="btn" :class="{ 'btn-soft': recentEp }" @click="readFirst">{{ recentEp ? '从头阅读' : '开始阅读' }}</button>
        </div>
      </div>
    </section>
    <div v-else class="skel h-56"></div>

    <section v-if="detail" class="card c-chapters">
      <div class="c-block-head chapter-heading flex-wrap scroll-mt-24">
        <h2 class="h-sec">章节目录</h2>
        <span class="text-[12.5px] text-faint">{{ episodes.length }} 话</span>
        <div v-if="episodes.length>1" class="flex gap-1 ml-auto">
          <button v-for="(label,i) in ['正序','倒序']" :key="label" class="btn btn-sm"
            :class="descending===!!i?'btn-soft':'btn-ghost'" :aria-pressed="descending===!!i" @click="setChapterOrder(!!i)">{{label}}</button>
        </div>
      </div>
      <ComicChapterGroupPicker class="c-directory-groups mb-3" :groups="directory.groups" :selected="chapterGroup" @change="selectChapterGroup"/>
      <div v-if="episodes.length" class="c-eps">
        <button
          v-for="index in chapterIndices"
          :key="index"
          class="c-ep"
          :class="{ on: recentEp === episodes[index] }"
          :title="episodes[index].title"
          @click="openReader(episodes[index])"
        >
          {{curComic&&shelf.positions.value[episodeKey(curComic,episodes[index])]!=null?"✓ ":""}}{{ episodes[index].group ? episodes[index].group + ' · ' : '' }}{{ episodes[index].title || `第 ${index + 1} 话` }}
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
      <PageNav :page="chapterPage" :pages="chapterPages" :jumpable="chapterPages>7" @change="changeChapterPage"/>
    </section>

    <ComicPreview v-if="detail && curComic && (detail.hasThumbnailLoader || (Array.isArray(detail.thumbnails) && detail.thumbnails.length))"
      :key="JSON.stringify([curComic.sourceKey, curComic.comicId])" :raw="detail.thumbnails" :can-jump="canJumpPreview"
      :source-key="curComic.sourceKey" :comic-id="curComic.comicId" :has-thumbnail-loader="detail.hasThumbnailLoader"
      :thumb-worker="!!thumbWorker[curComic.sourceKey]" @jump="jumpPreview" />

    <section v-if="detail && curComic && (tagResults || related.length)" :ref="props.model.book.relatedPanel"
      class="card c-chapters scroll-mt-20">
      <div class="c-block-head">
        <h2 class="h-sec">{{ tagResults ? '相关作品 · ' + tagResults.target.label : '相关推荐' }}</h2>
        <button v-if="tagResults" class="chip" @click="closeTags">关闭筛选</button>
        <button v-else-if="recommendationPages" type="button" class="chip" :aria-expanded="shownRecommendationPage>0"
          @click="shownRecommendationPage ? recommendationPage=0 : changeRecommendationPage(1)">
          {{ shownRecommendationPage ? '返回首组推荐' : '更多推荐 · ' + recommendationMore.items.length + (recommendationMore.limited ? '+' : '') }}
        </button>
      </div>
      <div v-show="!!tagResults || !shownRecommendationPage">
      <MediaGrid :empty="related.length ? '' : '这个书源没有找到其他相关作品'">
        <MediaCard v-for="item in related" :key="item.id" :title="item.title || item.id"
          :sub="item.subTitle" :cover="item.cover" @click="curComic && openComic(curComic.sourceKey,item.id)">
          <template v-if="thumbWorker[curComic.sourceKey] && item.cover" #cover>
            <ComicImage :src="item.cover" worker thumb :source-key="curComic.sourceKey" :comic-id="item.id"
              ep-id="" wrap-class="h-full" img-class="h-full w-full object-cover" />
          </template>
        </MediaCard>
      </MediaGrid>
      </div>
      <div v-if="!tagResults && shownRecommendationPage" class="mt-4">
        <p class="text-xs text-muted mb-2">更多作品为文字列表，浏览列表不会额外加载封面。</p>
        <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
          <button v-for="item in recommendationRows" :key="item.id" type="button" class="c-ep" :title="item.title"
            @click="openRecommendation(item.id)">{{ item.title }}</button>
        </div>
        <PageNav :page="shownRecommendationPage" :pages="recommendationPages" @change="changeRecommendationPage" />
        <p v-if="recommendationMore.limited" class="text-xs text-muted mt-2">推荐数据较多，仅显示有限的列表。</p>
      </div>
      <PageNav v-if="tagResults && !tagBusy" :page="tagResults.page" :pages="tagResults.max"
        :has-next="tagResults.more" @change="p => findTag('', '', p)" />
    </section>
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
.c-eps {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;

}
@media (min-width: 640px) {
  .c-eps {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
@media (min-width: 1024px) {
  .c-eps {
    grid-template-columns: repeat(6, minmax(0, 1fr));
  }
}
.c-ep {
  overflow: hidden;
  padding: 9px 12px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-control);
  font-size: 13.5px;
  font-weight: 500;
  color: var(--color-text-muted);
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition:
    background var(--dur-fast) var(--ease-out),
    border-color var(--dur-fast) var(--ease-out),
    color var(--dur-fast) var(--ease-out);
}
.c-ep:hover {
  border-color: var(--primary-line);
  background: var(--color-primary-soft);
  color: var(--color-primary);
}
.c-ep.on {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
  color: var(--color-primary);
  font-weight: 700;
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
  .c-eps { margin-top: 12px; }
  .c-ep { min-height: 46px; }
}
</style>
