<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ImageOff } from 'lucide-vue-next'
import { post } from '@/lib/api'
import { loadImage } from '@/lib/comicWorker'
import { acquireImageSlot,imageTiming,imageMargin } from '@/lib/imageQueue'
import { isAbortError } from '@/lib/abort'

const emit = defineEmits<{ ready: [] }>()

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
    paged?: boolean
    ahead?: boolean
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
let controller: AbortController | null = null
let releaseFn: (() => void) | null = null
let observer: IntersectionObserver | null = null
let usingProxy = false
let deadline: number | undefined
function watchSlot(current:number) {
  started = performance.now()
  deadline = window.setTimeout(() => {
    if(current!==token || loaded.value)return
    controller?.abort()
    real.value=''
    scheduleRetry(current)
  },25000)
}
let started = 0
let attempt = 0
let retryTimer: number | null = null
const MAX_AUTO_RETRIES = 2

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

function clearRetryTimer() {
  if (retryTimer == null) return
  window.clearTimeout(retryTimer)
  retryTimer = null
}

function dropBlob() {
  if (!blobUrl) return
  URL.revokeObjectURL(blobUrl)
  blobUrl = ''
}

function releaseSlot() {
  clearTimeout(deadline)
  if (!releaseFn) return
  releaseFn()
  releaseFn = null
}

function abortCurrent() {
  controller?.abort()
  controller = null
  releaseSlot()
}

function resetState() {
  token += 1
  clearRetryTimer()
  abortCurrent()
  dropBlob()
  broken.value = false
  loaded.value = false
  real.value = ''
  usingProxy = false
  attempt = 0
}

function scheduleRetry(current: number) {
  if (current !== token) return
  abortCurrent()
  dropBlob()
  real.value = ''
  imageTiming(0,true)
  // 后台页不反复消耗流量，翻到这一页再按正常策略重试。
  if (props.ahead || attempt >= MAX_AUTO_RETRIES) {
    broken.value = true
    return
  }
  attempt += 1
  retryTimer = window.setTimeout(() => {
    retryTimer = null
    if (current !== token) return
    start(true)
  }, 700 * attempt)
}

function retryNow() {
  start(false)
}

function start(keepAttempt = false) {
  if (!keepAttempt) {
    resetState()
  } else {
    token += 1
    clearRetryTimer()
    abortCurrent()
    dropBlob()
    broken.value = false
    loaded.value = false
    real.value = ''
    usingProxy = false
  }
  const current = token
  const src = props.src
  if (!src) return

  const ctrl = new AbortController()
  controller = ctrl
  const rect=wrap.value?.getBoundingClientRect()
  const priority = props.ahead ? 0 : props.thumb ? 1 : props.paged || (rect && rect.top<window.innerHeight && rect.bottom>0) ? 4 : 2
  acquireImageSlot(priority, ctrl.signal)
    .then((release) => {
      if (current !== token) {
        release()
        return
      }
      watchSlot(current)
      releaseFn = release
      if (props.worker && props.sourceKey) {
        loadImage(props.sourceKey, src, props.comicId, props.epId, props.thumb, ctrl.signal)
          .then((buf) => {
            if (current !== token || ctrl.signal.aborted) return
            releaseSlot()
            dropBlob()
            blobUrl = URL.createObjectURL(new Blob([buf], { type: sniffType(buf) }))
            real.value = blobUrl
          })
          .catch((err) => {
            if (current !== token || isAbortError(err)) return
            scheduleRetry(current)
          })
      } else {
        real.value = src
      }
    })
    .catch((err) => {
      if (current !== token || isAbortError(err)) return
      scheduleRetry(current)
    })
}

function scheduleLoad() {
  if (!props.src) {
    resetState()
    return
  }
  if (!visible) return
  start()
}

watch(
  () => [props.src, props.worker, props.thumb, props.sourceKey, props.comicId, props.epId] as const,
  () => {
    if (visible || !wrap.value) scheduleLoad()
    else {
      resetState()
    }
  },
)

watch(() => props.ahead, ahead => {
  if (ahead || !props.paged) return
  if (broken.value) start()
  else if (loaded.value) emit('ready')
})

onMounted(() => {
  const el = wrap.value
  if (props.paged || !el || typeof IntersectionObserver === 'undefined') {
    visible = true
    start()
    return
  }
  observer = new IntersectionObserver(
    (entries) => {
      const near=entries.some(e=>e.isIntersecting)
      if (!near) {
        if(!props.thumb && visible && !broken.value && (!loaded.value || blobUrl)) {
          if (loaded.value) el.style.minHeight=el.offsetHeight+'px'
          visible=false
          resetState()
        }
        return
      }
      if(visible)return
      visible = true
      if(props.thumb) observer?.disconnect()
      start()
    },
    { rootMargin: props.thumb ? '320px 0px' : imageMargin()+'px 0px' },
  )
  observer.observe(el)
})

onBeforeUnmount(() => {
  token += 1
  clearRetryTimer()
  observer?.disconnect()
  observer = null
  abortCurrent()
  dropBlob()
})

async function viaProxy() {
  const current = token
  if (!controller) {
    controller = new AbortController()
  }
  try {
    const d = await post<{ key: string }>(
      '/api/comic/sign',
      {
        base: props.src,
        referer: props.referer,
        sourceKey: props.sourceKey,
      },
      { signal: controller.signal },
    )
    if (current !== token) return
    acquireImageSlot(props.ahead ? 0 : props.thumb ? 1 : props.paged ? 4 : 2, controller.signal)
      .then((release) => {
        if (current !== token) {
          release()
          return
        }
        releaseFn = release
        watchSlot(current)
        usingProxy = true
        real.value = `/proxy/fetch?k=${encodeURIComponent(d.key)}&u=${encodeURIComponent(props.src)}`
      })
      .catch((err) => {
        if (current !== token || isAbortError(err)) return
        scheduleRetry(current)
      })
  } catch (err) {
    if (current !== token || isAbortError(err)) return
    scheduleRetry(current)
  }
}

// 多数图床防盗链只查 Referer，no-referrer 能直接绕过；被拦了才申请签名走代理
function onError() {
  if (currentImageMissing()) return
  if (props.worker) {
    scheduleRetry(token)
    return
  }
  if (usingProxy || real.value !== props.src) {
    scheduleRetry(token)
    return
  }
  releaseSlot()
  void viaProxy()
}

function currentImageMissing(): boolean {
  return broken.value || !real.value
}

function onLoad() {
  if (!real.value) return
  releaseSlot()
  if(started) imageTiming(performance.now()-started)
  if(wrap.value) wrap.value.style.minHeight=''
  loaded.value = true
  if (props.paged && !props.ahead) emit('ready')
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
      decoding="async"
      :class="[props.imgClass || 'mx-auto block w-full', 'transition-opacity duration-300', loaded ? 'opacity-100' : 'opacity-0']"
      :style="props.imgClass ? undefined : { maxWidth: props.maxWidth + 'px' }"
      @load="onLoad"
      @error="onError"
    />

    <button
      v-else-if="broken"
      type="button"
      class="flex min-h-[120px] w-full flex-col items-center justify-center gap-1.5 px-2 py-6 text-[13px] text-faint transition-colors hover:text-dim"
      @click="retryNow"
    >
      <ImageOff class="size-6" />
      <span>图片加载失败</span>
      <span class="text-[11.5px] underline underline-offset-2">点击重试</span>
    </button>
  </div>
</template>
