<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { Search, X } from 'lucide-vue-next'
import MediaCard from '@/components/MediaCard.vue'

interface Game {
  name: string
  cover?: string
  tag?: string
  /** 简短说明，games.json 里没写就不显示 */
  desc?: string
  file: string
}

const games = ref<Game[]>([])
const q = ref('')
const loading = ref(true)
const active = ref<Game | null>(null)

const filtered = computed(() => {
  const kw = q.value.trim().toLowerCase()
  return kw ? games.value.filter((g) => g.name.toLowerCase().includes(kw)) : games.value
})

const bootCtrl = new AbortController()

onMounted(async () => {
  try {
    const res = await fetch('/play/games.json', { signal: bootCtrl.signal })
    const d = await res.json()
    if (bootCtrl.signal.aborted) return
    games.value = Array.isArray(d) ? d : d.games || []
  } catch {
    if (bootCtrl.signal.aborted) return
    games.value = []
  } finally {
    if (!bootCtrl.signal.aborted) loading.value = false
  }
})
onBeforeUnmount(() => bootCtrl.abort())
</script>

<template>
  <div class="space-y-5">
    <section class="card head p-6">
      <div class="flex flex-wrap items-center gap-3">
        <div class="min-w-0 flex-1">
          <h1 class="text-[length:var(--type-large-title)] font-bold leading-tight tracking-tight">小游戏</h1>
          <p class="mt-1 text-[13.5px] text-dim">
            单文件网页游戏，点开就能玩，不需要后端，不消耗任何请求额度。
          </p>
        </div>
        <span class="chip">{{ filtered.length }} 款</span>
      </div>

      <div class="relative mt-4">
        <Search class="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-faint" />
        <input v-model="q" class="inp !pl-10" placeholder="搜索游戏…" />
      </div>
    </section>

    <div v-if="loading" class="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-6">
      <div v-for="i in 6" :key="i" class="skel aspect-square"></div>
    </div>

    <div v-else-if="!filtered.length" class="card empty">
      {{ games.length ? '没有匹配的游戏' : '还没有游戏' }}
      <RouterLink v-if="!games.length" to="/gba/" class="btn btn-soft btn-sm">打开模拟器</RouterLink>
      <button v-else class="btn btn-soft btn-sm" @click="q = ''">清空搜索</button>
    </div>

    <div v-else class="stagger grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-4 lg:grid-cols-6">
      <MediaCard
        v-for="g in filtered"
        :key="g.file"
        :title="g.name"
        :cover="g.cover"
        :tag="g.tag"
        :sub="g.desc"
        square
        action="开始"
        @click="active = g"
      />
    </div>

    <!-- 游戏浮层 -->
    <Transition name="pop">
      <div v-if="active" class="fixed inset-0 z-[90] flex flex-col bg-black/85 backdrop-blur-sm">
        <div class="flex items-center gap-3 border-b border-white/10 px-5 py-3">
          <b class="flex-1 truncate text-[15px] text-white">{{ active.name }}</b>
          <button class="btn btn-sm" @click="active = null"><X class="size-4" />关闭</button>
        </div>
        <iframe
          :src="'/play/games/' + encodeURIComponent(active.file)"
          class="flex-1 border-0 bg-black"
          allowfullscreen
        ></iframe>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
/* 游戏页比普通博客页稍微活泼一点：只在标题区加两团很淡的光，不加动效 */
.head {
  position: relative;
  overflow: hidden;
  background:
    radial-gradient(60% 120% at 100% 0%, color-mix(in oklch, var(--accent) 22%, transparent), transparent 60%),
    radial-gradient(50% 110% at 0% 100%, color-mix(in oklch, var(--primary) 18%, transparent), transparent 60%),
    var(--surface);
}
</style>
