<script setup lang="ts">
import { bookKind } from '@/lib/sourceSnapshot'
import { PAGE_SIZE } from '@/lib/mediaPages'
import Discovery from '@/components/Discovery.vue'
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
const { sources, srcIndex, curSource, sourceName, sourceOptions, levels } = props.model.registry
const {
  categories, activeCategory, catItems, catPage, catHasNext, loadingCat, categoryMessage,
  browseSort, browseShown, selectCategory, gotoCatPage, retryCategory,
} = props.model.catalog
const {
  q, searchedScope, searching, searchIssues, searchPage, searchHasNext, resultQuery,
  repeatSearch, search, gotoSearchPage, resultSort, SORT_OPTIONS, grouped, resultSrcFilter,
  searchSourceIdxs, resultItems, clearResults, excludedSource,
} = props.model.query
const { booting, boot, loadingSections, bookRows, sectionsErr, openBrowse, onMore } = props.model.discovery
const { shelf, displayShelf, loadRecent, fillCovers } = props.model.library
const { openBook, openSaved, backHome } = props.model
</script>

<template>
  <!-- ===== 首页 ===== -->
  <Discovery v-if="stage==='home'" kind="小说" :snapshot-source-id="curSource?.sourceId" :snapshot-kind="curSource?.enabledExplore === false ? undefined : bookKind(curSource?.bookSourceUrl)" v-model:query="q" v-model:source="srcIndex" :options="sourceOptions" :sections="bookRows" :loading="booting || loadingSections" @library="fillCovers" @restored="shelf.reload();loadRecent();fillCovers()" :error="err || sectionsErr" @retry="boot(true)" :canBrowse="!!categories.length" :tools="model.library" :shelf="displayShelf" @browse="openBrowse" @search="search(1)" @pick="openBook" @saved="openSaved" @resume="openSaved($event,true)" @more="onMore"/>
  <!-- ===== 搜索结果：直接替换主内容区 ===== -->
  <div v-else-if="stage === 'results'" class="book-results flex flex-col gap-7">
    <BrowseBar back-label="返回首页" @back="clearResults">
      <span class="text-[12.5px] text-faint" role="status">{{ searching ? '搜索中，已找到' : '共' }} {{ resultItems.length }} 本</span>
      <span v-if="q.trim()" class="chip on hidden sm:inline-flex">{{ q.trim() }}</span>
      <span class="text-[12.5px] text-faint">
        搜索范围：{{ searchedScope || '普通书源' }}
      </span>
    </BrowseBar>

    <SearchBar v-model="resultQuery" class="result-search" placeholder="搜索小说…" @submit="repeatSearch" />

    <BrowsePanel title="搜索结果">
      <p v-if="searchIssues.length" role="status" class="text-[13px] text-dim">
        {{ searchIssues.join('、') }}
      </p>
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
        <button class="chip" :class="{on:grouped}" @click="grouped=!grouped">合并同名同作者</button>
        <SelectMenu v-model="resultSort" :options="SORT_OPTIONS" />
        <button v-if="resultSrcFilter !== -1 || resultSort !== 'default' || !grouped" class="btn btn-ghost btn-sm"
          @click="resultSrcFilter = -1; resultSort = 'default'; grouped = true">清除筛选</button>
      </template>

      <MediaGrid
        :loading="searching && !resultItems.length"
        :empty="!resultItems.length ? err || '这些书源都没搜到相关内容' : ''"
      >
        <MediaCard
          v-for="(b, i) in resultItems"
          :key="i"
          :title="b.name"
          :cover="b.cover"
          :sub="b.author"
          :tag="sourceName(b.srcIndex)"
          @click="openBook(b.srcIndex, b.url, b.name, false, b.mediaKind)"
        />
      </MediaGrid>

      <PageNav
        v-if="!searching && resultItems.length"
        :page="searchPage"
        :pages="0"
        :has-next="searchHasNext"
        @change="gotoSearchPage"
      />
    </BrowsePanel>
  </div>

  <div v-else-if="stage === 'browse' || stage === 'section'" class="flex flex-col gap-7">
    <BrowseBar :back-label="stage === 'section' ? '返回' : '返回首页'" @back="backHome">
      <span class="hidden sm:inline text-[12.5px] text-faint">共 {{ browseShown.length }} 本</span>
      <span v-if="activeCategory" class="chip on hidden sm:inline-flex">{{ activeCategory.name }}</span>
    </BrowseBar>

    <BrowsePanel
      :title="stage === 'section' && activeCategory ? activeCategory.name : '浏览全部小说'"
      :category="activeCategory?.name"
      :category-key="activeCategory?.key"
    >
      <template #pills>
        <button
          v-for="category in categories"
          :key="category.key"
          type="button"
          class="chip"
          :class="{ on: activeCategory?.key === category.key }"
          :aria-pressed="activeCategory?.key === category.key"
          @click="selectCategory(category)"
        >
          {{ category.name }}
        </button>
      </template>

      <template #filters>
        <SelectMenu v-if="!activeCategory?.ranked" v-model="browseSort" :options="SORT_OPTIONS" />
        <span v-if="activeCategory" class="chip">{{ sourceName(activeCategory.srcIndex) }}</span>
        <span class="text-[12.5px] text-faint">{{ browseShown.length }} 本</span>
        <button v-if="browseSort !== 'default'" class="btn btn-ghost btn-sm" @click="browseSort = 'default'">
          清除筛选
        </button>
      </template>

      <p v-if="categoryMessage" role="status" class="text-sm text-dim">
        {{ categoryMessage }}
        <button type="button" class="btn btn-ghost btn-sm" @click="retryCategory">重试</button>
      </p>
      <MediaGrid
        v-if="loadingCat || browseShown.length || !categoryMessage"
        :loading="loadingCat"
        :empty="!browseShown.length ? '这个分类没有内容' : ''"
      >
        <MediaCard
          v-for="(b, i) in browseShown"
          :key="b.url"
          :title="b.name"
          :cover="b.cover"
          :sub="b.author"
          :tag="activeCategory?.ranked ? String((catPage - 1) * PAGE_SIZE + i + 1) : sourceName(b.srcIndex)"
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
  </div>
</template>

<style scoped>
.result-search { display: none; }
@media (max-width: 639px) {
  .book-results { gap: 12px; }
  .book-results .result-search { display: grid; }
  .book-results :deep(.browse-bar > button), .book-results :deep(.browse-pills button) { min-height: 42px; }
  .book-results :deep(.browse-pills) { flex-wrap: nowrap; overflow-x: auto; }
  .book-results :deep(.browse-pills button) { flex: none; }
}
</style>
