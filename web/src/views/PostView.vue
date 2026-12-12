<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { Calendar, ChevronRight, Eye, List, Loader2, MessageSquare, Send, Sparkles } from 'lucide-vue-next'
import { api, post as postJson } from '@/lib/api'
import { render, toc } from '@/lib/markdown'
import { fmtDate, fmtAgo } from '@/lib/format'
import { toast } from '@/lib/toast'
import SideProfile from '@/components/SideProfile.vue'
import SideStats from '@/components/SideStats.vue'
import { highlight } from '@/lib/prism'

interface Post {
  slug: string
  title: string
  content: string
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

const article = ref<Post | null>(null)
const comments = ref<Comment[]>([])
const loading = ref(true)
const err = ref('')

const author = ref('')
const text = ref('')
const sending = ref(false)

const progress = ref(0)

const slug = computed(() => String(route.query.slug || ''))
const body = computed(() => render(article.value?.content))
const outline = computed(() => toc(article.value?.content))

async function loadPost() {
  if (!slug.value) {
    err.value = '缺少文章标识'
    loading.value = false
    return
  }
  loading.value = true
  err.value = ''
  try {
    const r = await api<{ post: Post }>('/api/blog/posts/' + encodeURIComponent(slug.value))
    article.value = r.post
    document.title = r.post.title + ' · MoeBLog'
  } catch (e) {
    err.value = e instanceof Error ? e.message : '加载失败'
    article.value = null
  } finally {
    loading.value = false
  }

  // 必须等骨架屏撤掉、正文渲染出来之后才能注入
  await nextTick()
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

async function loadComments() {
  if (!slug.value) return
  try {
    const r = await api<{ comments: Comment[] }>(`/api/blog/posts/${encodeURIComponent(slug.value)}/comments`)
    comments.value = r.comments
  } catch {
    comments.value = []
  }
}

async function submit() {
  const content = text.value.trim()
  if (!content || sending.value) return
  sending.value = true
  try {
    const r = await postJson<{ message?: string }>(
      `/api/blog/posts/${encodeURIComponent(slug.value)}/comments`,
      { author: author.value.trim(), content },
    )
    toast(r.message || '已提交', 'ok')
    text.value = ''
    await loadComments()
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
    loadPost()
    loadComments()
  },
  { immediate: true },
)

onMounted(() => addEventListener('scroll', onScroll, { passive: true }))
onBeforeUnmount(() => removeEventListener('scroll', onScroll))
</script>

<template>
  <!-- 阅读进度 -->
  <div class="fixed inset-x-0 top-0 z-[60] h-[3px]">
    <div
      class="h-full bg-gradient-to-r from-primary to-accent transition-[width] duration-150 ease-out"
      :style="{ width: progress + '%' }"
    ></div>
  </div>

  <div v-if="loading" class="post-grid">
    <div></div>
    <div class="skel h-[520px]"></div>
    <div></div>
  </div>

  <div v-else-if="err" class="card empty">{{ err }}</div>

  <div v-else-if="article" class="post-grid">
    <!-- 左栏：个人卡 + 一言 + 音乐 -->
    <aside class="side">
      <SideProfile />
    </aside>

    <div class="min-w-0 space-y-5">
      <article class="card px-6 py-8 sm:px-10 sm:py-10">
        <nav class="mb-4 flex items-center gap-1.5 text-[13px] text-faint">
          <RouterLink to="/blog/" class="transition-colors hover:text-primary">文章</RouterLink>
          <ChevronRight class="size-3.5" />
          <span>{{ article.category || '未分类' }}</span>
        </nav>

        <h1 class="text-[clamp(26px,3.6vw,40px)] font-black leading-[1.22] tracking-[-.02em]">
          {{ article.title }}
        </h1>

        <div class="mt-4 flex flex-wrap items-center gap-4 text-[13px] text-faint">
          <span class="inline-flex items-center gap-1.5"><Calendar class="size-3.5" />{{ fmtDate(article.createdAt) }}</span>
          <span class="inline-flex items-center gap-1.5"><Eye class="size-3.5" />{{ article.views }} 次浏览</span>
          <span class="inline-flex items-center gap-1.5">
            <MessageSquare class="size-3.5" />{{ comments.length }} 条评论
          </span>
        </div>

        <img
          v-if="article.cover"
          :src="article.cover"
          :alt="article.title"
          referrerpolicy="no-referrer"
          class="cover"
        />

        <div v-if="article.aiSummary" class="ai-sum">
          <span class="grid size-8 shrink-0 place-items-center rounded-[10px] bg-gradient-to-br from-primary to-accent text-on-primary">
            <Sparkles class="size-4" />
          </span>
          <div>
            <div class="text-[12.5px] font-bold text-primary-deep">AI 摘要</div>
            <p class="mt-0.5 text-[14px] leading-relaxed">{{ article.aiSummary }}</p>
          </div>
        </div>

        <!-- 正文来自后端 Markdown，渲染前已整体转义 -->
        <div class="prose" v-html="body"></div>

        <div v-if="article.tags.length" class="mt-8 flex flex-wrap gap-2 border-t border-line pt-6">
          <RouterLink
            v-for="t in article.tags"
            :key="t"
            :to="{ path: '/blog/', query: { tag: t } }"
            class="chip"
          >
            # {{ t }}
          </RouterLink>
        </div>
      </article>

      <!-- 评论 -->
      <section class="card p-6 sm:p-8">
        <h2 class="h-sec mb-5">评论<span class="ml-2 text-[13px] font-semibold text-faint">{{ comments.length }} 条</span></h2>

        <form class="space-y-3" @submit.prevent="submit">
          <input v-model="author" class="inp" placeholder="你的昵称（可不填）" maxlength="24" />
          <textarea
            v-model="text"
            class="inp !h-auto min-h-[96px] resize-y !rounded-lg py-3"
            placeholder="说点什么…"
            maxlength="600"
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
          <div v-for="c in comments" :key="c.id" class="flex gap-3 rounded-md bg-surface-2 p-4">
            <div
              class="grid size-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-primary to-accent text-[14px] font-bold text-on-primary"
            >
              {{ c.author.slice(0, 1) || '访' }}
            </div>
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-2">
                <b class="text-[14px]">{{ c.author || '匿名' }}</b>
                <span class="text-[12px] text-faint">{{ fmtAgo(c.created_at) }}</span>
              </div>
              <p class="mt-1 whitespace-pre-wrap break-words text-[14px] leading-relaxed text-dim">{{ c.content }}</p>
            </div>
          </div>
          <div v-if="!comments.length" class="empty !py-8">还没有评论</div>
        </div>
      </section>
    </div>

    <!-- 右栏：目录（条目太少就不显示）+ 热门文章 + 站点统计 -->
    <aside class="side">
      <section v-if="outline.length > 1" class="card p-5">
        <h2 class="h-sec mb-3"><List class="size-4" />目录</h2>
        <nav class="space-y-0.5">
          <a
            v-for="t in outline"
            :key="t.id"
            :href="'#' + t.id"
            class="block rounded-[var(--r-s)] px-2.5 py-1.5 text-[13.5px] text-dim transition-colors hover:bg-primary-soft hover:text-primary-deep"
            :class="t.level === 3 ? 'pl-6 text-[13px]' : t.level > 3 ? 'pl-9 text-[12.5px]' : 'font-semibold'"
          >
            {{ t.text }}
          </a>
        </nav>
      </section>
      <SideStats />
    </aside>
  </div>
</template>

<style scoped>
/* 和首页同一套三栏：左栏小组件、中栏正文、右栏小组件 */
.post-grid {
  display: grid;
  grid-template-columns: 280px minmax(0, 1fr) 280px;
  column-gap: 24px;
  align-items: start;
}
.side {
  position: sticky;
  top: 84px;
  display: flex;
  flex-direction: column;
  gap: 20px;
}
@media (max-width: 1180px) {
  .post-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .side {
    display: none;
  }
}

.cover {
  display: block;
  width: 100%;
  max-height: 440px;
  margin-top: 22px;
  object-fit: cover;
  border-radius: var(--r-l);
  box-shadow: var(--sh-1);
}

.ai-sum {
  display: flex;
  gap: 12px;
  margin-top: 22px;
  padding: 16px 18px;
  border-radius: var(--r);
  border: 1px solid var(--primary-line);
  background: linear-gradient(
    120deg,
    color-mix(in oklch, var(--primary-soft) 70%, transparent),
    color-mix(in oklch, var(--accent-soft) 55%, transparent)
  );
}

</style>
