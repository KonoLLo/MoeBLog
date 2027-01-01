<script setup lang="ts">
import PageHeading from '@/components/PageHeading.vue'
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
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
const player = ref<HTMLDialogElement>()

async function start(game: Game) {
  active.value = game
  await nextTick()
  player.value?.showModal()
}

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
  <div class="paper-page space-y-5">
    <section class="paper-header">
      <PageHeading section="games" :note="filtered.length + ' 款游戏'" />
      <div class="paper-search mt-4">
        <Search class="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-faint" />
        <input v-model="q" class="inp !pl-10" aria-label="搜索游戏" placeholder="搜索游戏…" />
        <button v-if="q" type="button" class="ico" aria-label="清空搜索" @click="q = ''"><X class="size-4" /></button>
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
        class="game-tile"
        :title="g.name"
        :cover="g.cover"
        :tag="g.tag"
        :sub="g.desc"
        square
        action="开始"
        @click="start(g)"
      />
    </div>

    <!-- 原生对话框位于导航栏上方，关闭时销毁游戏并归还焦点。 -->
    <dialog ref="player" class="game-screen" :aria-label="active?.name" @close="active = null">
      <template v-if="active">
        <div class="game-bar">
          <b class="flex-1 truncate">{{ active.name }}</b>
          <button class="btn btn-soft" @click="player?.close()"><X class="size-4" />关闭</button>
        </div>
        <iframe
          :src="'/play/games/' + encodeURIComponent(active.file)"
          :title="active.name"
          class="min-h-0 w-full flex-1 border-0 bg-black"
          allowfullscreen
        ></iframe>
      </template>
    </dialog>
  </div>
</template>

<style scoped>
:global(html:has(.game-screen[open])) { overflow: hidden; }
.game-screen[open] {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  max-width: none;
  max-height: none;
  margin: 0;
  padding: 0;
  border: none;
  background: var(--surface);
  color: var(--text);
}
.game-bar {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: calc(env(safe-area-inset-top, 0px) + 8px) max(16px, env(safe-area-inset-right)) 8px max(16px, env(safe-area-inset-left));
}
.paper-page .game-tile { min-width: 0; padding: 9px 9px 13px; border: 1px solid var(--line); border-radius: var(--radius-panel); background: var(--surface); box-shadow: var(--sh-card); }
.game-tile:hover { border-color: var(--primary-line); color: var(--primary); }
.game-tile :deep(.mcover) { width: 100%; border-radius: 10px; box-shadow: none; }
.game-tile :deep(.mname) { font-size: 16px; font-weight: 700; }
.game-tile :deep(.tag) { color: var(--primary-deep); background: var(--primary-soft); border-radius: 6px; }
.game-tile :deep(.nopic) { background: linear-gradient(145deg,var(--primary-soft),var(--surface-2)); }
.game-tile :deep(.mcover + div) { max-width: 100%; }
</style>
