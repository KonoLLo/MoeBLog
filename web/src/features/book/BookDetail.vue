<script setup lang="ts">
import { chapterKey } from './chapterChoice'
import ChapterDirectory from '@/features/reader/ChapterDirectory.vue'
import { Loader2 } from 'lucide-vue-next'
import PageNav from '@/components/PageNav.vue'
import DetailActions from '@/features/reader/DetailActions.vue'
import LazyImage from '@/components/LazyImage.vue'
import { bookShelfMetadata } from './bookShelfScan'
import type { BookPage } from './useBookPage'

const props = defineProps<{ model: BookPage['detail'] }>()
const { err } = props.model.nav
const { sources, srcIndex, curSource, sourceName } = props.model.registry
const { shelf, sourceKey } = props.model.library
const {
  book, info, infoLoading, infoIssue, coverBroken, bookCover, fromStage, introOpen, kindTags,
  retryToc, chapterKind, imageAllowed, recentChapter, otherBooks, trailIssue,
} = props.model.detail
const {
  chapters, chapterCount, tocIssue, tocQuery, tocDesc, tocPage, shownChapters,
  shownChapterCount, tocPages, visibleChapters, goToTocPage,
} = props.model.directory
const { read, readFirst, resumeBook } = props.model.reader
const { switcher, backFromBook, findOtherEdition } = props.model

function toggleShelf() {
  if (!book.value) return
  const { author, finished } = bookShelfMetadata(info.value, book.value.url)
  shelf.toggle({ source: sourceKey.value, id: book.value.url, title: book.value.name,
    sub: sourceName(srcIndex.value), cover: bookCover.value, author, finished })
}
</script>

<template>
  <!-- ===== 目录 ===== -->
  <div class="book-detail space-y-5">
    <DetailActions :origin="model.library.history.active.value && fromStage==='home' ? 'history' : fromStage" unit="书架" :ready="!!book && !!chapterCount"
      :saved="!!book && shelf.contains(sourceKey,book.url)" @back="backFromBook"
      @toggle="toggleShelf" />
    <section class="card p-6">
      <div class="book-overview flex gap-5">
        <div
          v-if="bookCover && !coverBroken"
          class="h-[136px] w-[96px] shrink-0 overflow-hidden rounded-[var(--r-s)] border border-line bg-surface-2"
        >
          <LazyImage
            :src="bookCover"
            alt=""
            class="h-full w-full object-cover"
            @error="coverBroken = true"
          />
        </div>
        <div class="min-w-0 flex-1">
          <h1 class="text-[20px] font-extrabold">{{ info?.name || book?.name }}</h1>
          <p class="mt-1 text-[13px] text-faint">
            <span v-if="info?.author" class="block">{{ info.author }}</span>
            {{ curSource?.bookSourceName || curSource?.name }} · 共 {{ chapterCount }} 章
          </p>
          <div v-if="kindTags.length" class="mt-2 flex flex-wrap gap-1.5">
            <span v-for="t in kindTags" :key="t" class="chip">{{ t }}</span>
          </div>
          <p v-if="info?.lastChapter || info?.updateTime || info?.wordCount" class="mt-2 text-[12.5px] text-faint">
            <template v-if="info?.lastChapter">最新：{{ info.lastChapter }}</template>
            <template v-if="info?.updateTime"> · {{ info.updateTime }}</template>
            <template v-if="info?.wordCount"> · {{ info.wordCount }}</template>
          </p>
        </div>
      </div>
      <div v-if="sources.length > 1 && book" class="mt-3 flex flex-wrap gap-2">
        <button class="btn btn-soft btn-sm" :disabled="infoLoading" @click="switcher.open()">智能换源</button>
        <button class="chip" v-for="b in otherBooks" :key="b.srcIndex+'-'+b.url" :disabled="infoLoading" @click="switcher.open(b)">换至 {{sourceName(b.srcIndex)}}</button>
      </div>
      <p v-if="trailIssue" role="status" class="mt-2 text-sm text-dim">
        {{ trailIssue }} <button class="text-primary-deep" @click="retryToc">重试分段目录</button>
      </p>
      <div v-if="chapterCount" class="book-actions mt-4 flex gap-2">
        <button v-if="recentChapter" class="btn" @click="resumeBook">继续阅读</button>
        <button class="btn" :class="{ 'btn-soft': recentChapter }" @click="readFirst">
          {{recentChapter ? '从头阅读' : '开始阅读'}}
        </button>
      </div>
      <div v-if="info?.intro" class="mt-4 text-[13px] leading-relaxed text-dim">
        <p :class="{ 'intro-preview': !introOpen && info.intro.length > 80 }" class="whitespace-pre-line">{{ info.intro }}</p>
        <button v-if="info.intro.length > 80" class="intro-toggle" :aria-expanded="introOpen" @click="introOpen = !introOpen">{{ introOpen ? '收起简介' : '展开简介' }}</button>
      </div>
      <p v-else-if="infoLoading" class="mt-4 flex items-center gap-2 text-[13px] text-faint">
        <Loader2 class="size-4 animate-spin" />加载书籍详情…
      </p>
      <p v-if="infoIssue" role="status" class="mt-3 text-sm text-dim">{{ infoIssue }}</p>
    </section>

    <section :ref="model.directory.tocStart" class="card p-6 scroll-mt-24">
      <ChapterDirectory v-model:query="tocQuery" v-model:descending="tocDesc" :shown-chapter-count="shownChapterCount">
        <p v-if="tocIssue && chapters.length" role="status" class="my-3 text-sm text-dim">
          {{ tocIssue }}；已显示成功加载的章节。
          <button class="btn btn-soft btn-sm" @click="retryToc">重试目录</button>
        </p>
        <div v-if="err" class="empty">
          {{ err }}
          <template v-if="book && /^https:\/\/ixdzs8\.com\/read\//i.test(book.url)">
            <a :href="book.url" target="_blank" rel="noopener noreferrer" class="btn btn-soft btn-sm">原站目录</a>
            <button v-if="book.name && sources.length > 1" class="btn btn-soft btn-sm" @click="findOtherEdition">搜索同名书</button>
          </template>
          <button v-if="book" class="btn btn-soft btn-sm" @click="retryToc">重试目录</button>
        </div>
        <div v-else-if="!chapters.length" class="skel h-40"></div>
        <div v-else-if="!shownChapters.length" class="empty !py-8">没有匹配的章节</div>
        <div v-else class="toc-list">
          <template v-for="c in visibleChapters" :key="chapterKey(c)">
            <h3 v-if="c.isVolume" data-toc-row data-volume class="col-span-full mt-2 px-2 text-[13px] font-semibold text-dim break-words">{{c.name}}</h3>
            <button v-else data-toc-row
              :aria-current="recentChapter?.url === c.url ? 'true' : undefined"
              :title="c.name"
              :disabled="chapterKind(c)==='audio' || (chapterKind(c)==='image' && !imageAllowed(c))"
              @click="read(c)"
            >
              {{c.name}}
            </button>
          </template>
        </div>
        <p v-if="chapters.length && !chapterCount" role="status" class="text-dim text-sm mt-3">仅有分卷标题，没有可阅读章节。</p>
        <PageNav v-if="tocPages > 1" :page="tocPage" :pages="tocPages" jumpable @change="goToTocPage" />
      </ChapterDirectory>
    </section>
  </div>
</template>

<style scoped>
.intro-toggle { display: none; }
@media (max-width: 639px) {
  .book-detail > section { padding: 16px; margin-block: 12px 0; }
  .book-detail > :deep(.detail-actions) { margin-bottom: 0; }
  .book-overview { gap: 12px; overflow-wrap: anywhere; }
  .book-overview > div:first-child:not(:only-child) { width: 26%; height: auto; aspect-ratio: 3 / 4; align-self: flex-start; }
  .book-overview h1 { font-size: 18px; line-height: 1.4; }
  .book-actions .btn { flex: 1; min-height: 46px; justify-content: center; }
  .intro-preview { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; }
  .intro-toggle { display: block; font-weight: 600; color: var(--primary-deep); min-height: 40px; }
}
</style>
