<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { acquireImageSlot } from '@/lib/imageQueue'
import { isAbortError } from '@/lib/abort'
import { proxiedImageSrc } from '@/lib/imageProxy'

const props = withDefaults(
  defineProps<{
    src?: string | null
    alt?: string
    rootMargin?: string
    priority?: number
  }>(),
  { src: '', alt: '', rootMargin: '320px 0px', priority: 2 },
)

const emit = defineEmits<{ load: []; error: [] }>()

const el = ref<HTMLImageElement | null>(null)
const real = ref('')
const loaded = ref(false)
const broken = ref(false)

let observer: IntersectionObserver | null = null
let visible = false
let token = 0
let controller: AbortController | null = null
let releaseSlot: (() => void) | null = null

function releaseCurrent() {
  controller?.abort()
  controller = null
  if (releaseSlot) {
    releaseSlot()
    releaseSlot = null
  }
}

function loadNow() {
  releaseCurrent()
  const current = ++token
  const src = String(props.src || '')
  broken.value = false
  loaded.value = false
  real.value = ''
  if (!src) return

  const ctrl = new AbortController()
  controller = ctrl
  acquireImageSlot(props.priority, ctrl.signal)
    .then(async (release) => {
      if (current !== token) {
        release()
        return
      }
      releaseSlot = release
      try {
        const resolved = await proxiedImageSrc(src, ctrl.signal)
        if (current !== token) return
        real.value = resolved
      } catch (err) {
        if (current !== token || isAbortError(err)) return
        releaseCurrent()
        broken.value = true
        emit('error')
      }
    })
    .catch((err) => {
      if (current !== token || isAbortError(err)) return
      broken.value = true
    })
}

function onLoad() {
  if (!real.value) return
  if (releaseSlot) {
    releaseSlot()
    releaseSlot = null
  }
  loaded.value = true
  emit('load')
}

function onError() {
  if (!real.value) return
  releaseCurrent()
  token += 1
  broken.value = true
  real.value = ''
  emit('error')
}

function watchVisible() {
  if (!visible) {
    const node = el.value
    if (node && typeof IntersectionObserver !== 'undefined') {
      if (!observer) {
        observer = new IntersectionObserver(
          (entries) => {
            if (!entries.some((e) => e.isIntersecting)) return
            visible = true
            observer?.disconnect()
            observer = null
            loadNow()
          },
          { rootMargin: props.rootMargin },
        )
      }
      observer.observe(node)
    } else {
      visible = true
      loadNow()
    }
    return
  }
  loadNow()
}

watch(
  () => props.src,
  () => {
    broken.value = false
    real.value = ''
    loaded.value = false
    token += 1
    releaseCurrent()
    if (visible) loadNow()
    else if (el.value && !observer) watchVisible()
  },
)

onMounted(() => {
  visible = false
  watchVisible()
})

onBeforeUnmount(() => {
  token += 1
  observer?.disconnect()
  observer = null
  releaseCurrent()
})
</script>

<template>
  <img
    ref="el"
    :src="real || undefined"
    :alt="alt"
    loading="lazy"
    decoding="async"
    referrerpolicy="no-referrer"
    :class="real ? (loaded ? 'opacity-100' : 'opacity-0') : 'opacity-0'"
    @load="onLoad"
    @error="onError"
  />
</template>
