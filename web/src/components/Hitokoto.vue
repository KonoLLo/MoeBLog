<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { RefreshCw } from 'lucide-vue-next'
import { whenPageLoaded } from '@/lib/postLoad'
import { useSiteConfig } from '@/lib/siteConfig'

const cfg = useSiteConfig()

const text = ref('加载中...')
const from = ref('')
const loading = ref(false)

/** 一言接口字段名不统一，逐个兜；缓存一份到 sessionStorage，翻页面不用重新等 */
interface HK {
  hitokoto?: string
  content?: string
  sentence?: string
  text?: string
  from?: string
  author?: string
  source?: string
  from_who?: string
}

const API = 'https://v1.hitokoto.cn/'

function cacheKey(api: string) {
  return 'hitokoto_cache_' + encodeURIComponent(api)
}

function apply(d: { content: string; author: string }) {
  text.value = d.content
  from.value = d.author || ''
  loading.value = false
}

async function pull(api: string) {
  const fbText = cfg.value.hitokoto_fallback_text || '世界很大，开心第一。'
  const fbFrom = cfg.value.hitokoto_fallback_source || ''
  try {
    const res = await fetch(api, { signal: AbortSignal.timeout(5000) })
    if (!res.ok) throw new Error('接口不可用')
    const type = res.headers.get('content-type') || ''
    if (type.includes('application/json')) {
      const d = (await res.json()) as HK
      return {
        content: d.hitokoto || d.content || d.sentence || d.text || '',
        author: d.from || d.author || d.source || d.from_who || '',
      }
    }
    return { content: (await res.text()).trim(), author: '' }
  } catch {
    return { content: fbText, author: fbFrom }
  }
}

async function refresh() {
  if (loading.value) return
  const api = cfg.value.hitokoto_api || API
  loading.value = true
  const d = await pull(api)
  try {
    sessionStorage.setItem(cacheKey(api), JSON.stringify(d))
  } catch {
    // 隐私模式下写不进缓存，不影响显示
  }
  apply(d)
}

let unmounted = false
onMounted(() => {
  const api = cfg.value.hitokoto_api || API
  let hit: { content: string; author: string } | null = null
  try {
    const raw = sessionStorage.getItem(cacheKey(api))
    if (raw) hit = JSON.parse(raw)
  } catch {
    hit = null
  }
  if (hit && hit.content) {
    apply(hit)
    return
  }
  void whenPageLoaded().then(() => {
    if (unmounted || loading.value || text.value !== '加载中...') return
    void refresh()
  })
})
onBeforeUnmount(() => {
  unmounted = true
})
</script>

<template>
  <section class="card card-soft pb-4">
    <h2 class="h-side">一言</h2>
    <div class="px-2.5">
      <div class="hk px-3" :class="{ 'is-loading': loading }">
        <div class="hk-row">
          <p class="hk-text">{{ text }}</p>
          <button class="hk-refresh" type="button" title="换一句" :disabled="loading" @click="refresh">
            <RefreshCw class="size-[15px]" :stroke-width="2.4" :class="{ spinning: loading }" />
          </button>
        </div>
        <div v-if="from" class="hk-author-row">
          <span class="hk-author">{{ from }}</span>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.hk {
  max-width: 100%;
  line-height: 1.6;
}
.hk-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}
.hk-text {
  font-family: var(--font-hand);
  font-weight: 500;
  flex: 1;
  min-width: 0;
  margin: 0;
  font-size: 16px;
  word-break: break-word;
  color: var(--color-text);
  transition: opacity 0.3s;
}
.hk.is-loading .hk-text {
  opacity: 0.5;
}

/* 刷新钮贴在第一行右上角，转一圈表示换了句 */
.hk-refresh {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  margin-top: 1px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--color-text);
  cursor: pointer;
  transition:
    color 0.2s,
    background 0.2s,
    opacity 0.2s;
  opacity: 0.4;
}
.hk-refresh:hover {
  opacity: 0.7;
  background: color-mix(in oklch, var(--color-text-subtle) 12%, transparent);
}
.hk-refresh:active {
  transform: scale(0.9);
}
.hk-refresh .spinning {
  animation: hk-turn 0.6s linear infinite;
}
@keyframes hk-turn {
  to {
    transform: rotate(360deg);
  }
}

.hk-author-row {
  margin-top: 6px;
}
.hk-author {
  display: block;
  font-size: 12px;
  text-align: right;
  color: var(--dim);
}
.hk-author::before {
  content: '—— ';
}
</style>
