<script setup lang="ts">
import { ref, watch } from 'vue'
import { ImageOff } from 'lucide-vue-next'
import { post } from '@/lib/api'

const props = withDefaults(defineProps<{ src: string; referer?: string }>(), { referer: '' })

const real = ref(props.src)
const broken = ref(false)
const loaded = ref(false)

watch(
  () => props.src,
  (v) => {
    real.value = v
    broken.value = false
    loaded.value = false
  },
)

async function viaProxy() {
  try {
    const d = await post<{ key: string }>('/api/comic/sign', { base: props.src, referer: props.referer })
    real.value = `/proxy/fetch?k=${encodeURIComponent(d.key)}&u=${encodeURIComponent(props.src)}`
  } catch {
    broken.value = true
  }
}

// 多数图床防盗链只查 Referer，no-referrer 能直接绕过；被拦了才申请签名走代理
function onError() {
  if (real.value !== props.src) broken.value = true
  else viaProxy()
}
</script>

<template>
  <div class="relative min-h-[120px] w-full">
    <div v-if="!loaded && !broken" class="skel absolute inset-0 !rounded-none"></div>

    <img
      v-if="!broken"
      :src="real"
      alt=""
      referrerpolicy="no-referrer"
      loading="lazy"
      class="mx-auto block w-full max-w-[900px] transition-opacity duration-300"
      :class="loaded ? 'opacity-100' : 'opacity-0'"
      @load="loaded = true"
      @error="onError"
    />

    <div v-else class="grid place-items-center gap-2 py-10 text-[13px] text-faint">
      <ImageOff class="size-6" />
      图片加载失败
    </div>
  </div>
</template>
