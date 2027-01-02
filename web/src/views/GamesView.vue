<script setup lang="ts">
import PageHeading from '@/components/PageHeading.vue'
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { Maximize2, Minimize2, Search, X } from 'lucide-vue-next'
import MediaCard from '@/components/MediaCard.vue'
import { repositoryUrls } from '@/features/games/moeRom'
import { loadSiteConfig } from '@/lib/siteConfig'
import snapshot from '@/features/games/games.json'

interface Game {
  name: string
  id: string
  cover: string
  manifest?: string
  tag?: string
  /** 简短说明，games.json 里没写就不显示 */
  desc?: string
}

const trusted = (id: string) => snapshot.games.find(g => g.id === id)
// 受信任的游戏入口使用与校验清单一致的版本，避开镜像中旧的 main 缓存。
function gameUrls(path: string) {
  return repositoryUrls(path).map(url => url
    .replace('/gh/KonoLLo/MoeROM@main/', '/gh/KonoLLo/MoeROM@8c3823f/')
    .replace('https://raw.githubusercontent.com/KonoLLo/MoeROM/main/', 'https://raw.githubusercontent.com/KonoLLo/MoeROM/8c3823fc6ffd5dc40260e95ef6c57cfa839df737/'))
}
const isolated = ref('')
const failure = ref(false)
let launch: AbortController | undefined

async function fromRepository<T>(path: string, signal: AbortSignal, read: (response: Response) => Promise<T>) {
  for (const url of repositoryUrls(path)) {
    const ctrl = new AbortController()
    const stop = () => ctrl.abort()
    signal.throwIfAborted()
    signal.addEventListener('abort', stop, { once:true })
    const timer = setTimeout(stop, 5000)
    try {
      const res = await fetch(url, { signal:ctrl.signal, credentials:'omit' })
      if (res.ok) return await read(res)
    } catch { signal.throwIfAborted() }
    finally {
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
    }
  }
  throw Error('游戏仓库暂不可用')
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
  launch?.abort()
  isolated.value = ''
  failure.value = false
  active.value = null
  expanded.value = false
}

async function start(game: Game) {
  active.value = game
  await nextTick()
  player.value?.showModal()
  if (trusted(game.id)) return
  const { signal } = launch = new AbortController()
  try {
    const html = await fromRepository('games/' + game.id + '/index.html', signal, async response => {
      const text = await response.text()
      if (!/<html[\s>]/i.test(text)) throw Error('无效的游戏文件')
      return text
    })
    if (!signal.aborted) isolated.value = html
  } catch { if (!signal.aborted) failure.value = true }
}

const filtered = computed(() => {
  const kw = q.value.trim().toLowerCase()
  return kw ? games.value.filter((g) => g.name.toLowerCase().includes(kw)) : games.value
})

const bootCtrl = new AbortController()

onMounted(async () => {
  try {
    await loadSiteConfig()
    games.value = await fromRepository('games/index.json', bootCtrl.signal, async res => {
      const { games: list } = await res.json()
      if (!Array.isArray(list) || !list.length || list.some(g => !g || typeof g.id !== 'string' ||
        !/^[a-z0-9-]{1,64}$/.test(g.id) || typeof g.name !== 'string')) throw Error('无效的游戏清单')
      return list.map(g => trusted(g.id) ?? {
        id:g.id, name:g.name, tag:String(g.tag || ''), desc:String(g.desc || ''), cover:'games/' + g.id + '/cover.webp',
      })
    })
  } catch {
    if (!bootCtrl.signal.aborted) games.value = snapshot.games
  } finally {
    if (!bootCtrl.signal.aborted) loading.value = false
  }
})
onBeforeUnmount(() => { bootCtrl.abort(); launch?.abort() })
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
        :key="g.id"
        class="game-tile"
        :title="g.name"
        :cover="repositoryUrls(g.cover)[0]"
        :fallback-covers="repositoryUrls(g.cover)"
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
        <div ref="stage" class="game-stage" :class="{ expanded, pinball: active.id === 'pinball' }">
          <iframe
            v-if="trusted(active.id)"
            :data-bases="JSON.stringify(gameUrls('games/' + active.id + '/'))"
            :src="'/play/games/' + (active.id === 'pinball' ? 'pinball-3d' : active.id) + '.html'"
            :data-manifests="active.manifest && JSON.stringify(gameUrls(active.manifest))"
            :title="active.name"
            class="block size-full border-0"
            :allow="framePermissions"
          ></iframe>
          <iframe v-else-if="isolated" sandbox="allow-scripts" referrerpolicy="no-referrer"
            :srcdoc="isolated" :title="active.name" class="block size-full border-0"></iframe>
          <div v-else class="grid h-full place-items-center text-white">{{ failure ? '游戏加载失败，请关闭后重试' : '正在加载游戏…' }}</div>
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
