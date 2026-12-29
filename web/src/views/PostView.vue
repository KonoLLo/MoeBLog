<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import { ArrowLeft, RefreshCw } from 'lucide-vue-next'
import PostReader, { type BlogPost } from '@/features/blog/PostReader.vue'
import { RequestScope } from '@/lib/abort'
import { api } from '@/lib/api'
import { SITE_DEFAULTS, useSiteConfig } from '@/lib/siteConfig'

const route = useRoute()
const cfg = useSiteConfig()
const slug = computed(() => String(route.query.slug || ''))
const article = shallowRef<BlogPost | null>(null)
const error = ref('')
const scope = new RequestScope()

async function loadPost() {
  const signal = scope.next()
  article.value = null
  error.value = ''
  if (!slug.value) {
    error.value = '缺少文章标识'
    return
  }
  try {
    const data = await api<{ post: BlogPost }>('/api/blog/posts/' + encodeURIComponent(slug.value), { signal })
    if (!signal.aborted) article.value = data.post
  } catch (e) {
    if (!signal.aborted) error.value = e instanceof Error ? e.message : '加载失败'
  }
}

// 同页切换文章时回到开头。目录只改变 hash，不触发请求。
watch(slug, (_, previous) => {
  if (previous !== undefined) window.scrollTo({ top: 0, behavior: 'instant' })
  void loadPost()
}, { immediate: true })

watch([article, () => cfg.value.site_name, () => route.hash], ([current, name]) => {
  if (route.name === 'post') document.title = (current?.title || '文章') + ' · ' + (name || SITE_DEFAULTS.siteName)
}, { immediate: true, flush: 'post' })

onBeforeUnmount(() => scope.abort())
</script>

<template>
  <PostReader v-if="article" :key="slug" :article="article" />
  <div v-else-if="error" class="card empty" role="alert">
    <p>{{ error }}</p>
    <div class="mt-4 flex flex-wrap justify-center gap-3">
      <RouterLink class="btn btn-soft" to="/blog/"><ArrowLeft class="size-4" />返回文章列表</RouterLink>
      <button v-if="slug" class="btn" @click="loadPost"><RefreshCw class="size-4" />重试</button>
    </div>
  </div>
  <div v-else class="card mx-auto max-w-[1200px] space-y-6 p-6 sm:p-10" role="status" aria-label="正在加载文章">
    <div class="skel h-4 w-24"></div>
    <div class="skel h-10 w-3/4"></div>
    <div class="skel h-4 w-1/2"></div>
    <div class="skel h-72"></div>
  </div>
</template>
