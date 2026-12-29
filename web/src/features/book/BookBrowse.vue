<script setup lang="ts">
import { bookKind } from '@/features/reader/sourceSnapshot'
import { PAGE_SIZE } from '@/lib/mediaPages'
import Discovery from '@/features/reader/Discovery.vue'
import SearchStatus from '@/features/reader/SearchStatus.vue'
import SearchResult from '@/features/reader/SearchResult.vue'
import MediaCard from '@/components/MediaCard.vue'
import SelectMenu from '@/components/SelectMenu.vue'
import PageNav from '@/components/PageNav.vue'
import BrowsePanel from '@/components/BrowsePanel.vue'
import BrowseBar from '@/components/BrowseBar.vue'
import SearchBar from '@/components/SearchBar.vue'
import MediaGrid from '@/components/MediaGrid.vue'
import type { BookPage } from './useBookPage'

const props = defineProps<{ model: BookPage['browse'] }>()
const { stage, err } = props.model.nav
const vCoverCard = props.model.registry.coverCard
const { sources, srcIndex, curSource, sourceName, sourceOptions, levels } = props.model.registry
const {
  categories, activeCategory, catItems, catPage, catHasNext, loadingCat, categoryMessage,
  browseSort, browseShown, selectCategory, gotoCatPage, retryCategory,
} = props.model.catalog
const {
  q, searchedScope, searching, searchIssues, searchPage, searchHasNext, resultQuery,
  progress, searchNotice, retryFailed, results, canFillPage,
  repeatSearch, search, gotoSearchPage, resultSort, SORT_OPTIONS, grouped, resultSrcFilter,
  searchSourceIdxs, multiSource, resultGroups, resultItems, clearResults, excludedSource,
} = props.model.query
const { booting, retryHome, loadingSections, bookRows, sectionsErr, openBrowse, onMore } = props.model.discovery
const { shelf, displayShelf, loadRecent, fillCovers } = props.model.library
const { openBook, openSaved, backHome } = props.model
</script>

<template>
  <!-- ===== 首页 ===== -->
  <Discovery v-if="stage !== 'results'"
    :catalog="stage === 'browse' || stage === 'section'"
    @home="backHome" kind="小说" :snapshot-source-id="curSource?.sourceId"
    :snapshot-kind="curSource?.enabledExplore === false ? undefined : bookKind(curSource?.bookSourceUrl)"
    v-model:query="q" v-model:source="srcIndex"
    :options="sourceOptions"
    :sections="bookRows"
    :loading="booting || loadingSections"
    @library="fillCovers" @restored="shelf.reload();loadRecent();fillCovers()"
    :error="err || sectionsErr" @retry="retryHome" :canBrowse="!!categories.length"
    :tools="model.library" :shelf="displayShelf"
    @history="model.openEntry"
    @browse="openBrowse" @search="search(1)"
    @pick="openBook"
    @saved="openSaved" @resume="openSaved($event,true)" @more="onMore"
  >
    <template #catalog>
      <p v-if="!activeCategory && loadingSections" class="empty" role="status">正在加载分类…</p>
      <p v-else-if="!activeCategory && sectionsErr" class="empty" role="status">
        {{ sectionsErr }}
        <button v-if="curSource?.enabledExplore !== false && curSource?.ruleExplore?.bookList" type="button" class="btn btn-ghost btn-sm" @click="retryHome">重试</button>
      </p>
      <BrowsePanel v-else
        :title="activeCategory ? sourceName(activeCategory.srcIndex) : '浏览全部小说'"
        :category="activeCategory?.name || '全部'"
        :category-key="activeCategory?.key"
        catalog
        :count="browseShown.length + ' 本'"
        v-model:sort="browseSort"
        :sort-options="activeCategory?.ranked ? undefined : SORT_OPTIONS"
      >
        <template #pills="{ close }">
          <div class="category-group">
            <button
              v-for="category in categories"
              :key="category.key"
              :title="category.name"
              type="button"
              class="chip"
              :class="{ on: activeCategory?.key === category.key }"
              :aria-pressed="activeCategory?.key === category.key"
              @click="selectCategory(category); close()"
            >
              <span>{{ category.name }}</span>
            </button>
          </div>
        </template>

        <p v-if="categoryMessage" role="status" class="text-sm text-dim">
          {{ categoryMessage }}
          <button type="button" class="btn btn-ghost btn-sm" @click="retryCategory">重试</button>
        </p>
        <MediaGrid
          v-if="loadingCat || browseShown.length || !categoryMessage"
          :loading="loadingCat && !browseShown.length"
          :empty="!browseShown.length ? '这个分类没有内容' : ''"
        >
          <MediaCard
            v-for="(b, i) in browseShown"
              v-cover-card="b"
            :key="JSON.stringify([b.srcIndex, b.url])"
            :title="b.name"
            :cover="b.cover"
            :sub="b.author"
            :tag="activeCategory?.ranked ? String((catPage - 1) * PAGE_SIZE + i + 1) : b.srcIndex === activeCategory?.srcIndex ? undefined : sourceName(b.srcIndex)"
            @click="openBook(b.srcIndex, b.url, b.name, false, b.mediaKind)"
          />
        </MediaGrid>

        <PageNav
          v-if="!loadingCat && catItems.length"
          :page="catPage"
          :pages="0"
          :has-next="catHasNext"
          @change="gotoCatPage"
        />
      </BrowsePanel>
    </template>
  </Discovery>
  <!-- ===== 搜索结果：直接替换主内容区 ===== -->
  <div v-else class="book-results flex flex-col gap-7">
    <BrowseBar back-label="返回首页" @back="clearResults">
      <span v-if="q.trim()" class="chip on hidden sm:inline-flex">{{ q.trim() }}</span>
      <span class="text-[12.5px] text-faint">
        搜索范围：{{ searchedScope || '普通书源' }}
      </span>
    </BrowseBar>

    <SearchBar v-model="resultQuery" class="result-search" placeholder="搜索小说…" @submit="repeatSearch" />

    <BrowsePanel title="搜索结果">
      <SearchStatus :searching="searching" :progress="progress" :issues="searchIssues"
        :notice="results.length ? searchNotice : ''" :count="resultItems.length" unit="本" @retry="retryFailed" />
      <div v-if="!searching && searchIssues.length && excludedSource===-1 && levels.get(curSource?.sourceId ?? 0) === false && bookKind(curSource?.bookSourceUrl)" class="flex gap-2 flex-wrap">
        <button v-if="sources.length>1" class="btn btn-soft btn-sm" @click="search(1,srcIndex)">用其他书源搜索</button>
        <a v-if="bookKind(curSource?.bookSourceUrl)==='ixdzs8'" :href="'https://ixdzs8.com/bsearch?q='+encodeURIComponent(q.trim())+'&page=1'" target="_blank" rel="noopener noreferrer" class="btn btn-ghost btn-sm">原站搜索</a>
      </div>
      <template #pills>
        <button class="chip" :class="{ on: resultSrcFilter === -1 }" @click="resultSrcFilter = -1">
          全部书源
        </button>
        <button
          v-for="idx in searchSourceIdxs"
          :key="idx"
          class="chip"
          :class="{ on: resultSrcFilter === idx }"
          @click="resultSrcFilter = idx"
        >
          {{ sourceName(idx) || `书源 ${idx + 1}` }}
        </button>
      </template>

      <template #filters>
        <button v-if="multiSource && resultSrcFilter === -1" class="chip" :class="{ on: grouped }"
          :aria-pressed="grouped" @click="grouped = !grouped">合并同名</button>
        <SelectMenu v-model="resultSort" :options="SORT_OPTIONS" />
        <button v-if="resultSrcFilter !== -1 || resultSort !== 'default' || (multiSource && !grouped)" class="btn btn-ghost btn-sm"
          @click="resultSrcFilter = -1; resultSort = 'default'; grouped = true">清除筛选</button>
      </template>

      <MediaGrid
        :stagger="false"
        :loading="searching && !resultItems.length"
        :empty="resultItems.length ? '' : results.length ? '本页没有这个书源的结果，请切换书源' : searchNotice || err || '这些书源都没搜到相关内容'"
      >
        <SearchResult
          v-for="{ item: b, versions } in resultGroups"
          :key="JSON.stringify([b.srcIndex, b.url])"
          :title="b.name" :current="b.srcIndex" :versions="versions"
          :source="v => v.srcIndex" :source-name="sourceName"
          @pick="v => openBook(v.srcIndex, v.url, v.name, false, v.mediaKind)"
        >
          <MediaCard
            v-cover-card="b"
            :title="b.name"
            :cover="b.cover"
            :sub="b.author"
            :tag="versions.length === 1 ? sourceName(b.srcIndex) : ''"
            @click="openBook(b.srcIndex, b.url, b.name, false, b.mediaKind)"
          />
        </SearchResult>
      </MediaGrid>

      <button v-if="!searching && canFillPage" class="btn btn-soft self-center"
        @click="gotoSearchPage(searchPage)">继续加载本页</button>
      <PageNav
        v-if="!searching && results.length"
        :page="searchPage"
        :pages="0"
        :has-next="searchHasNext && !canFillPage"
        @change="gotoSearchPage"
      />
    </BrowsePanel>
  </div>
</template>

<style scoped>
.result-search { display: none; }
.book-results :deep(.browse-pills) { flex-wrap: nowrap; overflow-x: auto; }
.book-results :deep(.browse-pills button) { flex: none; }
@media (max-width: 639px) {
  .book-results { gap: 12px; }
  .book-results .result-search { display: grid; }
  .book-results :deep(.browse-bar > button), .book-results :deep(.browse-pills button) { min-height: 42px; }
}
</style>
