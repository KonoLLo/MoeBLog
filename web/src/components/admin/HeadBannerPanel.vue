<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { Loader2, Save } from 'lucide-vue-next'
import { api, put } from '@/lib/api'
import { toast } from '@/lib/toast'

const emit = defineEmits<{ unauthorized: [] }>()

const text = ref('')
const loading = ref(true)
const saving = ref(false)

async function load() {
  loading.value = true
  try {
    const d = await api<{ urls: string[] }>('/api/cover-list')
    text.value = (d.urls || []).join('\n')
  } catch (e: any) {
    if (e?.status === 401) return emit('unauthorized')
    toast(e instanceof Error ? e.message : '读取失败', 'err')
  } finally {
    loading.value = false
  }
}

async function save() {
  // 只留 http(s) 地址，其余当没填
  const urls = text.value
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => /^https?:\/\//i.test(s))

  saving.value = true
  try {
    await put('/api/blog/admin/config/cover_urls', { value: JSON.stringify(urls) })
    text.value = urls.join('\n')
    toast(urls.length ? `已保存 ${urls.length} 张头图` : '已清空，头图恢复默认渐变', 'ok')
  } catch (e) {
    toast(e instanceof Error ? e.message : '保存失败', 'err')
  } finally {
    saving.value = false
  }
}

onMounted(load)
</script>

<template>
  <div>
    <div class="adm-head">
      <div>
        <h2>头图</h2>
        <p>一行一个图片地址。留空则用默认的渐变底。</p>
      </div>
      <div class="adm-tools">
        <button class="btn btn-sm" :disabled="saving" @click="save">
          <Loader2 v-if="saving" class="size-4 animate-spin" />
          <Save v-else class="size-4" />
          保存
        </button>
      </div>
    </div>

    <div v-if="loading" class="card flex items-center justify-center gap-2 py-16 text-faint">
      <Loader2 class="size-5 animate-spin" />加载中…
    </div>

    <section v-else class="card p-5">
      <div class="field">
        <label>图片地址</label>
        <textarea
          v-model="text"
          class="ta !min-h-[220px]"
          placeholder="https://example.com/banner-1.jpg&#10;https://example.com/banner-2.jpg"
        ></textarea>
      </div>

      <p class="text-[12.5px] leading-relaxed text-faint">
        多于一张时头图会轮播，间隔 6.5 秒；可以在外观面板里关掉轮播。图片建议用 16:9 或更宽的横图。
      </p>

      <div v-if="text.trim()" class="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <img
          v-for="(u, i) in text.split('\n').map((s) => s.trim()).filter((s) => /^https?:\/\//i.test(s))"
          :key="i"
          :src="u"
          alt=""
          referrerpolicy="no-referrer"
          class="aspect-video w-full rounded-md border border-line object-cover"
        />
      </div>
    </section>
  </div>
</template>
