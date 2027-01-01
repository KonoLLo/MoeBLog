<script setup lang="ts">
import { ChevronRight } from 'lucide-vue-next'
import MediaCard from '@/components/MediaCard.vue'
import ReaderImage from '@/features/reader/ReaderImage.vue'
import SelectMenu from '@/components/SelectMenu.vue'
import PageNav from '@/components/PageNav.vue'
import BrowsePanel from '@/components/BrowsePanel.vue'
import BrowseBar from '@/components/BrowseBar.vue'
import ComicTagSearchBar from './ComicTagSearchBar.vue'
import { selectedPublicSearchValues } from './comicPublicSearch'
import MediaGrid from '@/components/MediaGrid.vue'
import Discovery from '@/features/reader/Discovery.vue'
import SearchStatus from '@/features/reader/SearchStatus.vue'
import SearchResult from '@/features/reader/SearchResult.vue'
import { PAGE_SIZE } from '@/lib/mediaPages'
import type { ComicPageModel } from './useComicPage'

const props = defineProps<{ model: ComicPageModel['browse'] }>()
const { stage, err } = props.model.nav
const { sources, srcKey, thumbWorker, sourceName, sourceOptions, booting } = props.model.registry
const {
  q, submitSearch, searchedScope, searching, searchPage, searchMaxPage, searchHasNext,
  progress, searchNotice, searchIssues, retryFailed, canFillPage,
  resultSort, resultSrcFilter, searchSourceKeys, multiSource, grouped, resultGroups, resultItems, searchOptionsOpen, searchDraft,
  publicSearchGroups, publicSearchDefaults, openSearchOptions, pickSearchChoice, applySearchOptions,
  cancelSearchOptions, comicBlocked, search, gotoSearchPage,
} = props.model.query
const {
  sections, leaveResults, loadingHome, homeErr, catFilters, catCatalog, catParts, catSource,
  switchCatalog, curCat, catItems, loadingCat, catPage, catHasNext, retryHome, retryCategory,
  catalogTitle, catError, onMore, canExploreMore, openExploreMore, loadCategory, gotoCatPage, browseSort, browseShown,
  browseEmpty, openBrowseCat, SORT_OPTIONS, localTagSuggestions,
} = props.model.catalog
const { shelf, fillCovers, loadRecent, displayShelf } = props.model.library
const { openComic, backHome, openSaved } = props.model
function changeFilter(index: number, value: string | number) {
  const filter = catFilters.value[index]
  if (!filter || !curCat.value || filter.value === String(value)) return
  filter.value = String(value)
  void loadCategory(curCat.value, 1, { retainFilters: true })
}
</script>

<template>
  <!-- ===== 发现页 ===== -->
  <Discovery v-if="stage !== 'results'"
    :catalog="stage === 'browse' || stage === 'section'"
    @home="backHome"
    :snapshot-kind="srcKey==='comicabc'?'comicabc':undefined"
    v-model:query="q" v-model:source="srcKey"
    :options="sourceOptions" :search-component="ComicTagSearchBar" :suggestions="localTagSuggestions"
    :loading="booting || loadingHome"
    @library="fillCovers" @restored="shelf.reload();loadRecent();fillCovers()"
    :error="err || homeErr" @retry="retryHome" :canBrowse="!!catCatalog.length"
    :sections="sections"
    :tools="model.library" :shelf="displayShelf" @picture="openSaved"
    @history="model.openEntry"
    @browse="openBrowseCat()" @search="submitSearch"
    @pick="(key,id)=>openComic(key,id)"
    @saved="openSaved" @more="onMore"
  >
    <template #cover="{item}">
      <ReaderImage :src="item.cover" :worker="!!thumbWorker[item.sourceKey??item.source]" thumb cover
        :source-key="item.sourceKey??item.source" :comic-id="item.id" ep-id="" wrap-class="h-full w-full" img-class="h-full w-full object-cover"/>
    </template>
    <template #catalog>
      <p v-if="!catCatalog.length" class="empty" role="status">
        {{ loadingCat ? '正在加载分类…' : catError || browseEmpty }}
        <button v-if="catError" type="button" class="btn btn-ghost btn-sm" @click="retryCategory">重试</button>
      </p>
      <BrowsePanel v-else :title="catSource?.name || catalogTitle" :category-key="curCat"
        :category="curCat?.kind==='ranking' ? catalogTitle+' · '+curCat.label : curCat?.label || '全部'"
        catalog
        :count="browseShown.length + ' 部'"
        v-model:sort="browseSort"
        :sort-options="curCat?.kind === 'ranking' ? undefined : SORT_OPTIONS"
      >
        <template #pills="{ close }">
          <div v-if="catSource && catCatalog.length > 1" class="source-filter flex items-center gap-2">
            <span class="text-faint text-xs">书源</span>
            <SelectMenu sr-label="书源" :model-value="catSource.key"
              :options="catCatalog.map(x => ({value:x.src.key,label:x.src.name}))"
              @update:model-value="switchCatalog" />
          </div>
          <div v-for="(part, group) in catParts" :key="group" class="category-group w-full flex flex-wrap items-center gap-2">
            <span v-if="part.name" class="text-faint text-xs font-bold">{{ part.name }}</span>
            <template v-for="(c,i) in part.items" :key="i">
              <button class="chip" :aria-pressed="curCat === c" :class="{ on: curCat === c }"
                :title="c.label" @click="loadCategory(c,1,{explicitPreset:true}); close()"><span>{{ c.label }}</span></button>
              <button v-if="c.moreTarget && canExploreMore(catSource)" class="chip explore-more"
                :title="c.label + ' · 查看更多'" :aria-label="c.label + ' · 查看更多'" @click="openExploreMore(c)">
                <span>{{ c.label }}</span><ChevronRight :size="15" class="shrink-0" aria-hidden="true" />
              </button>
            </template>
          </div>
        </template>

        <template #filters>
          <template v-for="(filter,i) in catFilters" :key="i">
            <div v-if="filter.choices.length" class="source-filter flex items-center gap-2">
              {{ filter.label }}
              <div v-if="filter.choices.length >= 2 && filter.choices.length <= 3"
                class="filter-options" role="group" :aria-label="filter.label || ('筛选条件 ' + (i+1))">
                <button v-for="item in filter.choices" :key="item.value" type="button"
                  :title="item.label" :aria-pressed="filter.value === item.value" @click="changeFilter(i, item.value)">{{ item.label }}</button>
              </div>
              <SelectMenu v-else :sr-label="filter.label || ('筛选条件 ' + (i+1))" :model-value="filter.value" :options="filter.choices"
                @update:model-value="changeFilter(i, $event)" />
            </div>
          </template>
        </template>

        <div v-if="catError" class="text-sm text-dim" role="status">
          {{ catError }}
          <button class="btn btn-ghost btn-sm" @click="retryCategory">重试</button>
        </div>
        <MediaGrid v-if="!catError || catItems.length" :loading="loadingCat && !catItems.length" :empty="browseEmpty">
          <MediaCard kind="comic"
            v-for="(c, i) in browseShown"
            :key="c.sourceKey + '-' + c.id"
            :title="c.title || c.id"
            :cover="c.cover"
            :sub="c.subTitle"
            :tag="curCat?.kind === 'ranking' ? String((catPage - 1) * PAGE_SIZE + i + 1) : c.sourceKey === catSource?.key ? undefined : sourceName(c.sourceKey)"
            @click="openComic(c.sourceKey, c.id)"
          >
            <template v-if="thumbWorker[c.sourceKey] && c.cover" #cover>
              <ReaderImage
                :src="c.cover"
                worker
                thumb cover
                :source-key="c.sourceKey"
                :comic-id="c.id"
                ep-id=""
                wrap-class="h-full"
                img-class="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.04]"
              />
            </template>
          </MediaCard>
        </MediaGrid>

        <PageNav
          v-if="!loadingCat && catItems.length"
          :page="catPage"
          :pages="0"
          :has-next="!catError && catHasNext"
          @change="gotoCatPage"
        />
      </BrowsePanel>
    </template>
  </Discovery>
  <!-- ===== 搜索结果：直接替换主内容区 ===== -->
  <div v-else class="comic-results flex flex-col gap-7">
    <BrowseBar back-label="返回首页" @back="leaveResults">
      <span v-if="q.trim()" class="chip on">{{ q.trim() }}</span>
      <span class="text-[12.5px] text-faint">
        搜索范围：{{ searchedScope || '普通书源' }}
      </span>
    </BrowseBar>

    <div v-if="publicSearchDefaults" class="flex flex-col gap-2">
      <button class="btn btn-soft btn-sm self-start" :disabled="searching" :aria-expanded="searchOptionsOpen" @click="searchOptionsOpen?cancelSearchOptions():openSearchOptions()">搜索选项</button>
      <div v-if="searchOptionsOpen" class="comic-search-options flex flex-col gap-4">
        <fieldset v-for="(group,index) in publicSearchGroups" :key="index" class="flex flex-wrap gap-2">
          <legend class="text-sm mb-2">{{ group.label }}</legend>
          <button v-if="group.type==='dropdown'" class="chip" :class="{on:searchDraft[index]===null}" :aria-pressed="searchDraft[index]===null" @click="pickSearchChoice(index,null)">不指定</button>
          <button v-for="choice in group.choices" :key="choice.value" class="chip" :class="{on:selectedPublicSearchValues(group,searchDraft[index]).includes(choice.value)}" :aria-pressed="selectedPublicSearchValues(group,searchDraft[index]).includes(choice.value)" @click="pickSearchChoice(index,choice.value)">{{choice.label}}</button>
        </fieldset>
        <div class="flex flex-wrap gap-2">
          <button class="btn btn-soft btn-sm" @click="applySearchOptions">应用并搜索</button>
          <button class="btn btn-ghost btn-sm" @click="cancelSearchOptions">取消</button>
        </div>
      </div>
    </div>

    <div v-if="comicBlocked && !searching" class="flex gap-2 flex-wrap">
      <button v-if="sources.length>1" class="btn btn-soft btn-sm" @click="search(1,true)">用其他漫画源搜索</button>
      <a :href="'https://www.8comic.com/member/search.aspx?key='+encodeURIComponent(q.trim())+'&page=1'" target="_blank" rel="noopener noreferrer" class="btn btn-ghost btn-sm">原站搜索</a>
    </div>

    <BrowsePanel title="搜索结果">
      <template #pills>
        <button class="chip" :class="{ on: !resultSrcFilter }" @click="resultSrcFilter = ''">
          全部书源
        </button>
        <button
          v-for="key in searchSourceKeys"
          :key="key"
          class="chip"
          :class="{ on: resultSrcFilter === key }"
          @click="resultSrcFilter = key"
        >
          {{ sourceName(key) }}
        </button>
      </template>

      <template #filters>
        <button v-if="multiSource && !resultSrcFilter" class="chip" :class="{ on: grouped }"
          :aria-pressed="grouped" @click="grouped = !grouped">合并同名</button>
        <SelectMenu v-model="resultSort" :options="SORT_OPTIONS" />
        <button v-if="resultSrcFilter || resultSort !== 'default' || (multiSource && !grouped)" class="btn btn-ghost btn-sm"
          @click="resultSrcFilter = ''; resultSort = 'default'; grouped = true">清除筛选</button>
      </template>

      <SearchStatus :searching="searching" :progress="progress" :issues="searchIssues"
        :notice="searchSourceKeys.length ? searchNotice : ''" :count="resultItems.length" unit="部" @retry="retryFailed" />
      <MediaGrid
        :stagger="false"
        :loading="searching && !resultItems.length"
        :empty="resultItems.length ? '' : searchSourceKeys.length ? '本页没有这个书源的结果，请切换书源' : searchNotice || err || '这些书源都没搜到相关内容'"
      >
        <SearchResult
          v-for="{ item: c, versions } in resultGroups"
          :key="JSON.stringify([c.sourceKey, c.id])"
          :title="c.title || c.id" :current="c.sourceKey" :versions="versions"
          :source="v => v.sourceKey" :source-name="sourceName"
          @pick="v => openComic(v.sourceKey, v.id)"
        >
          <MediaCard kind="comic"
            :title="c.title || c.id"
            :cover="c.cover"
            :sub="c.subTitle"
            :tag="versions.length === 1 ? sourceName(c.sourceKey) : ''"
            @click="openComic(c.sourceKey, c.id)"
          >
            <template v-if="thumbWorker[c.sourceKey] && c.cover" #cover>
              <ReaderImage
                :src="c.cover"
                worker
                thumb cover
                :source-key="c.sourceKey"
                :comic-id="c.id"
                ep-id=""
                wrap-class="h-full"
                img-class="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.04]"
              />
            </template>
          </MediaCard>
        </SearchResult>
      </MediaGrid>

      <button v-if="!searching && canFillPage" class="btn btn-soft self-center"
        @click="gotoSearchPage(searchPage)">继续加载本页</button>
      <PageNav
        v-if="!searching && searchSourceKeys.length"
        :page="searchPage"
        :pages="searchMaxPage"
        :has-next="searchHasNext && !canFillPage"
        @change="gotoSearchPage"
      />
    </BrowsePanel>
  </div>
</template>

<style scoped>
.category-group > span { overflow-wrap: anywhere }
.comic-results :deep(.browse-pills) { flex-wrap: nowrap; overflow-x: auto; }
.comic-results :deep(.browse-pills button) { flex: none; }
</style>
