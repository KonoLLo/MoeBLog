<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { Calendar, ChevronRight, Eye, List, Loader2, MessageSquare, Send, Sparkles, X } from 'lucide-vue-next'
import { api, post as postJson } from '@/lib/api'
import { RequestScope } from '@/lib/abort'
import { render, toc } from '@/lib/markdown'
import { fmtDate, fmtAgo } from '@/lib/format'
import { toast } from '@/lib/toast'
import SideStats from '@/components/SideStats.vue'
import { highlight } from '@/lib/prism'
import { SITE_DEFAULTS, siteFlag, siteInt, useSiteConfig } from '@/lib/siteConfig'

interface Post {
  slug: string
  title: string
  content: string
  excerpt: string | null
  aiSummary: string | null
  category: string | null
  tags: string[]
  views: number
  cover: string | null
  createdAt: number
}
interface Comment {
  id: number
  author: string
  content: string
  created_at: number
}

const route = useRoute()
const cfg = useSiteConfig()
const siteName = computed(() => cfg.value.site_name || SITE_DEFAULTS.siteName)
const commentsEnabled = computed(() => siteFlag(cfg.value.comments_enabled, SITE_DEFAULTS.commentsEnabled))
const commentMax = computed(() =>
  siteInt(cfg.value.comment_max_length, SITE_DEFAULTS.commentMaxLength, 1, 5000),
)
const authorMax = computed(() =>
  siteInt(cfg.value.comment_author_max_length, SITE_DEFAULTS.commentAuthorMaxLength, 1, 50),
)

const article = ref<Post | null>(null)
const comments = ref<Comment[]>([])
const commentSection = ref<HTMLElement>()
const commentsLoading = ref(false)
const commentsLoaded = ref(false)
const commentsError = ref(false)
let commentsObserver: IntersectionObserver | undefined
const loading = ref(true)
const err = ref('')

const author = ref('')
const text = ref('')
const sending = ref(false)

const progress = ref(0)
const tocOpen = ref(false)

const slug = computed(() => String(route.query.slug || ''))
const body = computed(() => render(article.value?.content))
const outline = computed(() => toc(article.value?.content))
/** 目录只在标题数量足够时才出现 */
const showToc = computed(() => outline.value.length > 1)

const postScope = new RequestScope()
const commentsScope = new RequestScope()

async function loadPost() {
  const signal = postScope.next()
  if (!slug.value) {
    err.value = '缺少文章标识'
    loading.value = false
    return
  }
  loading.value = true
  err.value = ''
  tocOpen.value = false
  try {
    const r = await api<{ post: Post }>('/api/blog/posts/' + encodeURIComponent(slug.value), { signal })
    if (signal.aborted) return
    article.value = r.post
  } catch (e) {
    if (signal.aborted) return
    err.value = e instanceof Error ? e.message : '加载失败'
    article.value = null
  } finally {
    if (!signal.aborted) loading.value = false
  }

  // 必须等骨架屏撤掉、正文渲染出来之后才能注入
  await nextTick()
  if (signal.aborted) return
  mountCodeBlocks()
}

/** 正文是 v-html 渲染的，语法高亮和工具条只能在渲染后补 */
function mountCodeBlocks() {
  const root = document.querySelector('.prose')
  if (!root) return
  highlight(root)

  root.querySelectorAll('pre').forEach((pre) => {
    if (pre.parentElement?.classList.contains('codeblock')) return
    const code = pre.querySelector('code')
    const lang = code?.getAttribute('data-lang') || 'text'

    const wrap = document.createElement('div')
    wrap.className = 'codeblock'
    pre.parentNode?.insertBefore(wrap, pre)
    wrap.appendChild(pre)

    const head = document.createElement('div')
    head.className = 'cb-head'

    const label = document.createElement('span')
    label.className = 'cb-lang'
    label.textContent = lang

    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'cb-copy'
    btn.textContent = '复制'
    btn.addEventListener('click', () => {
      navigator.clipboard?.writeText(code?.textContent ?? '')
      toast('代码已复制', 'ok')
      btn.textContent = '已复制'
      setTimeout(() => (btn.textContent = '复制'), 1500)
    })

    head.append(label, btn)
    wrap.insertBefore(head, pre)
  })
}

async function loadComments(force = false) {
  if (!slug.value || !commentsEnabled.value || (!force && (commentsLoading.value || commentsLoaded.value))) return
  commentsObserver?.disconnect()
  commentsObserver = undefined
  const signal = commentsScope.next()
  commentsLoading.value = true
  commentsError.value = false
  try {
    const r = await api<{ comments: Comment[] }>(`/api/blog/posts/${encodeURIComponent(slug.value)}/comments`, { signal })
    if (!signal.aborted) {
      comments.value = r.comments
      commentsLoaded.value = true
    }
  } catch {
    if (!signal.aborted) commentsError.value = true
  } finally {
    if (!signal.aborted) commentsLoading.value = false
  }
}

function resetComments() {
  commentsObserver?.disconnect()
  commentsObserver = undefined
  commentsScope.abort()
  comments.value = []
  commentsLoaded.value = commentsLoading.value = commentsError.value = false
}

watch([commentSection, commentsEnabled], ([section, enabled]) => {
  commentsObserver?.disconnect()
  commentsObserver = undefined
  if (!enabled) { resetComments(); return }
  if (!section || commentsLoaded.value || commentsLoading.value) return
  if (typeof IntersectionObserver === 'undefined') { void loadComments(); return }
  const watchedSlug = slug.value
  commentsObserver = new IntersectionObserver(entries => {
    if (watchedSlug === slug.value && section === commentSection.value && entries.some(e => e.isIntersecting)) void loadComments()
  }, { rootMargin: '400px' })
  commentsObserver.observe(section)
}, { flush: 'post' })

async function submit() {
  if (!commentsEnabled.value) return
  const content = text.value.trim()
  if (!content || sending.value) return
  if (content.length > commentMax.value) {
    toast(`评论最多 ${commentMax.value} 个字`, 'err')
    return
  }
  if (author.value.trim().length > authorMax.value) {
    toast(`昵称最多 ${authorMax.value} 个字`, 'err')
    return
  }
  const submittedSlug = slug.value
  sending.value = true
  try {
    const r = await postJson<{ message?: string }>(`/api/blog/posts/${encodeURIComponent(slug.value)}/comments`, {
      author: author.value.trim(),
      content,
    })
    toast(r.message || '已提交', 'ok')
    if (slug.value === submittedSlug) {
      text.value = ''
      await loadComments(true)
    }
  } catch (e) {
    toast(e instanceof Error ? e.message : '发送失败', 'err')
  } finally {
    sending.value = false
  }
}

function onScroll() {
  const doc = document.documentElement
  const total = doc.scrollHeight - doc.clientHeight
  progress.value = total > 0 ? Math.min(100, (scrollY / total) * 100) : 0
}

// 只盯 slug。目录的锚点链接会改 URL 的 hash，fullPath 跟着变，
// 拿它当「换了篇文章」的信号就会把当前文章重新加载一遍
watch(
  () => route.query.slug,
  () => {
    resetComments()
    loadPost()
  },
  { immediate: true },
)

watch(
  [() => article.value?.title, siteName],
  () => {
    if (article.value) document.title = `${article.value.title} · ${siteName.value}`
  },
  { immediate: true },
)

// 与 .side 的隐藏断点一致，小屏无需为不可见的侧栏请求统计数据。
const narrow = window.matchMedia('(max-width: 1180px)')
const showStats = ref(!narrow.matches)
function syncStats() { showStats.value = !narrow.matches }

onMounted(() => {
  addEventListener('scroll', onScroll, { passive: true })
  narrow.addEventListener?.('change', syncStats)
})
onBeforeUnmount(() => {
  narrow.removeEventListener?.('change', syncStats)
  removeEventListener('scroll', onScroll)
  postScope.abort()
  resetComments()
})
</script>

<template>
  <!-- 阅读进度 -->
  <div class="fixed inset-x-0 top-0 z-[60] h-[3px]">
    <div class="h-full bg-primary transition-[width] duration-150 ease-out" :style="{ width: progress + '%' }"></div>
  </div>

  <div v-if="loading" class="post-layout">
    <div class="skel h-[520px]"></div>
    <div></div>
  </div>

  <div v-else-if="err" class="card empty">{{ err }}</div>

  <div v-else-if="article" class="post-layout">
    <!-- 正文列：聚焦式，宽度独立限制，不让任何侧栏挤占 -->
    <div class="min-w-0">
      <article class="card article">
        <header class="a-head">
          <nav class="crumb">
            <RouterLink to="/blog/">文章</RouterLink>
            <ChevronRight class="size-3.5" />
            <RouterLink v-if="article.category" :to="{ path: '/blog/', query: { category: article.category } }">
              {{ article.category }}
            </RouterLink>
            <span v-else>未分类</span>
          </nav>

          <h1>{{ article.title }}</h1>

          <p v-if="article.excerpt" class="a-desc">{{ article.excerpt }}</p>

          <div class="a-meta">
            <span><Calendar class="size-3.5" />{{ fmtDate(article.createdAt) }}</span>
            <span><Eye class="size-3.5" />{{ article.views }} 次浏览</span>
            <a v-if="commentsEnabled" href="#post-comments" @click="loadComments()"><MessageSquare class="size-3.5" />{{ commentsLoaded ? comments.length + ' 条评论' : '评论' }}</a>
          </div>

          <img v-if="article.cover" :src="article.cover" :alt="article.title" referrerpolicy="no-referrer" class="cover" />
        </header>

        <div v-if="article.aiSummary" class="ai-sum">
          <span class="ai-ico"><Sparkles class="size-4" /></span>
          <div>
            <div class="ai-title">AI 摘要</div>
            <p>{{ article.aiSummary }}</p>
          </div>
        </div>

        <!-- 正文来自后端 Markdown，渲染前已整体转义 -->
        <div class="prose" v-html="body"></div>

        <div v-if="article.tags.length" class="a-tags">
          <RouterLink v-for="t in article.tags" :key="t" :to="{ path: '/blog/', query: { tag: t } }" class="chip">
            # {{ t }}
          </RouterLink>
        </div>
      </article>

      <!-- 评论 -->
      <section v-if="commentsEnabled" id="post-comments" ref="commentSection" class="card comments scroll-mt-20">
        <h2 class="h-sec">
          评论<span v-if="commentsLoaded" class="ml-2 text-[13px] font-semibold text-faint">{{ comments.length }} 条</span>
        </h2>

        <form class="space-y-3" @submit.prevent="submit">
          <input v-model="author" class="inp" placeholder="你的昵称（可不填）" :maxlength="authorMax" />
          <textarea
            v-model="text"
            class="inp !h-auto min-h-[96px] resize-y !rounded-[var(--radius-input)] py-3"
            placeholder="说点什么…"
            :maxlength="commentMax"
          ></textarea>
          <div class="flex items-center gap-3">
            <button class="btn" type="submit" :disabled="sending || !text.trim()">
              <Loader2 v-if="sending" class="size-4 animate-spin" />
              <Send v-else class="size-4" />
              发送
            </button>
            <span class="text-[12.5px] text-faint">含敏感词或链接过多会进入审核</span>
          </div>
        </form>

        <div class="mt-6 space-y-3">
          <div v-for="c in comments" :key="c.id" class="cmt">
            <div class="cmt-av">{{ c.author.slice(0, 1) || '访' }}</div>
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-2">
                <b class="text-[14px]">{{ c.author || '匿名' }}</b>
                <span class="text-[12px] text-faint">{{ fmtAgo(c.created_at) }}</span>
              </div>
              <p class="mt-1 whitespace-pre-wrap break-words text-[14px] leading-relaxed text-dim">{{ c.content }}</p>
            </div>
          </div>
          <div v-if="commentsLoading" class="empty !py-8" role="status">正在加载评论…</div>
          <div v-else-if="commentsError" class="empty !py-8">评论加载失败 <button class="btn btn-sm" @click="loadComments(true)">重试</button></div>
          <div v-else-if="commentsLoaded && !comments.length" class="empty !py-8">还没有评论</div>
        </div>
      </section>
    </div>

    <!-- 右栏：目录浮动栏 + 站点统计（桌面端） -->
    <aside class="side">
      <section v-if="showToc" class="card p-5 toc-card">
        <h2 class="h-sec mb-3"><List class="size-4" />目录</h2>
        <nav class="toc">
          <a
            v-for="t in outline"
            :key="t.id"
            :href="'#' + t.id"
            class="toc-item"
            :class="t.level === 3 ? 'lv3' : t.level > 3 ? 'lv4' : ''"
          >
            {{ t.text }}
          </a>
        </nav>
      </section>
      <SideStats v-if="showStats" />
    </aside>

    <!-- 移动端：目录收成浮动按钮 + 抽屉 -->
    <Teleport to="body">
      <button v-if="showToc" class="toc-fab" aria-label="打开目录" @click="tocOpen = true">
        <List class="size-5" />
      </button>
      <Transition name="ui-layer">
        <div v-if="tocOpen" class="toc-mask" @click.self="tocOpen = false">
          <div class="toc-drawer card ui-layer-panel ui-layer-panel--bottom">
            <div class="mb-2 flex items-center justify-between">
              <h2 class="h-sec"><List class="size-4" />目录</h2>
              <button class="ico" aria-label="关闭目录" @click="tocOpen = false"><X class="size-4" /></button>
            </div>
            <nav class="toc">
              <a
                v-for="t in outline"
                :key="t.id"
                :href="'#' + t.id"
                class="toc-item"
                :class="t.level === 3 ? 'lv3' : t.level > 3 ? 'lv4' : ''"
                @click="tocOpen = false"
              >
                {{ t.text }}
              </a>
            </nav>
          </div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style scoped>
/* 正文列 + 右栏浮动目录；左栏不再放个人资料 */
.post-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 280px;
  column-gap: 28px;
  align-items: start;
}
/* 右栏延伸到正文行底部，目录自身吸顶；统计卡片仍随文档滚动。 */
.side {
  display: flex;
  flex-direction: column;
  align-self: stretch;
  min-width: 0;
  gap: 20px;
}
@media (min-width: 1181px) {
  .post-layout {
    --post-toc-top: calc(var(--nav-top) + var(--nav-height) + 20px);
    --post-toc-bottom: max(20px, env(safe-area-inset-bottom, 0px));
  }
  .toc-card {
    position: sticky;
    top: var(--post-toc-top);
    z-index: 1;
    /* 热门/统计滚过时不透出文字，包含透明壁纸模式。 */
    background: var(--color-surface);
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    display: flex;
    flex: 0 0 auto;
    flex-direction: column;
    box-sizing: border-box;
    min-width: 0;
    max-height: calc(100vh - var(--post-toc-top) - var(--post-toc-bottom));
    max-height: calc(100dvh - var(--post-toc-top) - var(--post-toc-bottom));
  }
  .toc-card > h2 {
    flex-shrink: 0;
  }
  .toc-card > .toc {
    min-height: 0;
    max-height: none;
    overflow-wrap: anywhere;
  }
  .article :deep(.prose :is(h1, h2, h3, h4)) {
    scroll-margin-top: var(--post-toc-top);
  }
}
@media (max-width: 1180px) {
  .post-layout {
    grid-template-columns: minmax(0, 1fr);
  }
  .side {
    display: none;
  }
}

/* 卡片吃满正文列，左边贴内容容器、右边挨着目录栏；
   行宽限制只加在文字本身（.prose / AI 摘要 / 标签）上，不靠缩窄卡片来实现 */
.article {
  padding: 32px clamp(20px, 4vw, 44px) 36px;
}
/* 标题区、正文、AI 摘要、标签共用同一条 800px 内容列，卡片再宽它们也左边缘对齐 */
.a-head {
  max-width: 800px;
  margin-inline: auto;
}
.a-head h1 {
  margin-top: 10px;
  font-size: var(--type-large-title);
  font-weight: 700;
  line-height: 1.28;
  letter-spacing: -0.015em;
}
.crumb {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: var(--color-text-subtle);
}
.crumb a:hover {
  color: var(--color-primary);
}
.a-desc {
  max-width: 760px;
  margin-top: 12px;
  font-size: 15px;
  line-height: 1.75;
  color: var(--color-text-muted);
}
.a-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 16px;
  margin-top: 12px;
  font-size: 13px;
  color: var(--color-text-subtle);
}
.a-meta span,
.a-meta a {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.cover {
  display: block;
  width: 100%;
  max-height: 420px;
  margin-top: 20px;
  object-fit: cover;
  border-radius: var(--radius-image);
}

/* 正文宽度独立限制（设计案 7.2：760–820px） */
.article :deep(.prose) {
  max-width: 800px;
  margin-inline: auto;
}

.ai-sum {
  display: flex;
  gap: 12px;
  max-width: 800px;
  margin: 22px auto 0;
  padding: 16px 18px;
  border: 1px solid var(--primary-line);
  border-radius: var(--radius-panel);
  background: var(--color-primary-soft);
}
.ai-ico {
  display: grid;
  place-items: center;
  flex: none;
  width: 32px;
  height: 32px;
  border-radius: var(--radius-tag);
  background: var(--color-primary);
  color: var(--on-primary);
}
.ai-title {
  font-size: 12.5px;
  font-weight: 700;
  color: var(--color-primary-hover);
}
.ai-sum p {
  margin-top: 2px;
  font-size: 14px;
  line-height: 1.7;
}

.a-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  max-width: 800px;
  margin: 28px auto 0;
  padding-top: 20px;
  border-top: 1px solid var(--color-border);
}

.comments {
  margin-top: 20px;
  padding: 24px clamp(20px, 4vw, 44px);
}

.cmt {
  display: flex;
  gap: 12px;
  padding: 14px;
  border-radius: var(--radius-panel);
  background: var(--color-surface-muted);
}
.cmt-av {
  display: grid;
  place-items: center;
  flex: none;
  width: 36px;
  height: 36px;
  border-radius: var(--r-full);
  background: var(--color-primary-soft);
  color: var(--color-primary);
  font-size: 14px;
  font-weight: 700;
}

/* ---- 目录 ---- */
.toc {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 46vh;
  overflow-y: auto;
}
.toc-item {
  padding: 6px 10px;
  border-radius: var(--radius-tag);
  font-size: 13.5px;
  font-weight: 600;
  color: var(--color-text-muted);
  transition:
    background var(--dur-fast) var(--ease-out),
    color var(--dur-fast) var(--ease-out);
}
.toc-item:hover {
  background: var(--color-primary-soft);
  color: var(--color-primary);
}
.toc-item.lv3 {
  padding-left: 22px;
  font-size: 13px;
  font-weight: 500;
}
.toc-item.lv4 {
  padding-left: 34px;
  font-size: 12.5px;
  font-weight: 500;
}

.toc-fab {
  position: fixed;
  right: 16px;
  bottom: 84px;
  z-index: 40;
  display: none;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: var(--radius-control);
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  box-shadow: var(--shadow-panel-hover);
  color: var(--color-primary);
}
.toc-mask {
  position: fixed;
  inset: 0;
  z-index: 120;
  display: flex;
  align-items: flex-end;
  background: rgba(12, 14, 28, 0.4);
}
.toc-drawer {
  width: 100%;
  max-height: 70dvh;
  padding: 18px 16px 24px;
  border-radius: var(--radius-panel-lg) var(--radius-panel-lg) 0 0;
  overflow-y: auto;
}
@media (max-width: 1180px) {
  .toc-fab {
    display: grid;
  }
}
</style>
