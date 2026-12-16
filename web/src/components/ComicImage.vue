<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ImageOff } from 'lucide-vue-next'
import { post } from '@/lib/api'
import { loadImageQueued } from '@/lib/comicWorker'

const props = withDefaults(
  defineProps<{
    src: string
    referer?: string
    maxWidth?: number
    /** 走 Worker 图片管线：源有 onImageLoad / onThumbnailLoad 时由页面打开 */
    worker?: boolean
    sourceKey?: string
    comicId?: string
    epId?: string
    /** 封面走 onThumbnailLoad，正文走 onImageLoad */
    thumb?: boolean
    /** 外层和 img 的额外类，详情页那种固定尺寸的封面要用 */
    wrapClass?: string
    imgClass?: string
  }>(),
  {
    referer: '',
    maxWidth: 900,
    worker: false,
    sourceKey: '',
    comicId: '',
    epId: '',
    thumb: false,
    wrapClass: '',
    imgClass: '',
  },
)

const wrap = ref<HTMLElement | null>(null)
const real = ref('')
const broken = ref(false)
const loaded = ref(false)
let blobUrl = ''
let visible = false
let token = 0
let cancelQueued: (() => void) | null = null
let observer: IntersectionObserver | null = null

/** Worker 只回字节、不带 content-type，按魔数认格式，类型错了浏览器不显示 */
function sniffType(buf: ArrayBuffer): string {
  const b = new Uint8Array(buf.slice(0, 12))
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg'
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png'
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif'
  if (b[0] === 0x42 && b[1] === 0x4d) return 'image/bmp'
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46) return 'image/webp'
  return 'image/webp'
}

function dropBlob() {
  if (!blobUrl) return
  URL.revokeObjectURL(blobUrl)
  blobUrl = ''
}

function nearViewport(): boolean {
  const el = wrap.value
  if (!el) return false
  const rect = el.getBoundingClientRect()
  return rect.bottom > -200 && rect.top < window.innerHeight + 200
}

function resetState() {
  token += 1
  if (cancelQueued) {
    cancelQueued()
    cancelQueued = null
  }
  dropBlob()
  broken.value = false
  loaded.value = false
}

function start() {
  const src = props.src
  resetState()
  const current = token
  if (!src) {
    real.value = ''
    return
  }
  if (!props.worker || !props.sourceKey) {
    real.value = src
    return
  }
  real.value = ''
  const job = loadImageQueued(
    props.sourceKey,
    src,
    props.comicId,
    props.epId,
    props.thumb,
    nearViewport() ? 1 : 0,
  )
  cancelQueued = job.cancel
  job.promise
    .then((buf) => {
      if (current !== token) return
      cancelQueued = null
      dropBlob()
      blobUrl = URL.createObjectURL(new Blob([buf], { type: sniffType(buf) }))
      real.value = blobUrl
    })
    .catch(() => {
      if (current !== token) return
      cancelQueued = null
      broken.value = true
    })
}

function scheduleLoad() {
  if (!props.src) {
    resetState()
    real.value = ''
    return
  }
  if (!props.worker || !props.sourceKey) {
    resetState()
    real.value = props.src
    return
  }
  if (visible) start()
}

watch(
  () => [props.src, props.worker, props.thumb] as const,
  () => {
    scheduleLoad()
  },
  { immediate: true },
)

onMounted(() => {
  const el = wrap.value
  if (!props.worker || !props.sourceKey || !el || typeof IntersectionObserver === 'undefined') {
    visible = true
    scheduleLoad()
    return
  }
  observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        visible = true
        observer?.disconnect()
        observer = null
        start()
      }
    },
    { rootMargin: '900px 0px' },
  )
  observer.observe(el)
})

onBeforeUnmount(() => {
  token += 1
  observer?.disconnect()
  observer = null
  if (cancelQueued) {
    cancelQueued()
    cancelQueued = null
  }
  dropBlob()
})

async function viaProxy() {
  try {
    const d = await post<{ key: string }>('/api/comic/sign', {
      base: props.src,
      referer: props.referer,
      sourceKey: props.sourceKey,
    })
    real.value = `/proxy/fetch?k=${encodeURIComponent(d.key)}&u=${encodeURIComponent(props.src)}`
  } catch {
    broken.value = true
  }
}

// 多数图床防盗链只查 Referer，no-referrer 能直接绕过；被拦了才申请签名走代理
function onError() {
  if (props.worker) broken.value = true
  else if (real.value !== props.src) broken.value = true
  else viaProxy()
}
</script>

<template>
  <div ref="wrap" class="relative w-full" :class="props.wrapClass || 'min-h-[120px]'">
    <div v-if="!loaded && !broken" class="skel absolute inset-0 !rounded-none"></div>

    <img
      v-if="!broken && real"
      :src="real"
      alt=""
      referrerpolicy="no-referrer"
      loading="lazy"
      :class="[props.imgClass || 'mx-auto block w-full', 'transition-opacity duration-300', loaded ? 'opacity-100' : 'opacity-0']"
      :style="props.imgClass ? undefined : { maxWidth: props.maxWidth + 'px' }"
      @load="loaded = true"
      @error="onError"
    />

    <div v-else-if="broken" class="grid place-items-center gap-2 py-10 text-[13px] text-faint">
      <ImageOff class="size-6" />
      图片加载失败
    </div>
  </div>
</template>
