<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { CalendarDays, ChevronDown, ChevronRight, Clock3, Eye, MessageSquare, Minus, Plus, Sparkles } from 'lucide-vue-next'
import { fmtDate } from '@/lib/format'
import { loadSiteConfig, SITE_DEFAULTS, siteFlag, useSiteConfig } from '@/lib/siteConfig'
import { toast } from '@/lib/toast'
import { renderPost } from './markdown'
import { usePostReading } from './usePostReading'
import PostOutline from './PostOutline.vue'
import PostComments from './PostComments.vue'

export interface BlogPost {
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

// PostView 按 slug 重建阅读页，文章内容在这个组件的生命周期内保持不变。
const { article } = defineProps<{ article: BlogPost }>()
const reading = renderPost(article.content)
const hasOutline = reading.outline.length > 1
const titleParts = article.title.split(/(?<=[，。！？：；])/u)
const { prose, activeId, progress, desktop } = usePostReading()
const cfg = useSiteConfig()
const configReady = ref(false)
void loadSiteConfig().then(() => { configReady.value = true })
const commentsEnabled = computed(() => configReady.value && siteFlag(cfg.value.comments_enabled, SITE_DEFAULTS.commentsEnabled))
const comments = ref<InstanceType<typeof PostComments>>()

const fontKey = 'moe.blog.fontSize'
const fontSize = ref(17)
try {
  const saved = Number(localStorage.getItem(fontKey))
  if (Number.isInteger(saved) && saved >= 15 && saved <= 22) fontSize.value = saved
} catch { /* 禁用本地存储时仍可调整当前页面 */ }
function setSize(size: number) {
  fontSize.value = size
  try { localStorage.setItem(fontKey, String(size)) } catch { /* 仅在当前页面生效 */ }
}

const timers = new Map<HTMLButtonElement, number>()
async function copyCode(event: MouseEvent) {
  if (!(event.target instanceof Element)) return
  const button = event.target.closest<HTMLButtonElement>('.cb-copy')
  const code = button?.closest('.codeblock')?.querySelector('code')
  if (!button || !code) return
  try {
    await navigator.clipboard.writeText(code.textContent ?? '')
    if (!button.isConnected) return
    toast('代码已复制', 'ok')
    button.textContent = '已复制'
    clearTimeout(timers.get(button))
    timers.set(button, window.setTimeout(() => {
      button.textContent = '复制'
      timers.delete(button)
    }, 1500))
  } catch {
    if (button.isConnected) toast('复制失败，请手动选择代码', 'err')
  }
}
onBeforeUnmount(() => timers.forEach(timer => clearTimeout(timer)))
</script>

<template>
  <div class="post-layout" :class="{ 'has-outline': hasOutline }">
    <div class="fixed inset-x-0 top-0 z-[60] h-[3px]" role="progressbar" aria-label="阅读进度" :aria-valuenow="progress">
      <div class="h-full origin-left bg-primary" :style="{ transform: 'scaleX(' + progress / 100 + ')' }"></div>
    </div>

    <div class="min-w-0">
      <article class="card post" aria-labelledby="post-title">
        <div class="reading-column">
          <header>
            <div class="flex items-center justify-between gap-3">
              <nav class="crumb" aria-label="文章分类">
                <RouterLink to="/blog/">文章</RouterLink>
                <ChevronRight class="size-3.5 shrink-0" />
                <RouterLink v-if="article.category" class="truncate" :to="{ path: '/blog/', query: { category: article.category } }">
                  {{ article.category }}
                </RouterLink>
                <span v-else>未分类</span>
              </nav>
              <div class="font-controls" role="group" aria-label="正文字号">
                <button type="button" aria-label="缩小正文字号" :disabled="fontSize <= 15" @click="setSize(fontSize - 1)">
                  <Minus class="size-4" />
                </button>
                <button type="button" aria-label="重置正文字号" title="恢复默认字号" @click="setSize(17)">
                  字号 {{ fontSize }}
                </button>
                <button type="button" aria-label="放大正文字号" :disabled="fontSize >= 22" @click="setSize(fontSize + 1)">
                  <Plus class="size-4" />
                </button>
              </div>
            </div>
            <h1 id="post-title"><span v-for="(part, i) in titleParts" :key="i">{{ part }}</span></h1>
            <p v-if="article.excerpt" class="excerpt">{{ article.excerpt }}</p>
            <div class="meta">
              <span><CalendarDays />{{ fmtDate(article.createdAt) }}</span>
              <span><Clock3 />约 {{ reading.minutes }} 分钟</span>
              <span><Eye />{{ article.views }}<span class="views-label">次浏览</span></span>
              <a v-if="commentsEnabled" href="#post-comments" @click="comments?.load()">
                <MessageSquare />{{ comments?.count == null ? '评论' : comments.count + ' 条评论' }}
              </a>
            </div>
            <img v-if="article.cover" :src="article.cover" :alt="article.title" referrerpolicy="no-referrer" class="cover" />
          </header>

          <details v-if="article.aiSummary" class="summary" :open="desktop">
            <summary><Sparkles class="size-4" />AI 摘要<ChevronDown class="ml-auto size-4" /></summary>
            <p>{{ article.aiSummary }}</p>
          </details>
          <PostOutline
            v-if="hasOutline && !desktop" compact
            :items="reading.outline" :active-id="activeId" :progress="progress"
          />
          <div ref="prose" class="prose" :style="{ fontSize: fontSize / 16 + 'rem' }" @click="copyCode" v-html="reading.html"></div>
          <nav v-if="article.tags.length" class="tags" aria-label="文章标签">
            <RouterLink v-for="tag in article.tags" :key="tag" :to="{ path: '/blog/', query: { tag } }" class="chip">
              # {{ tag }}
            </RouterLink>
          </nav>
        </div>
      </article>
      <PostComments v-if="commentsEnabled" ref="comments" :slug="article.slug" />
    </div>

    <aside v-if="desktop && hasOutline" class="post-side" aria-label="文章侧栏">
      <PostOutline :items="reading.outline" :active-id="activeId" :progress="progress" />
    </aside>
  </div>
</template>

<style scoped>
.post-layout {
  --post-top: calc(var(--nav-top) + var(--nav-height) + 12px);
  --post-anchor: calc(var(--post-top) + 8px);
  --post-width: 760px;
  --post-padding: clamp(18px, 4vw, 48px);
  max-width: 880px;
  margin-inline: auto;
}
@media (min-width: 1181px) {
  .has-outline {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 284px;
    gap: 24px;
    max-width: 1216px;
  }
}
.post-side {
  position: sticky;
  top: var(--post-top);
  align-self: start;
  min-width: 0;
}
.post { padding: 28px var(--post-padding) 36px; }
.reading-column {
  max-width: var(--post-width);
  margin-inline: auto;
  overflow-wrap: anywhere;
}
.crumb, .font-controls, .meta, .meta > * {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: var(--color-text-subtle);
}
.crumb { min-width: 0; white-space: nowrap; }
.crumb a:hover, .meta a:hover, .tags a:hover { color: var(--color-primary); }
.font-controls {
  flex: none;
  gap: 0;
  color: var(--color-text-muted);
  background: var(--color-surface-muted);
  border-radius: var(--radius-control);
  font-variant-numeric: tabular-nums;
}
.font-controls button {
  display: grid;
  place-items: center;
  min-width: 34px;
  height: 32px;
  border-radius: inherit;
  font-size: 12px;
  font-weight: 600;
}
.font-controls button:hover:enabled {
  background: var(--color-primary-soft);
  color: var(--color-primary);
}
.font-controls button:disabled { opacity: 0.4; }
h1 {
  margin-top: 14px;
  font-size: var(--type-large-title);
  font-weight: 700;
  line-height: 1.32;
  letter-spacing: -0.015em;
  text-wrap: balance;
}
.excerpt {
  margin-top: 12px;
  font-size: 15px;
  line-height: 1.75;
  color: var(--color-text-muted);
}
.meta { flex-wrap: wrap; gap: 8px 18px; margin-top: 14px; }
.meta > * { white-space: nowrap; gap: 5px; }
.meta svg { width: 14px; height: 14px; }
.cover {
  width: 100%;
  aspect-ratio: 2 / 1;
  max-height: 420px;
  margin-top: 22px;
  object-fit: cover;
  border-radius: var(--radius-image);
}
.summary {
  margin-top: 22px;
  padding: 0 16px;
  border: 1px solid var(--primary-line);
  border-radius: var(--radius-input);
  background: var(--color-primary-soft);
}
.summary summary {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  color: var(--color-primary-hover);
  font-size: 14px;
  font-weight: 650;
  list-style: none;
  cursor: pointer;
}
.summary summary::-webkit-details-marker { display: none; }
.summary[open] summary svg:last-child { transform: rotate(180deg); }
.summary p { padding-bottom: 14px; font-size: 14px; line-height: 1.75; }
.prose { margin-top: 32px; line-height: 1.85; }
.prose, .prose :deep(:is(h1, h2, h3, h4, h5, h6)) { scroll-margin-top: var(--post-anchor); }
.prose :deep(> :first-child) { margin-top: 0; }
.prose :deep(ol) { padding-inline-start: 1.6em; list-style: decimal; }
.prose :deep(li::marker) { font-weight: 600; color: var(--color-primary); }
.prose :deep(:is(th, td)) { min-width: 4em; }
.prose :deep(th) { background: var(--color-surface-muted); }
.prose :deep(.cb-copy) { flex-shrink: 0; height: 30px; }
.prose :deep(.codeblock pre code) { font-size: 0.82em; }
.tags {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 32px;
  padding-top: 20px;
  border-top: 1px solid var(--color-border);
}
.tags .chip { max-width: 100%; height: auto; min-height: 30px; white-space: normal; }
@media (max-width: 1180px) {
  .has-outline { --post-anchor: calc(var(--post-top) + 58px); }
  .has-outline .prose { margin-top: 24px; }
}
@media (max-width: 960px) {
  /* 小屏只在文章页把全站回顶按钮贴到留白处，避免压住行尾。 */
  :global(body:has(.post-layout) .back-top) {
    right: env(safe-area-inset-right, 0px);
    width: 32px;
    border-radius: var(--r-s) 0 0 var(--r-s);
  }
}
@media (max-width: 640px) {
  h1 span { display: inline-block; max-width: 100%; }
  .post { padding-block: 16px 26px; }
  .font-controls button { min-width: 38px; height: 38px; }
  .meta { gap: 8px 12px; }
  .meta > * { font-size: 12px; gap: 4px; }
  .views-label { position: absolute; width: 1px; overflow: hidden; clip-path: inset(50%); }
  .summary { padding-inline: 12px; margin-top: 18px; }
  .prose :deep(.codeblock pre) { padding: 14px; }
}
</style>
