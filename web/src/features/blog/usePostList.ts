import { computed, ref, shallowRef, watch } from 'vue'
import { api } from '@/lib/api'
import { blogPageCount } from '@/lib/pageJump'

interface Post {
  slug: string
  title: string
  excerpt: string
  category: string | null
  tags: string[]
  pinned: boolean
  views: number
  comments: number
  cover: string | null
  createdAt: number
}

interface PostList {
  posts: Post[]
  // 搜索接口只返回当前结果，不分页。
  total?: number
  size?: number
}

/** 只监听实际请求地址，锚点、无关参数和等价页码不触发重新加载。 */
export function usePostList(path: () => string) {
  const posts = shallowRef<Post[]>([])
  const total = ref(0)
  const size = ref(10)
  const pages = computed(() => blogPageCount(total.value, size.value))
  const loading = ref(true)
  const err = ref('')

  watch(path, async (url, _, onCleanup) => {
    if (!url) return
    const request = new AbortController()
    const { signal } = request
    onCleanup(() => request.abort())
    loading.value = true
    err.value = ''
    try {
      const data = await api<PostList>(url, { signal })
      if (signal.aborted) return
      posts.value = data.posts
      total.value = data.total ?? data.posts.length
      size.value = data.size ?? Math.max(1, data.posts.length)
    } catch (e) {
      if (signal.aborted) return
      err.value = e instanceof Error ? e.message : '加载失败'
      posts.value = []
      total.value = 0
    } finally {
      if (!signal.aborted) loading.value = false
    }
  }, { immediate: true })

  return { posts, total, pages, loading, err }
}
