<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { Copy, Loader2, RefreshCw, Trash2, Upload } from 'lucide-vue-next'
import { api, del, post } from '@/lib/api'
import { toast } from '@/lib/toast'

interface ImgConfig {
  configured: boolean
  backend: string
  available: string[]
}
interface ImgRow {
  id: number
  name: string
  url: string
}

const emit = defineEmits<{ unauthorized: [] }>()

const cfg = ref<ImgConfig | null>(null)
const images = ref<ImgRow[]>([])
const loading = ref(true)
const err = ref('')
const uploading = ref(false)
const upMsg = ref('')
const coverUrl = ref('')
const syncing = ref(false)

async function load() {
  loading.value = true
  err.value = ''
  try {
    const [c, l] = await Promise.all([
      api<ImgConfig>('/api/img/config'),
      api<{ images: ImgRow[] }>('/api/img/list'),
    ])
    cfg.value = c
    images.value = l.images
  } catch (e: any) {
    if (e?.status === 401) return emit('unauthorized')
    err.value = e instanceof Error ? e.message : '加载失败'
  } finally {
    loading.value = false
  }
}

async function upload(file: File | undefined) {
  if (!file) return
  uploading.value = true
  upMsg.value = '上传中…'
  try {
    const fd = new FormData()
    fd.append('file', file)
    const r = await fetch('/api/img/upload', { method: 'POST', body: fd })
    const d = await r.json()
    if (!r.ok) throw new Error(d.error || '上传失败')
    upMsg.value = ''
    toast('上传成功', 'ok')
    await load()
  } catch (e) {
    upMsg.value = e instanceof Error ? e.message : '上传失败'
  } finally {
    uploading.value = false
  }
}

function onDrop(e: DragEvent) {
  e.preventDefault()
  upload(e.dataTransfer?.files?.[0])
}

async function syncCover() {
  const url = coverUrl.value.trim()
  if (!url) return toast('先填清单地址', 'err')
  syncing.value = true
  try {
    const r = await post<{ count: number }>('/api/img/cover-sync', { url })
    toast(`已同步 ${r.count} 个图片地址`, 'ok')
  } catch (e) {
    toast(e instanceof Error ? e.message : '同步失败', 'err')
  } finally {
    syncing.value = false
  }
}

async function remove(id: number) {
  if (!confirm('确定删除这张图片？')) return
  try {
    await del('/api/img/' + id)
    toast('已删除', 'ok')
    await load()
  } catch (e) {
    toast(e instanceof Error ? e.message : '删除失败', 'err')
  }
}

function copy(url: string) {
  navigator.clipboard?.writeText(url)
  toast('外链已复制', 'ok')
}

onMounted(load)
</script>

<template>
  <div>
    <div class="adm-head">
      <div>
        <h2>图床</h2>
        <p>文件存在外部后端，这里只管元数据</p>
      </div>
      <div class="adm-tools">
        <span v-if="cfg" class="chip" :class="cfg.configured ? 'text-ok' : 'text-warn'">
          {{ cfg.configured ? '后端：' + cfg.backend : '未配置后端' }}
        </span>
      </div>
    </div>

    <div v-if="loading" class="card flex items-center justify-center gap-2 py-16 text-faint">
      <Loader2 class="size-5 animate-spin" />加载中…
    </div>
    <div v-else-if="err" class="card empty">{{ err }}</div>

    <template v-else-if="cfg">
      <div class="mb-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
        <section class="card p-5">
          <h3 class="h-sec mb-4">上传</h3>
          <label
            class="drop"
            @dragover.prevent
            @drop="onDrop"
          >
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              class="hidden"
              @change="(e) => upload((e.target as HTMLInputElement).files?.[0])"
            />
            <Upload class="mb-2 size-6 text-primary" />
            <div class="text-[14.5px] font-semibold">点击选择图片，或拖到这里</div>
            <div class="mt-1 text-[12px] text-faint">JPG / PNG / WebP / GIF，单张不超过 10 MB</div>
          </label>
          <p v-if="upMsg || uploading" class="mt-3 text-[12.5px] text-faint">{{ upMsg }}</p>
        </section>

        <section class="card p-5">
          <h3 class="h-sec mb-4">随机图清单</h3>
          <div class="field">
            <label>清单地址（GitHub 仓库里的 JSON）</label>
            <input v-model="coverUrl" class="inp" placeholder="https://raw.githubusercontent.com/…/list.json" />
          </div>
          <button class="btn btn-sm" :disabled="syncing" @click="syncCover">
            <Loader2 v-if="syncing" class="size-4 animate-spin" />
            <RefreshCw v-else class="size-4" />
            同步清单
          </button>
          <p class="mt-3 text-[12px] leading-relaxed text-faint">
            支持纯数组、<code>{images:[…]}</code>、按分类分组三种格式。同步后
            <code>/api/random-cover</code> 从清单里随机挑一个 302 跳转。加图只需要改 GitHub 仓库，不用重新部署。
          </p>
          <p class="mt-3 border-t border-line pt-3 text-[12px] leading-relaxed text-faint">
            可用后端：{{ cfg.available.join('、') }}。驱动列表里没有 R2 —— 它是唯一超额会真扣钱的产品。
          </p>
        </section>
      </div>

      <section class="card p-5">
        <div class="mb-4 flex items-center justify-between">
          <h3 class="h-sec">图片库</h3>
          <span class="text-[12.5px] text-faint">{{ images.length }} 张</span>
        </div>

        <div v-if="!images.length" class="empty">还没有图片</div>
        <div v-else class="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
          <div
            v-for="im in images"
            :key="im.id"
            class="group relative overflow-hidden rounded-md border border-line bg-surface-2"
          >
            <img :src="im.url" :alt="im.name" loading="lazy" referrerpolicy="no-referrer" class="aspect-square w-full object-cover" />
            <div
              class="absolute inset-x-0 bottom-0 flex gap-1 bg-gradient-to-t from-black/70 to-transparent p-2 opacity-0 transition-opacity group-hover:opacity-100"
            >
              <button class="flex-1 rounded-[var(--r-s)] bg-white/20 py-1 text-[11.5px] font-semibold text-white backdrop-blur-sm hover:bg-white/30" @click="copy(im.url)">
                <Copy class="mx-auto size-3.5" />
              </button>
              <button class="flex-1 rounded-[var(--r-s)] bg-err/80 py-1 text-[11.5px] font-semibold text-white hover:bg-err" @click="remove(im.id)">
                <Trash2 class="mx-auto size-3.5" />
              </button>
            </div>
          </div>
        </div>
      </section>
    </template>
  </div>
</template>

<style scoped>
.drop {
  display: grid;
  place-items: center;
  padding: 34px 20px;
  border: 1.5px dashed var(--line-2);
  border-radius: var(--r);
  background: var(--surface-2);
  text-align: center;
  cursor: pointer;
  transition: border-color 0.2s ease, background 0.2s ease;
}
.drop:hover {
  border-color: var(--primary);
  background: var(--primary-soft);
}
</style>
