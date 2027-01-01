<script setup lang="ts">
import MediaCover from '@/components/MediaCover.vue'
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ImageOff } from 'lucide-vue-next'
import { post } from '@/lib/api'
import { fetchPublicBookImage } from './publicBookImage'
import { loadImage, isVeneraImageConfigFailure } from '@/features/comic/comicWorker'
import { acquireImageSlot,imageTiming,imageMargin } from '@/lib/imageQueue'
import { isAbortError } from '@/lib/abort'
import type { ComicPageCache } from '@/features/comic/comicPageCache'

const emit = defineEmits<{ ready: []; decoded: [valid: boolean, wide: boolean] }>()

const props = withDefaults(
  defineProps<{
    src: string
    referer?: string
    maxWidth?: number
    /** 走 Worker 图片管线：源有 onImageLoad / onThumbnailLoad 时由页面打开 */
    worker?: boolean
    directFirst?: boolean
    /** Legado public raster pages only: anonymous direct CORS, no proxy. */
    publicOnly?: boolean
    alt?: string
    sourceKey?: string
    comicId?: string
    epId?: string | null
    /** 封面走 onThumbnailLoad，正文走 onImageLoad */
    thumb?: boolean
    cover?: boolean
    paged?: boolean
    ahead?: boolean
    /** 条漫由阅读器统一调度。0 回收，1 预取，4 可见。 */
    loadingRank?: number
    cacheKey?: string
    pageCache?: ComicPageCache
    /** 外层和 img 的额外类，详情页那种固定尺寸的封面要用 */
    wrapClass?: string
    imgClass?: string
  }>(),
  {
    referer: '',
    maxWidth: 900,
    worker: false,
    publicOnly:false,
    alt:'',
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
let decoding: Blob | undefined
let lastProxy = ''
const aspect = ref('4 / 5')
let visible = false
let token = 0
let controller: AbortController | null = null
let releaseFn: (() => void) | null = null
let observer: IntersectionObserver | null = null
let usingProxy = false
let deadline: number | undefined
function clearDeadline() {
  if (deadline === undefined) return
  clearTimeout(deadline)
  deadline = undefined
}
function armDeadline(current:number, ms:number) {
  clearDeadline()
  deadline = window.setTimeout(() => {
    deadline = undefined
    if(current!==token || loaded.value)return
    controller?.abort()
    real.value=''
    scheduleRetry(current)
  },ms)
}
function watchSlot(current:number, direct = false) {
  started = performance.now()
  armDeadline(current, direct ? 8000 : 25000)
}
let started = 0
let attempt = 0
let retryTimer: number | null = null
const MAX_AUTO_RETRIES = 2

/** Worker 只回字节、不带 content-type，按魔数认格式，类型错了浏览器不显示 */
function sniffType(buf: ArrayBuffer): string {
  const b = new Uint8Array(buf.slice(0, 64))
  const ascii = (from: number, to: number) => String.fromCharCode(...b.slice(from, to))
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg'
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png'
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif'
  if (b[0] === 0x42 && b[1] === 0x4d) return 'image/bmp'
  if (b.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp'
  if (b.length >= 12 && ascii(4, 8) === 'ftyp') {
    const boxSize = b[0] * 0x1000000 + (b[1] << 16) + (b[2] << 8) + b[3]
    const end = Math.min(b.length, boxSize >= 16 ? boxSize : b.length)
    const brands = [ascii(8, 12)]
    for (let off = 16; off + 4 <= end; off += 4) brands.push(ascii(off, off + 4))
    if (brands.some((brand) => /^avi[fs]$/.test(brand))) return 'image/avif'
    if (brands.some((brand) => /^(?:heic|heix|hevc|hevx|heim|heis|hevm|hevs|mif1|msf1)$/.test(brand))) return 'image/heic'
  }
  return 'application/octet-stream'
}

function clearRetryTimer() {
  if (retryTimer == null) return
  window.clearTimeout(retryTimer)
  retryTimer = null
}

// Inform the reader's optional page badge without changing load/retry/cache behavior.
let reportedDecoded = false
function reportDecoded(valid: boolean, wide = false) {
  if ((valid && props.thumb) || reportedDecoded === valid) return
  reportedDecoded = valid
  emit('decoded', valid, wide)
}
function dropBlob() {
  reportDecoded(false)
  decoding = undefined
  if (!blobUrl) return
  URL.revokeObjectURL(blobUrl)
  blobUrl = ''
}

function showBlob(blob: Blob) {
  dropBlob()
  decoding = blob
  blobUrl = URL.createObjectURL(blob)
  real.value = blobUrl
}

// 字节下载完只代表 blob 就绪，解码/load 仍可能卡住；解码期间继续占名额并留超时兜底。
function ensureBlobDecode(current: number) {
  armDeadline(current, 15000)
}

function releaseSlot() {
  clearDeadline()
  if (!releaseFn) return
  releaseFn()
  releaseFn = null
}

function abortCurrent() {
  controller?.abort()
  controller = null
  releaseSlot()
}

const terminalConfigFailure=ref(false)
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
  terminalConfigFailure.value=false
}

function scheduleRetry(current: number, configFailed=false) {
  if (current !== token) return
  lastProxy = ''
  if (decoding&&!props.publicOnly) props.pageCache?.take(props.cacheKey ?? props.src)
  abortCurrent()
  dropBlob()
  real.value = ''
  imageTiming(0,true)
  // A definite primary configuration failure waits for explicit Retry,
  // even if an ahead image becomes visible; ordinary HTTP behavior is unchanged.
  terminalConfigFailure.value=configFailed
  // 后台页不反复消耗流量，翻到这一页再按正常策略重试。
  if (configFailed || props.publicOnly || props.ahead || props.loadingRank === 1 || attempt >= MAX_AUTO_RETRIES) {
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
  if (!broken.value) return
  if(!props.publicOnly)props.pageCache?.take(props.cacheKey ?? props.src)
  start(false, true)
}

function start(keepAttempt = false, manual = false) {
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
  started = 0
  if (props.worker && !props.publicOnly && !keepAttempt) {
    const hit = props.pageCache?.get(props.cacheKey ?? src)
    if (hit) {
      ensureBlobDecode(current)
      showBlob(hit)
      return
    }
  }

  const ctrl = new AbortController()
  controller = ctrl
  const rect=wrap.value?.getBoundingClientRect()
  const priority = props.loadingRank ?? (props.ahead ? 0 : props.thumb ? 1 : props.paged || (rect && rect.top<window.innerHeight && rect.bottom>0) ? 4 : 2)
  acquireImageSlot(priority, ctrl.signal)
    .then((release) => {
      if (current !== token) {
        release()
        return
      }
      watchSlot(current, !!props.directFirst && props.worker && !keepAttempt)
      releaseFn = release
      if(props.publicOnly){
        fetchPublicBookImage(src,ctrl.signal).then(blob=>{
          if(current!==token||ctrl.signal.aborted)return
          ensureBlobDecode(current)
          showBlob(blob)
        }).catch(()=>{
          if(current!==token||ctrl.signal.aborted)return
          scheduleRetry(current)
        })
      }else if (props.worker && props.sourceKey && (!props.directFirst || keepAttempt)) {
        loadImage(props.sourceKey, src, props.comicId, props.epId, props.thumb, ctrl.signal, manual || attempt > 0)
          .then((buf) => {
            if (current !== token || ctrl.signal.aborted) return
            ensureBlobDecode(current)
            showBlob(new Blob([buf], { type: sniffType(buf) }))
          })
          .catch((err) => {
            if (current !== token || ctrl.signal.aborted) return
            scheduleRetry(current,isVeneraImageConfigFailure(err))
          })
      } else {
        usingProxy = !!lastProxy
        real.value = lastProxy || src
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
  () => [props.src, props.worker, props.publicOnly, props.thumb, props.sourceKey, props.comicId, props.epId] as const,
  () => {
    lastProxy = ''
    aspect.value = '4 / 5'
    if (visible || !wrap.value) scheduleLoad()
    else {
      resetState()
    }
  },
)

watch(() => props.loadingRank, (rank, previous) => {
  if (rank == null || !wrap.value) return
  if (!rank) {
    visible = false
    resetState()
  } else if (!visible || (rank === 4 && previous === 1 &&
      ((broken.value && !terminalConfigFailure.value) || (controller && !releaseFn && !real.value)))) {
    visible = true
    start()
  }
})

watch(() => props.ahead, ahead => {
  if (ahead || !props.paged) return
  if (broken.value&&!terminalConfigFailure.value) start()
  else if (loaded.value) emit('ready')
})

onMounted(() => {
  const el = wrap.value
  if (props.loadingRank != null) {
    visible = props.loadingRank > 0
    if (visible) start()
    return
  }
  if(props.publicOnly&&typeof IntersectionObserver==='undefined'){
    // No observer: never eagerly download an entire image directory.
    visible=true;broken.value=true;return
  }
  if (props.paged || !el || typeof IntersectionObserver === 'undefined') {
    visible = true
    start()
    return
  }
  const margin = props.thumb ? 320 : imageMargin()
  observer = new IntersectionObserver(
    (entries) => {
      const near=entries[entries.length - 1]?.isIntersecting
      if (!near) {
        if(!props.thumb && visible && !broken.value) {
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
    { rootMargin: Math.min(750,margin)+'px 0px '+margin+'px 0px' },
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
  if(props.publicOnly)return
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
function onError(event: Event) {
  if ((event.target as HTMLImageElement).getAttribute('src') !== real.value) return
  if (currentImageMissing()) return
  reportDecoded(false)
  if (props.publicOnly){scheduleRetry(token);return}
  if (props.worker) {
    // A failed direct request must use the source's headers and shared host signature.
    if (props.directFirst && real.value === props.src) return start(true)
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

// 上方图片的真实高度可能与占位不同。以第一张可见图为准，仅补偿浏览器未校正的位移。
function stripAnchor() {
  if (!(props.pageCache||props.publicOnly) || props.paged || !wrap.value || wrap.value.getBoundingClientRect().bottom > 0) return
  let el = wrap.value.nextElementSibling
  while (el && el.getBoundingClientRect().bottom <= 0) el = el.nextElementSibling
  if (!el) return
  const target = el
  const top = target.getBoundingClientRect().top
  return () => {
    if (!target.isConnected) return
    const delta = target.getBoundingClientRect().top - top
    if (Math.abs(delta) >= 1) window.scrollBy({top:delta, behavior:'instant'})
  }
}

function onLoad(event: Event) {
  const img = event.target as HTMLImageElement
  if (!real.value || img.getAttribute('src') !== real.value) return
  const direct = real.value === props.src
  // 防盗链占位图是合法的 200 图片：直连命中时改走带源请求头的 Worker 管线，代理仍拿到占位图则按失败重试
  if (!props.publicOnly && props.worker && props.sourceKey && img.naturalWidth === 728 && img.naturalHeight === 728) {
    if (direct) {
      if (props.directFirst) start(true)
      else scheduleRetry(token)
      return
    }
    if (decoding && decoding.size < 20000) {
      scheduleRetry(token)
      return
    }
  }
  const restore = stripAnchor()
  releaseSlot()
  if(started) imageTiming(performance.now()-started)
  if (img.naturalWidth && img.naturalHeight) aspect.value = img.naturalWidth + ' / ' + img.naturalHeight
  if (usingProxy) lastProxy = real.value
  if (decoding&&!props.publicOnly) props.pageCache?.put(props.cacheKey ?? props.src, decoding)
  decoding = undefined
  loaded.value = true
  reportDecoded(img.naturalWidth > 0 && img.naturalHeight > 0, img.naturalWidth > img.naturalHeight)
  if (restore) void nextTick(restore)
  if (!props.thumb && !props.ahead) emit('ready')
}
</script>

<template>
  <div ref="wrap" class="relative w-full" :class="props.wrapClass || 'min-h-[120px]'">
    <div
      v-if="(props.pageCache || props.publicOnly) && !props.paged && !loaded"
      aria-hidden="true"
      class="mx-auto w-full"
      :style="{ aspectRatio: aspect, maxWidth: props.maxWidth + 'px' }"
    ></div>
    <MediaCover v-if="props.cover && !loaded" kind="comic" class="absolute inset-0" />
    <div v-else-if="!loaded && !broken" class="skel absolute inset-0 !rounded-none"></div>

    <img
      v-if="!broken && real"
      :src="real"
      :data-decoded="loaded || undefined"
      :alt="props.alt"
      referrerpolicy="no-referrer"
      decoding="async"
      :class="[props.imgClass || 'mx-auto block w-full', 'transition-opacity duration-300', loaded ? 'opacity-100' : 'opacity-0']"
      :style="[props.imgClass ? {} : { maxWidth: props.maxWidth + 'px' }, (props.pageCache||props.publicOnly) && !props.paged && !loaded ? { height: '1px' } : {}]"
      @load="onLoad"
      @error="onError"
    />

    <button
      v-else-if="broken && !props.cover"
      type="button"
      :class="{ 'absolute inset-0': (props.pageCache || props.publicOnly) && !props.paged }"
      class="flex min-h-[120px] w-full flex-col items-center justify-center gap-1.5 px-2 py-6 text-[13px] text-faint transition-colors hover:text-dim"
      @click="retryNow"
    >
      <ImageOff class="size-6" />
      <span>{{ props.publicOnly ? '公开图片未加载或加载失败' : terminalConfigFailure ? '图片加载配置失败' : '图片加载失败' }}</span>
      <span class="text-[11.5px] underline underline-offset-2">点击重试</span>
    </button>
  </div>
</template>
