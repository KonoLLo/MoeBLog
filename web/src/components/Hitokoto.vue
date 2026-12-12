<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { RefreshCw } from 'lucide-vue-next'

interface Hitokoto {
  hitokoto: string
  from: string
}

const text = ref('世界很大，开心第一。')
const from = ref('KLein')
const loading = ref(false)

async function refresh() {
  if (loading.value) return
  loading.value = true
  try {
    // a 动画、b 漫画、c 游戏，取二次元浓度高的句子
    const res = await fetch('https://v1.hitokoto.cn/?c=a&c=b&c=c')
    if (!res.ok) throw new Error('接口不可用')
    const d = (await res.json()) as Hitokoto
    text.value = d.hitokoto
    from.value = d.from
  } catch {
    // 接口不通就保留上一句，不打断阅读
  } finally {
    loading.value = false
  }
}

onMounted(refresh)
</script>

<template>
  <section class="card p-5">
    <h2 class="h-sec mb-3">一言</h2>
    <p class="text-[14px] leading-relaxed">{{ text }}</p>
    <div class="mt-3 flex items-center justify-between">
      <button class="ico !size-8" title="换一句" :disabled="loading" @click="refresh">
        <RefreshCw class="size-4" :class="{ 'animate-spin': loading }" />
      </button>
      <span class="text-[12.5px] text-faint">—— {{ from }}</span>
    </div>
  </section>
</template>
