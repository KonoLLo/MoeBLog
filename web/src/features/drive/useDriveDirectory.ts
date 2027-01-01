import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { RequestScope } from '@/lib/abort'
import { api } from '@/lib/api'

export interface DriveFile {
  name: string
  isDir: boolean
  size: number
  modified: string | null
}
interface ListResult {
  total: number
  files: DriveFile[]
  provider?: string
}

export function useDriveDirectory() {
  const route = useRoute()
  const router = useRouter()

  const path = ref('/')
  const files = ref<DriveFile[]>([])
  const provider = ref('')
  const loading = ref(true)
  const err = ref('')

  const crumbs = computed(() => {
    const segs = path.value.split('/').filter(Boolean)
    const out = [{ name: '根目录', path: '/' }]
    let acc = ''
    for (const s of segs) {
      acc += '/' + s
      out.push({ name: s, path: acc })
    }
    return out
  })

  const parent = computed(() => {
    const segs = path.value.split('/').filter(Boolean)
    segs.pop()
    return '/' + segs.join('/')
  })

  /** 目录排前面，其余按名称自然排序（数字段按数值比，2 排在 10 前面） */
  const byName = new Intl.Collator('zh-CN', { numeric: true })
  const sorted = computed(() =>
    [...files.value].sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1
      return byName.compare(a.name, b.name)
    }),
  )

  const loadScope = new RequestScope()

  // 只在当前网盘路由实例的内存中短暂复用公开目录元数据，不保存令牌或下载直链。
  const directoryCache = new Map<string, { until: number; value: ListResult }>()
  const dirPage = ref(1), total = ref(0)
  async function load(p: string, page = 1, fresh = false) {
    const signal = loadScope.next()
    path.value = p || '/'
    dirPage.value = page
    loading.value = true
    err.value = ''
    try {
      const key = JSON.stringify([path.value, page])
      if (fresh) directoryCache.clear()
      const hit = directoryCache.get(key)
      const valid = hit && hit.until > Date.now()
      const d = valid ? hit.value : await api<ListResult>(
        '/api/drive/list?path=' + encodeURIComponent(path.value) + '&page=' + page,
        { signal, cache: 'no-store' },
      )
      if (signal.aborted) return
      if (!valid) {
        directoryCache.delete(key)
        directoryCache.set(key, { until: Date.now() + 30_000, value: d })
        while (directoryCache.size > 12) directoryCache.delete(directoryCache.keys().next().value!)
      }
      total.value = d.total
      files.value = d.files || []
      provider.value = d.provider || ''
    } catch (e) {
      if (signal.aborted) return
      err.value = e instanceof Error ? e.message : '读取失败'
      files.value = []
      total.value = 0
      provider.value = ''
    } finally {
      if (!signal.aborted) loading.value = false
    }
  }

  function go(p: string) {
    router.push({ path: '/drive/', query: p === '/' ? {} : { path: p } })
  }

  function entryPath(f: DriveFile) {
    return (path.value === '/' ? '' : path.value) + '/' + f.name
  }

  // 只生成站内地址，点击时再向网盘换取有效直链。
  function fileLink(f: DriveFile) {
    return '/api/drive/link?path=' + encodeURIComponent(entryPath(f))
  }

  watch(
    () => route.query.path,
    (v) => load(String(v || '/')),
    { immediate: true },
  )
  onBeforeUnmount(() => { loadScope.abort(); directoryCache.clear() })

  return { path, files, provider, loading, err, crumbs, parent, sorted, dirPage, total, load, go, entryPath, fileLink }
}
