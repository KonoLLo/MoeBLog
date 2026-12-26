<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch, type Component } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { RequestScope } from '@/lib/abort'
import {
  ArrowUp,
  ChevronRight,
  Download,
  File,
  FileArchive,
  FileAudio,
  FileCode,
  FileImage,
  FileText,
  FileVideo,
  Folder,
  Loader2,
  RefreshCw,
} from 'lucide-vue-next'
import { api } from '@/lib/api'
import { fmtSize } from '@/lib/format'

interface DriveFile {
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
const sorted = computed(() =>
  [...files.value].sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1
    return a.name.localeCompare(b.name, 'zh-CN', { numeric: true })
  }),
)

const KINDS: Record<string, string[]> = {
  img: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'svg', 'bmp', 'ico', 'heic'],
  vid: ['mp4', 'mkv', 'webm', 'avi', 'mov', 'flv', 'm4v', 'ts', 'rmvb', 'wmv'],
  aud: ['mp3', 'flac', 'wav', 'm4a', 'ogg', 'aac', 'wma', 'opus'],
  arc: ['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'iso'],
  doc: ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'md', 'epub', 'mobi', 'azw3', 'csv'],
  code: ['js', 'ts', 'json', 'html', 'css', 'vue', 'py', 'go', 'java', 'sh', 'yml', 'yaml', 'toml', 'xml', 'sql'],
}

function kindOf(f: DriveFile): string {
  if (f.isDir) return 'dir'
  const ext = f.name.includes('.') ? f.name.split('.').pop()!.toLowerCase() : ''
  for (const k in KINDS) if (KINDS[k].includes(ext)) return k
  return 'file'
}

const ICONS: Record<string, Component> = {
  img: FileImage,
  vid: FileVideo,
  aud: FileAudio,
  arc: FileArchive,
  doc: FileText,
  code: FileCode,
  file: File,
}

function fmtTime(s: string | null): string {
  if (!s) return ''
  const d = new Date(s)
  if (Number.isNaN(d.getTime())) return ''
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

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

function open(f: DriveFile) {
  const full = (path.value === '/' ? '' : path.value) + '/' + f.name
  if (f.isDir) go(full)
  // 302 跳到直链，文件字节由网盘直接发给浏览器，不经过本站
  else location.href = '/api/drive/link?path=' + encodeURIComponent(full)
}

watch(
  () => route.query.path,
  (v) => load(String(v || '/')),
  { immediate: true },
)
onBeforeUnmount(() => { loadScope.abort(); directoryCache.clear() })
</script>

<template>
  <section class="card overflow-hidden">
    <div class="tool-heading flex flex-wrap items-center gap-3 border-b border-line px-4 py-5 sm:px-6">
      <div class="min-w-0 flex-1">
        <h1 class="text-[length:var(--type-large-title)] font-bold leading-tight tracking-tight">网盘</h1>
        <p class="mt-1 text-[13.5px] text-dim">
          目录结构由 OpenList 提供。点文件会跳到直链，文件内容不经过本站服务器。
        </p>
      </div>
      <button class="btn btn-ghost btn-sm" :disabled="loading" @click="load(path, dirPage, true)">
        <RefreshCw class="size-4" :class="{ 'animate-spin': loading }" />刷新
      </button>
    </div>

    <!-- 面包屑 -->
    <div class="flex flex-wrap items-center gap-1 border-b border-line bg-surface-2/60 px-4 py-3 text-[13.5px] sm:px-6">
      <template v-for="(c, i) in crumbs" :key="c.path">
        <ChevronRight v-if="i" class="size-3.5 shrink-0 text-faint" />
        <button
          class="rounded-[var(--r-s)] px-2 py-1 font-semibold transition-colors hover:bg-primary-soft hover:text-primary-deep"
          :class="i === crumbs.length - 1 ? 'text-text' : 'text-dim'"
          @click="go(c.path)"
        >
          {{ c.name }}
        </button>
      </template>
      <span v-if="!loading && !err" class="ml-auto flex items-center gap-2 text-[12.5px] text-faint">
        <span>{{ total }} 项</span>
        <span v-if="provider && provider !== 'unknown'">· {{ provider }}</span>
      </span>
    </div>

    <div v-if="loading" class="flex items-center justify-center gap-2 py-16 text-faint">
      <Loader2 class="size-5 animate-spin" />读取目录…
    </div>
    <div v-else-if="err" class="empty">{{ err }}</div>
    <div v-else-if="!files.length" class="empty">这个目录是空的</div>

    <div v-else class="divide-y divide-line">
      <button v-if="path !== '/'" class="row text-dim" @click="go(parent)">
        <span class="ic"><ArrowUp class="size-4" /></span>
        <span class="nm font-semibold">返回上级</span>
      </button>

      <button v-for="f in sorted" :key="f.name" class="row group" @click="open(f)">
        <span class="ic" :class="kindOf(f)">
          <Folder v-if="f.isDir" class="size-4" />
          <component :is="ICONS[kindOf(f)]" v-else class="size-4" />
        </span>
        <span class="nm">{{ f.name }}</span>
        <span class="hidden w-36 shrink-0 text-right text-[12.5px] text-faint sm:block">
          {{ fmtTime(f.modified) }}
        </span>
        <span class="w-20 shrink-0 text-right text-[12.5px] text-faint">
          {{ f.isDir ? '目录' : fmtSize(f.size) }}
        </span>
        <span v-if="!f.isDir" class="chip hidden shrink-0 opacity-0 transition-opacity group-hover:opacity-100 sm:inline-flex">
          <Download class="size-3" />直链
        </span>
        <span v-else class="hidden w-[62px] shrink-0 sm:block"></span>
      </button>
    </div>
    <div v-if="total > 200 && !loading" class="flex justify-center items-center gap-3 my-4">
      <button class="btn btn-soft" :disabled="dirPage===1" @click="load(path,dirPage-1)">上一页</button>
      {{ dirPage }} / {{ Math.ceil(total/200) }}
      <button class="btn btn-soft" :disabled="dirPage*200>=total" @click="load(path,dirPage+1)">下一页</button>
    </div>
  </section>
</template>

<style scoped>
.row {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 12px;
  padding: 11px clamp(14px, 3vw, 24px);
  text-align: left;
  transition: background 0.18s ease;
}
.row:hover {
  background: color-mix(in oklch, var(--primary-soft) 60%, transparent);
}

.ic {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  flex: none;
  border-radius: var(--r-xs);
  background: var(--surface-3);
  color: var(--dim);
  transition: transform 0.24s var(--ease), background 0.2s ease, color 0.2s ease;
}
.ic.dir {
  background: var(--primary-soft);
  color: var(--primary-deep);
}
/* 文件类型只换图标色，底色统一：类型靠色相区分，但不能抢目录的风头 */
.ic.img {
  color: oklch(56% 0.09 150);
}
.ic.vid {
  color: oklch(56% 0.09 260);
}
.ic.aud {
  color: oklch(58% 0.1 320);
}
.ic.arc {
  color: oklch(60% 0.09 70);
}
.ic.doc {
  color: oklch(56% 0.08 230);
}
.ic.code {
  color: oklch(56% 0.08 290);
}
.row:hover .ic {
  transform: scale(1.08);
}

.nm {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14.5px;
  font-weight: 500;
}
.row:hover .nm {
  color: var(--primary-deep);
}
</style>
