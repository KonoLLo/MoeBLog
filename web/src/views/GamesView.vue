<script setup lang="ts">
import PageHeading from '@/components/PageHeading.vue'
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { Maximize2, Minimize2, Search, X } from 'lucide-vue-next'
import MediaCard from '@/components/MediaCard.vue'
import { publicAssetUrl, publicAssetUrls } from '@/lib/assets'

interface Game {
  name: string
  cover?: string
  manifest?: string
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
const stage = ref<HTMLElement>()
const expanded = ref(false)
// 由外层按钮控制全屏，防止移动版游戏启动时自行占满屏幕、遮住退出按钮。
const framePermissions = computed(() => active.value?.manifest ? "fullscreen 'none'" : 'fullscreen')

async function toggleFullscreen() {
  if (document.fullscreenElement) {
    await document.exitFullscreen()
  } else if (expanded.value) {
    expanded.value = false
  } else {
    try { await stage.value?.requestFullscreen() }
    catch { expanded.value = true }
  }
  stage.value?.querySelector('iframe')?.focus()
}

function closeGame() {
  active.value = null
  expanded.value = false
}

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

    <div v-if="loading" class="game-grid">
      <div class="skel aspect-video"></div>
    </div>

    <div v-else-if="!filtered.length" class="card empty">
      {{ games.length ? '没有匹配的游戏' : '还没有游戏' }}
      <RouterLink v-if="!games.length" to="/gba/" class="btn btn-soft btn-sm">打开模拟器</RouterLink>
      <button v-else class="btn btn-soft btn-sm" @click="q = ''">清空搜索</button>
    </div>

    <div v-else class="stagger game-grid">
      <MediaCard
        v-for="g in filtered"
        :key="g.file"
        class="game-tile"
        :title="g.name"
        :cover="g.cover && publicAssetUrl(g.cover)"
        :fallback-covers="g.cover ? publicAssetUrls(g.cover) : []"
        :tag="g.tag"
        :sub="g.desc"
        action="开始"
        @click="start(g)"
      />
    </div>

    <!-- 原生对话框位于导航栏上方，关闭时销毁游戏并归还焦点。 -->
    <dialog
      ref="player"
      class="game-screen"
      :aria-label="active?.name"
      @close="closeGame"
      @cancel="active?.manifest && $event.preventDefault()"
    >
      <template v-if="active">
        <div class="game-bar">
          <b class="flex-1 truncate">{{ active.name }}</b>
          <button class="btn btn-soft" @click="toggleFullscreen"><Maximize2 class="size-4" />全屏</button>
          <button class="btn btn-soft" @click="player?.close()"><X class="size-4" />关闭</button>
        </div>
        <div ref="stage" class="game-stage" :class="{ expanded, pinball: active.file === 'pinball-3d.html' }">
          <iframe
            :src="'/play/games/' + encodeURIComponent(active.file)"
            :data-manifests="active.manifest && JSON.stringify(publicAssetUrls(active.manifest))"
            :title="active.name"
            class="block size-full border-0"
            :allow="framePermissions"
          ></iframe>
          <button class="exit-full" aria-label="退出全屏" @click="toggleFullscreen"><Minimize2 :size="18" /></button>
        </div>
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
.game-stage { position: relative; flex: 1; min-height: 0; background: #151413; }
.game-stage.expanded { position: absolute; inset: 0; }
.exit-full { display: none; }
.game-stage:is(:fullscreen, .expanded) .exit-full {
  display: grid; place-items: center; position: absolute; top: env(safe-area-inset-top, 0px);
  left: 23%; width: 44px; height: 44px; background: #1118; border-radius: 0 0 12px 12px; color: white;
}
@media (pointer: coarse) {
  .game-stage:is(:fullscreen, .expanded) .exit-full { left: 11%; }
}
.game-stage.pinball:is(:fullscreen, .expanded) {
  background: #080e24;
  padding-top: calc(44px + env(safe-area-inset-top, 0px));
}
.game-stage.pinball:is(:fullscreen, .expanded) .exit-full {
  left: auto;
  right: max(8px, env(safe-area-inset-right));
}
.paper-page .game-tile { min-width: 0; padding: 9px 9px 13px; border: 1px solid var(--line); border-radius: var(--radius-panel); background: var(--surface); box-shadow: var(--sh-card); }
.game-tile:hover { border-color: var(--primary-line); color: var(--primary); }
.game-grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(min(100%,340px),1fr)); gap:20px; }
.game-tile :deep(.mcover) { width: 100%; aspect-ratio:16/9; border-radius: 10px; box-shadow: none; }
.game-tile :deep(.mname) { min-height:0; height:auto; font-size: 18px; font-weight: 700; }
.game-tile :deep(.mname + div) { font-size:13px; }
.game-tile :deep(.tag) { color: var(--primary-deep); background: var(--primary-soft); border-radius: 6px; }
.game-tile :deep(.nopic) { background: linear-gradient(145deg,var(--primary-soft),var(--surface-2)); }
.game-tile :deep(.mcover + div) { max-width: 100%; }
</style>
