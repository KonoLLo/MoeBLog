<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { Loader2, Send } from 'lucide-vue-next'
import { RequestScope } from '@/lib/abort'
import { api, post } from '@/lib/api'
import { fmtAgo } from '@/lib/format'
import { SITE_DEFAULTS, siteInt, useSiteConfig } from '@/lib/siteConfig'
import { toast } from '@/lib/toast'

interface Comment {
  id: number
  author: string
  content: string
  created_at: number
}

const props = defineProps<{ slug: string }>()
const cfg = useSiteConfig()
const commentMax = computed(() => siteInt(cfg.value.comment_max_length, SITE_DEFAULTS.commentMaxLength, 1, 5000))
const authorMax = computed(() => siteInt(cfg.value.comment_author_max_length, SITE_DEFAULTS.commentAuthorMaxLength, 1, 50))
const path = '/api/blog/posts/' + encodeURIComponent(props.slug) + '/comments'
const section = ref<HTMLElement>()
const comments = ref<Comment[] | null>(null)
const count = computed(() => comments.value?.length)
const loading = ref(false)
const error = ref(false)
const author = ref('')
const text = ref('')
const sending = ref(false)
const scope = new RequestScope()
let observer: IntersectionObserver | undefined

async function load(force = false) {
  if (!section.value || (!force && (loading.value || (comments.value && !error.value)))) return
  observer?.disconnect()
  const signal = scope.next()
  loading.value = true
  error.value = false
  try {
    const data = await api<{ comments: Comment[] }>(path, { signal })
    if (!signal.aborted) comments.value = data.comments
  } catch {
    if (!signal.aborted) error.value = true
  } finally {
    if (!signal.aborted) loading.value = false
  }
}

async function submit() {
  const draft = text.value
  const content = draft.trim()
  if (!content || sending.value) return
  if (content.length > commentMax.value) return toast(`评论最多 ${commentMax.value} 个字`, 'err')
  if (author.value.trim().length > authorMax.value) return toast(`昵称最多 ${authorMax.value} 个字`, 'err')

  sending.value = true
  try {
    const result = await post<{ message?: string; pending?: boolean }>(path, { author: author.value.trim(), content })
    // 提交期间可能已经切换文章，或开始写下一条评论。
    if (!section.value) return
    toast(result.message || '已提交', 'ok')
    if (text.value === draft) text.value = ''
    if (!result.pending) await load(true)
  } catch (e) {
    if (section.value) toast(e instanceof Error ? e.message : '发送失败', 'err')
  } finally {
    sending.value = false
  }
}

onMounted(() => {
  const direct = location.hash === '#post-comments'
  if (direct) section.value?.scrollIntoView({ behavior: 'instant' })
  if (direct || typeof IntersectionObserver === 'undefined') {
    void load()
    return
  }
  observer = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) void load()
  }, { rootMargin: '400px' })
  observer.observe(section.value!)
})
onBeforeUnmount(() => {
  observer?.disconnect()
  scope.abort()
})
defineExpose({ load, count })
</script>

<template>
  <section id="post-comments" ref="section" class="card comments" aria-labelledby="comments-heading">
    <div class="mx-auto max-w-[var(--post-width)]">
      <h2 id="comments-heading" class="h-sec mb-4">
        评论<span v-if="count != null" class="text-[13px] font-semibold text-faint">{{ count }} 条</span>
      </h2>
      <form class="space-y-3" @submit.prevent="submit">
        <input v-model="author" class="inp" aria-label="昵称（选填）" placeholder="你的昵称（可不填）" :maxlength="authorMax" />
        <textarea
          v-model="text"
          class="inp !h-auto min-h-[96px] resize-y !rounded-[var(--radius-input)] py-3"
          aria-label="评论内容"
          placeholder="说点什么…"
          :maxlength="commentMax"
        ></textarea>
        <div class="flex items-center gap-3">
          <button class="btn shrink-0" type="submit" :disabled="sending || !text.trim()">
            <Loader2 v-if="sending" class="size-4 animate-spin" />
            <Send v-else class="size-4" />
            发送
          </button>
          <span class="text-[12.5px] text-faint">含敏感词或链接过多会进入审核</span>
        </div>
      </form>

      <div class="mt-6" :aria-busy="loading">
        <article v-for="c in comments" :key="c.id" class="comment">
          <span class="avatar" aria-hidden="true">{{ Array.from(c.author)[0] || '访' }}</span>
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-baseline gap-x-2">
              <b class="text-sm">{{ c.author || '匿名' }}</b>
              <span class="text-xs text-faint">{{ fmtAgo(c.created_at) }}</span>
            </div>
            <p class="mt-1 whitespace-pre-wrap text-[15px] leading-relaxed text-dim">{{ c.content }}</p>
          </div>
        </article>
        <div v-if="loading" class="empty !py-6" role="status">正在加载评论…</div>
        <div v-else-if="error" class="empty !py-6" role="alert">
          评论加载失败 <button class="btn btn-sm" @click="load(true)">重试</button>
        </div>
        <div v-else-if="count === 0" class="empty !py-6">还没有评论</div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.comments {
  margin-top: 20px;
  padding: 26px var(--post-padding);
  scroll-margin-top: var(--post-top);
}
.comment {
  display: flex;
  gap: 12px;
  padding-block: 16px;
  overflow-wrap: anywhere;
  border-top: 1px solid var(--color-border);
}
.avatar {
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
</style>
