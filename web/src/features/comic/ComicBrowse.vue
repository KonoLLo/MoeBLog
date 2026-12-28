<script setup lang="ts">
import MediaCard from '@/components/MediaCard.vue'
import ComicImage from '@/components/ComicImage.vue'
import SelectMenu from '@/components/SelectMenu.vue'
import PageNav from '@/components/PageNav.vue'
import BrowsePanel from '@/components/BrowsePanel.vue'
import BrowseBar from '@/components/BrowseBar.vue'
import ComicTagSearchBar from '@/components/ComicTagSearchBar.vue'
import { selectedPublicSearchValues } from '@/lib/comicPublicSearch'
import MediaGrid from '@/components/MediaGrid.vue'
import Discovery from '@/components/Discovery.vue'
import { PAGE_SIZE } from '@/lib/mediaPages'
import type { ComicPageModel } from './useComicPage'

const props = defineProps<{ model: ComicPageModel['browse'] }>()
const { stage, err } = props.model.nav
const { sources, srcKey, thumbWorker, sourceName, sourceOptions, booting } = props.model.registry
const {
  q, submitSearch, searchedScope, searching, searchPage, searchMaxPage, searchHasNext,
  resultSort, resultSrcFilter, searchSourceKeys, resultItems, searchOptionsOpen, searchDraft,
  publicSearchGroups, publicSearchDefaults, openSearchOptions, pickSearchChoice, applySearchOptions,
  cancelSearchOptions, comicBlocked, search, gotoSearchPage,
} = props.model.query
const {
  sections, leaveResults, loadingHome, homeErr, catFilters, catCatalog, catParts, catSource,
  switchCatalog, curCat, catItems, loadingCat, catPage, catHasNext, retryHome,
  catalogTitle, catError, onMore, canExploreMore, openExploreMore, loadCategory, gotoCatPage, browseSort, browseShown,
  browseEmpty, openBrowseCat, SORT_OPTIONS, localTagSuggestions,
} = props.model.catalog
const { shelf, fillCovers, loadRecent, displayShelf } = props.model.library
const { openComic, backHome, openSaved } = props.model
</script>

<template>
  <!-- ===== 发现页 ===== -->
  <Discovery v-if="stage==='home'" :snapshot-kind="srcKey==='comicabc'?'comicabc':undefined" v-model:query="q" v-model:source="srcKey" :options="sourceOptions" :search-component="ComicTagSearchBar" :suggestions="localTagSuggestions" :loading="booting || loadingHome" @library="fillCovers" @restored="shelf.reload();loadRecent();fillCovers()" :error="err || homeErr" @retry="retryHome" :canBrowse="!!catCatalog.length" :sections="sections" :tools="model.library" :shelf="displayShelf" @picture="openSaved" @browse="openBrowseCat()" @search="submitSearch" @pick="(key,id)=>openComic(key,id)" @saved="openSaved" @resume="openSaved($event, true)" @more="onMore">
    <template #cover="{item}">
      <ComicImage :src="item.cover" :worker="!!thumbWorker[item.sourceKey??item.source]" thumb
        :source-key="item.sourceKey??item.source" :comic-id="item.id" ep-id="" wrap-class="h-full w-full" img-class="h-full w-full object-cover"/>
    </template>
  </Discovery>
  <!-- ===== 搜索结果：直接替换主内容区 ===== -->
  <div v-else-if="stage === 'results'" class="flex flex-col gap-7">
    <BrowseBar back-label="返回首页" @back="leaveResults">
      <span class="text-[12.5px] text-faint" role="status">{{ searching ? '搜索中，已找到' : '共' }} {{ resultItems.length }} 部</span>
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
        <SelectMenu v-model="resultSort" :options="SORT_OPTIONS" />
        <button class="btn btn-ghost btn-sm" @click="leaveResults">清除筛选</button>
      </template>

      <MediaGrid
        :loading="searching && !resultItems.length"
        :empty="!resultItems.length ? err || '这些书源都没搜到相关内容' : ''"
      >
        <MediaCard
          v-for="c in resultItems"
          :key="c.sourceKey + '-' + c.id"
          :title="c.title || c.id"
          :cover="c.cover"
          :sub="c.subTitle"
          :tag="sourceName(c.sourceKey)"
          @click="openComic(c.sourceKey, c.id)"
        >
          <template v-if="thumbWorker[c.sourceKey] && c.cover" #cover>
            <ComicImage
              :src="c.cover"
              worker
              thumb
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
        v-if="!searching && resultItems.length"
        :page="searchPage"
        :pages="searchMaxPage"
        :has-next="searchHasNext"
        @change="gotoSearchPage"
      />
    </BrowsePanel>
  </div>

  <!-- ===== 浏览页：完整分类筛选 + 网格 ===== -->
  <div v-else-if="stage === 'browse' || stage === 'section'" class="flex flex-col gap-7">
    <BrowseBar :back-label="stage === 'section' ? '返回' : '返回首页'" @back="backHome">
      <span class="hidden sm:inline text-[12.5px] text-faint">共 {{ browseShown.length }} 部</span>
      <span v-if="curCat" class="chip on hidden sm:inline-flex">{{ curCat.label }}</span>
    </BrowseBar>

    <BrowsePanel :title="catalogTitle" :category-key="curCat" :category="curCat?.label || '全部'">
      <template #pills>
        <div v-if="catSource && catCatalog.length > 1" class="w-full flex flex-wrap items-center gap-2">
          <span class="text-faint text-xs">书源</span>
          <SelectMenu :model-value="catSource.key"
            :options="catCatalog.map(x => ({value:x.src.key,label:x.src.name}))"
            @update:model-value="switchCatalog" />
        </div>
        <div v-for="(part, group) in catParts" :key="group" class="category-group w-full flex flex-wrap items-center gap-2">
          <span v-if="part.name" class="text-faint text-xs font-bold" :class="{ 'board-name': part.items[0].kind === 'ranking' }">{{ part.name }}</span>
          <template v-for="(c,i) in part.items" :key="i">
            <button class="chip" :aria-pressed="curCat === c" :class="{ on: curCat === c }"
              @click="loadCategory(c,1,{explicitPreset:true})">{{ c.label }}</button>
            <button v-if="c.moreTarget && canExploreMore(catSource)" class="chip explore-more"
              @click="openExploreMore(c)">{{ c.label }} · 查看更多</button>
          </template>
        </div>
      </template>

      <template #filters>
        <SelectMenu v-if="curCat?.kind !== 'ranking'" v-model="browseSort" :options="SORT_OPTIONS" />
        <template v-for="(filter,i) in catFilters" :key="i">
          <div v-if="filter.choices.length" class="flex items-center gap-2">
            {{ filter.label }}
            <SelectMenu :model-value="filter.value" :options="filter.choices"
              @update:model-value="value => { filter.value = String(value); if (curCat) loadCategory(curCat, 1, {retainFilters:true}) }" />
          </div>
        </template>
        <span v-if="catSource && catCatalog.length === 1" class="chip">{{ catSource.name }}</span>
        <span class="text-[12.5px] text-faint">{{ browseShown.length }} 部</span>
        <button v-if="browseSort !== 'default'" class="btn btn-ghost btn-sm" @click="browseSort = 'default'">
          重置本页排序
        </button>
      </template>

      <div v-if="catError && curCat" class="empty" role="status">
        {{ catError }}
        <button class="btn btn-ghost btn-sm" @click="loadCategory(curCat)">重试</button>
      </div>
      <MediaGrid v-else :loading="loadingCat" :empty="browseEmpty">
        <MediaCard
          v-for="(c, i) in browseShown"
          :key="c.sourceKey + '-' + c.id"
          :title="c.title || c.id"
          :cover="c.cover"
          :sub="c.subTitle"
          :tag="curCat?.kind === 'ranking' ? String((catPage - 1) * PAGE_SIZE + i + 1) : sourceName(c.sourceKey)"
          @click="openComic(c.sourceKey, c.id)"
        >
          <template v-if="thumbWorker[c.sourceKey] && c.cover" #cover>
            <ComicImage
              :src="c.cover"
              worker
              thumb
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
        :has-next="catHasNext"
        @change="gotoCatPage"
      />
    </BrowsePanel>
  </div>
</template>

<style scoped>
/* 收起筛选后也需区分不同榜单的同名周期。 */
.category-group > .board-name {
  display: inline-block !important;
  overflow-wrap: anywhere;
}
</style>
