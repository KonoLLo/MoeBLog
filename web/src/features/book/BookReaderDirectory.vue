<script setup lang="ts">
import { chapterKey } from '@/lib/chapterChoice'
import PageNav from '@/components/PageNav.vue'
import { Search, X } from 'lucide-vue-next'
import type { BookPage } from './useBookPage'

const props = defineProps<{ model: BookPage['reader'] }>()
const { showToc, err } = props.model.nav
const { curChapter } = props.model.session
const { retryToc } = props.model.detail
const {
  chapters, chapterCount, tocQuery, tocDesc, shownChapterCount, tocIssue,
  visibleChapters, tocPage, tocPages, goToTocPage,
} = props.model.directory
const { pickChapter } = props.model.reader
</script>

<template>
  <Transition name="rd-drawer">
    <div v-if="showToc" class="rd-mask" @click.self="showToc = false">
      <aside class="rd-drawer left b-toc-drawer" role="dialog" aria-modal="true" aria-label="章节目录">
        <header class="rd-drawer-head">
          <div class="rd-drawer-title">
            <h3>目录</h3><span>{{ chapterCount }} 章</span>
          </div>
          <button class="rd-drawer-close" aria-label="关闭目录" @click="showToc = false"><X class="size-4" /></button>
        </header>
        <div class="b-toc-tools">
          <div class="b-toc-search">
            <Search />
            <input v-model="tocQuery" type="search" placeholder="搜索章名或章号"
              aria-label="搜索章名或章号" enterkeyhint="search"
              @keydown.enter="($event.target as HTMLInputElement).blur()" />
            <button v-if="tocQuery" class="b-toc-clear" aria-label="清空搜索" @click="tocQuery = ''">
              <X class="size-3.5" />
            </button>
          </div>
          <div class="b-toc-meta">
            <span role="status">{{ tocQuery.trim() ? `找到 ${shownChapterCount} 章` : `共 ${chapterCount} 章` }}</span>
            <button class="b-toc-sort" :aria-pressed="tocDesc" @click="tocDesc = !tocDesc">{{ tocDesc ? '倒序' : '正序' }}</button>
          </div>
        </div>
        <p v-if="tocIssue" class="p-3 text-sm text-dim" role="status">{{ tocIssue }}；当前目录仅包含已加载章节。</p>
        <div :ref="model.directory.tocDrawerList" class="b-toc-list">
          <div v-if="err" class="rd-empty">
            <p>{{ err }}</p>
            <button class="b-toc-retry" @click="retryToc">重试目录</button>
          </div>
          <div v-else-if="!chapters.length" class="rd-empty">正在加载目录…</div>
          <div v-else-if="!visibleChapters.length" class="rd-empty">没有匹配的章节</div>
          <template v-else>
            <template v-for="c in visibleChapters" :key="chapterKey(c)">
              <h4 v-if="c.isVolume" data-volume class="px-4 py-3 font-semibold text-sm break-words">{{c.name}}</h4>
              <button v-else
              class="b-toc-item"
              :class="{ on: curChapter?.url === c.url }"
              :aria-current="curChapter?.url === c.url ? 'true' : undefined"
              :title="c.name"
              @click="pickChapter(c)"
            >
              <span>{{ c.name }}</span>
              <span v-if="curChapter?.url === c.url" class="b-toc-now">当前</span>
            </button>
            </template>
          </template>
        </div>
        <PageNav v-if="!err && tocPages > 1" class="b-toc-pager" :page="tocPage" :pages="tocPages" jumpable @change="goToTocPage"/>
      </aside>
    </div>
  </Transition>
</template>

<style scoped>
.b-toc-pager { flex:none; padding:4px 8px 12px }
.b-toc-list > * { flex:none }
.b-toc-tools {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 16px 10px;
}
.b-toc-search {
  position: relative;
  display: flex;
  align-items: center;
}
.b-toc-search > svg {
  position: absolute;
  left: 12px;
  width: 16px;
  height: 16px;
  color: var(--rd-muted);
  pointer-events: none;
}
.b-toc-search input {
  width: 100%;
  height: 40px;
  padding: 0 38px 0 36px;
  border: 1px solid var(--rd-line);
  border-radius: 10px;
  background: var(--rd-input-bg);
  color: var(--rd-text);
  font-size: 14px;
  outline: none;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}
.b-toc-search input:focus {
  border-color: var(--rd-active-border);
}
.b-toc-search input::placeholder {
  color: var(--rd-muted);
  opacity: 0.8;
}
.b-toc-search input::-webkit-search-cancel-button {
  display: none;
}
.b-toc-clear {
  position: absolute;
  right: 5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: var(--radius-control);
  color: var(--rd-muted);
}
.b-toc-clear:hover {
  background: var(--rd-btn-bg-hover);
  color: var(--rd-text);
}
.b-toc-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 12px;
  color: var(--rd-muted);
}
.b-toc-sort {
  min-height: 30px;
  padding: 0 10px;
  border: 1px solid var(--rd-line);
  border-radius: 8px;
  background: var(--rd-btn-bg);
  color: var(--rd-text);
  font-size: 12px;
  font-weight: 600;
}
.b-toc-sort:hover {
  background: var(--rd-btn-bg-hover);
}
.b-toc-list {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 2px 10px 10px;
}
.b-toc-item {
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
.b-toc-item > span:first-child {
  min-width: 0;
  overflow-wrap: anywhere;
}
.b-toc-item:hover {
  background: var(--rd-btn-bg-hover);
}
.b-toc-item.on {
  background: var(--rd-active-bg);
  color: var(--rd-active-text);
  font-weight: 600;
}
.b-toc-now {
  flex: none;
  padding: 2px 6px;
  border: 1px solid var(--rd-active-border);
  border-radius: 999px;
  color: var(--rd-active-text);
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.04em;
}
.b-toc-retry {
  min-height: 34px;
  margin-top: 10px;
  padding: 0 14px;
  border: 1px solid var(--rd-btn-border);
  border-radius: 8px;
  background: var(--rd-btn-bg);
  color: var(--rd-text);
  font-size: 12.5px;
  font-weight: 600;
}

@media (max-width: 640px), (max-height: 500px) and (max-width: 960px) {
  .b-toc-search input {
    height: 42px;
    font-size: 16px;
  }
  .b-toc-item {
    min-height: 46px;
    font-size: 14px;
  }
  .b-toc-sort {
    min-height: 34px;
  }
}
</style>
