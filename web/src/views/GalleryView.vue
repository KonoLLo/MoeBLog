<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { Folder, Loader2 } from 'lucide-vue-next'
import { api } from '@/lib/api'

interface AlbumImage {
  id: number
  name: string
  url: string
  mime: string
  size: number
}
interface FolderRow {
  name: string
  n: number
}

const images = ref<AlbumImage[]>([])
const folders = ref<FolderRow[]>([])
const cur = ref('')
const loading = ref(true)
const err = ref('')
const preview = ref<AlbumImage | null>(null)

async function load(name = cur.value) {
  cur.value = name
  loading.value = true
  err.value = ''
  try {
    const d = await api<{ images: AlbumImage[]; folders: FolderRow[] }>(
      '/api/extra/albums' + (name ? '?name=' + encodeURIComponent(name) : ''),
    )
    images.value = d.images || []
    folders.value = d.folders || []
  } catch (e) {
    err.value = e instanceof Error ? e.message : '读取失败'
    images.value = []
  } finally {
    loading.value = false
  }
}

onMounted(() => load(''))
</script>

<template>
  <div class="space-y-5">
    <section class="card p-6">
      <h1 class="text-[21px] font-extrabold">相册</h1>
      <p class="mt-1 text-[13.5px] text-dim">图片存在图床后端，这里按文件夹展示。</p>

      <div class="mt-4 flex flex-wrap gap-1.5">
        <button class="chip" :class="{ on: cur === '' }" @click="load('')">全部</button>
        <button
          v-for="f in folders"
          :key="f.name"
          class="chip"
          :class="{ on: cur === f.name }"
          @click="load(f.name)"
        >
          <Folder class="size-3" />{{ f.name }} · {{ f.n }}
        </button>
      </div>
    </section>

    <div v-if="loading" class="flex items-center justify-center gap-2 py-16 text-faint">
      <Loader2 class="size-5 animate-spin" />读取中…
    </div>
    <div v-else-if="err" class="card empty">{{ err }}</div>
    <div v-else-if="!images.length" class="card empty">
      这个文件夹还没有图片
      <span class="text-[12.5px]">在后台「图床」上传图片后，用 <code>/api/extra/admin/albums</code> 归类。</span>
    </div>

    <!-- 瀑布流：列数随宽度变，图片保持原始比例 -->
    <div v-else class="masonry">
      <button
        v-for="img in images"
        :key="img.id"
        class="group relative block overflow-hidden rounded-md border border-line bg-surface-2 shadow-1 transition-all duration-300 hover:-translate-y-1 hover:shadow-2"
        @click="preview = img"
      >
        <img
          :src="img.url"
          alt=""
          loading="lazy"
          referrerpolicy="no-referrer"
          class="w-full transition-transform duration-500 ease-out group-hover:scale-105"
        />
      </button>
    </div>

    <!-- 大图预览 -->
    <Transition name="pop">
      <div
        v-if="preview"
        class="fixed inset-0 z-[80] grid place-items-center bg-black/70 p-4 backdrop-blur-sm"
        @click="preview = null"
      >
        <img
          :src="preview.url"
          alt=""
          referrerpolicy="no-referrer"
          class="max-h-[88vh] max-w-full rounded-md object-contain shadow-3"
        />
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.masonry {
  column-width: 230px;
  column-gap: 16px;
}
.masonry > * {
  margin-bottom: 16px;
  break-inside: avoid;
}
</style>
