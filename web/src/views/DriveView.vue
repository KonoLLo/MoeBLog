<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  ArrowUp,
  ChevronRight,
  Download,
  FileText,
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
}
interface ListResult {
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

async function load(p: string) {
  path.value = p || '/'
  loading.value = true
  err.value = ''
  try {
    const d = await api<ListResult>('/api/drive/list?path=' + encodeURIComponent(path.value))
    files.value = d.files || []
    provider.value = d.provider || ''
  } catch (e) {
    err.value = e instanceof Error ? e.message : '读取失败'
    files.value = []
  } finally {
    loading.value = false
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

onMounted(() => {
  /* 首次加载由 watch immediate 触发 */
})
</script>

<template>
  <section class="card overflow-hidden">
    <div class="flex flex-wrap items-center gap-3 border-b border-line px-6 py-5">
      <div class="min-w-0 flex-1">
        <h1 class="text-[21px] font-extrabold">网盘</h1>
        <p class="mt-1 text-[13.5px] text-dim">
          目录结构由 OpenList 提供。点文件会跳到直链，文件内容不经过本站服务器。
        </p>
      </div>
      <button class="btn btn-ghost btn-sm" :disabled="loading" @click="load(path)">
        <RefreshCw class="size-4" :class="{ 'animate-spin': loading }" />刷新
      </button>
    </div>

    <!-- 面包屑 -->
    <div class="flex flex-wrap items-center gap-1 border-b border-line bg-surface-2/60 px-6 py-3 text-[13.5px]">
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
      <span class="ml-auto flex items-center gap-2 text-[12.5px] text-faint">
        <span>{{ files.length }} 项</span>
        <span v-if="provider">· {{ provider }}</span>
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

      <button v-for="f in files" :key="f.name" class="row group" @click="open(f)">
        <span class="ic" :class="f.isDir ? 'dir' : ''">
          <Folder v-if="f.isDir" class="size-4" />
          <FileText v-else class="size-4" />
        </span>
        <span class="nm">{{ f.name }}</span>
        <span class="w-20 shrink-0 text-right text-[12.5px] text-faint">
          {{ f.isDir ? '目录' : fmtSize(f.size) }}
        </span>
        <span v-if="!f.isDir" class="chip shrink-0 opacity-0 transition-opacity group-hover:opacity-100">
          <Download class="size-3" />直链
        </span>
        <span v-else class="w-[62px] shrink-0"></span>
      </button>
    </div>
  </section>
</template>

<style scoped>
.row {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 12px;
  padding: 11px 24px;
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
