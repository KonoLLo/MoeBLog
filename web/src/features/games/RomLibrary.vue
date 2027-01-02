<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { ChevronRight, Gamepad2, Search, X } from 'lucide-vue-next'
import PageNav from '@/components/PageNav.vue'
import { publicAssetUrls } from '@/lib/assets'
import { fetchLibrary, repositoryUrls } from './moeRom'
import { platforms, readLibrary, romPath, type Platform, type Game } from './platforms'

const props = defineProps<{ system?: Platform }>()
const emit = defineEmits<{ select: [platform: Platform]; play: [game: Game] }>()
const local = readLibrary()
const library = shallowRef<Game[]>(local)
const fetching = ref(false)
const unavailable = ref(false)
const controller = new AbortController()
async function loadGames() {
  fetching.value = true
  unavailable.value = false
  try {
    const games = await fetchLibrary(controller.signal)
    const paths = new Set(local.map(game => game.path))
    library.value = local.concat(games.filter(g => !paths.has(g.path)))
  } catch {
    unavailable.value = true
  } finally {
    fetching.value = false
  }
}
onMounted(loadGames)
onBeforeUnmount(() => controller.abort())
const counts = computed(() => {
  const result = new Map<Platform,number>()
  for (const game of library.value) result.set(game.system, (result.get(game.system) || 0) + 1)
  return result
})
const query = ref('')
const filter = computed(() => query.value.trim().toLowerCase())
const matches = computed(() => library.value.filter(game => game.system === props.system &&
  [game.title,game.file,game.edition,game.desc,...(game.remote?.aliases || [])].join(' ').toLowerCase().includes(filter.value)))
const container = ref<HTMLElement>()
const columns = ref(2)
const page = ref(1)
const size = computed(() => columns.value * 3)
const pages = computed(() => Math.ceil(matches.value.length / size.value))
const visible = computed(() => matches.value.slice((page.value - 1) * size.value, page.value * size.value))
let observer: ResizeObserver
onMounted(() => {
  observer = new ResizeObserver(([entry]) => {
    const w = entry.contentRect.width
    if (w) columns.value = w >= 1160 ? 6 : w >= 940 ? 5 : w >= 720 ? 4 : w >= 500 ? 3 : 2
  })
  observer.observe(container.value!)
})
onBeforeUnmount(() => observer.disconnect())
watch(size, (n, old) => { page.value = Math.floor(((page.value - 1) * old) / n) + 1 })
watch(() => props.system, () => { query.value = ''; page.value = 1 })
watch(query, () => { page.value = 1 })
function turn(n: number) {
  page.value = n
  container.value?.scrollIntoView({ block:'start' })
}
function covers(game: Game) {
  if (game.remote && game.cover) return repositoryUrls(game.cover)
  return game.cover ? publicAssetUrls(romPath(game.cover)) : repositoryUrls(game.system.cover)
}
function coverError(event: Event, urls: string[]) {
  const el = event.target as HTMLImageElement
  const index = urls.indexOf(el.getAttribute('src') || '')
  const fallback = index >= 0 ? urls[index + 1] : undefined
  if (fallback) {
    el.src = fallback
  } else el.hidden = true
}
</script>

<template>
  <section ref="container" class="library" :aria-label="system ? '游戏库' : '选择模拟器'">
    <p v-if="fetching" role="status" class="mb-3 text-sm">正在读取游戏库…</p>
    <p v-else-if="unavailable" class="mb-3 text-sm" role="alert">
      暂时无法读取 MoeROM，仍可选择本地文件。
      <button class="btn btn-soft" @click="loadGames">重试</button>
    </p>
    <div v-if="!system" class="platforms">
      <button v-for="p in platforms" :key="p.id" class="tile console" @click="emit('select', p)">
        <span class="art">
          <Gamepad2 :size="38" aria-hidden="true" />
          <img :src="repositoryUrls(p.cover)[0]" alt="" @error="coverError($event, repositoryUrls(p.cover))" />
        </span>
        <span class="console-title">
          <b>{{ p.label }}</b>
          <span v-if="counts.has(p)" class="badge">{{ counts.get(p) }} 款</span>
          <ChevronRight :size="18" class="ml-auto text-dim" aria-hidden="true" />
        </span>
        <small><span v-for="part in p.description.split('，')" :key="part">{{ part }}</span></small>
      </button>
    </div>
    <template v-else>
      <div class="filters">
        <p class="count">{{ matches.length }} 款游戏</p>
        <div class="paper-search">
          <Search class="pointer-events-none absolute left-4 size-4 text-dim" />
          <input v-model="query" class="inp !pl-10" placeholder="搜索游戏…" aria-label="搜索游戏" />
          <button v-if="query" class="ico" aria-label="清空搜索" @click="query = ''"><X :size="16" /></button>
        </div>
      </div>
      <div class="games" :style="{ gridTemplateColumns: 'repeat(' + columns + ',minmax(0,1fr))' }">
        <button v-for="game in visible" :key="game.path" class="tile game" :title="game.file" @click="emit('play', game)">
          <span class="art">
            <Gamepad2 :size="38" aria-hidden="true" />
            <img :src="covers(game)[0]" alt="" loading="lazy"
              @error="coverError($event, covers(game))" />
          </span>
          <b class="truncate">{{ game.title }}</b>
          <small v-if="game.edition" class="line-clamp-2">{{ game.edition }}</small>
          <small v-if="game.desc" class="line-clamp-2">{{ game.desc }}</small>
        </button>
      </div>
      <PageNav v-if="pages > 1" :page="page" :pages="pages" jumpable @change="turn" />
    </template>
    <div v-if="system && !fetching && !unavailable && !matches.length" class="card empty">
      <template v-if="!query">
        <Gamepad2 class="mb-2 text-dim" :size="32" />
        游戏库暂无游戏
        <label class="btn btn-soft mt-3 cursor-pointer" for="rom-file">选择本地游戏</label>
      </template>
      <template v-else>没有匹配的游戏</template>
    </div>
  </section>
</template>

<style scoped>
.library { scroll-margin-top:90px }
.filters { display:flex; align-items:center; justify-content:space-between; gap:12px; margin-bottom:18px; flex-wrap:wrap }
.count { color:var(--dim); font-size:14px }
.paper-search { width:min(100%,340px) }
.platforms,.games { display:grid; gap:16px }
.platforms { grid-template-columns:repeat(3,minmax(0,1fr)); gap:clamp(8px,1.5vw,20px) }
.tile { border-radius:var(--radius-panel); border:1px solid var(--line); box-shadow:var(--sh-card); background:var(--surface); text-align:left; min-width:0; transition:border-color .2s,color .2s }
.console { display:flex; flex-direction:column; padding:clamp(8px,1vw,12px); padding-bottom:15px }
.console .art { aspect-ratio:3/2 }
.console-title { display:flex; align-items:center; gap:10px; width:100%; margin-top:10px; padding-inline:4px }
.console-title b { font-size:20px }
.badge { padding:3px 8px; border-radius:8px; white-space:nowrap; color:var(--primary-deep); background:var(--primary-soft); font-size:13px }
.tile b { display:block; font-size:17px; font-weight:750 }
.tile small { color:var(--dim); font-size:13px; line-height:1.55; margin-top:3px }
.console small { font-size:15px; padding-inline:4px }
.console small span { display:inline-block }
@media (width > 640px) {
  .console small span + span::before { content:'，' }
}
.game { display:flex; flex-direction:column; padding:9px 9px 13px }
.art { display:grid; place-items:center; position:relative; aspect-ratio:4/3; width:100%; background:var(--primary-soft); color:var(--primary-deep); border-radius:10px; overflow:hidden }
.art img { position:absolute; inset:0; width:100%; height:100%; object-fit:cover }
.game .art img { object-fit:contain; background:#151820 }
.art img[hidden] { display:none }
.game b,.game small { width:100%; padding-inline:3px }
.game b { margin-top:9px }
@media (hover:hover) { .tile:hover { border-color:var(--primary); color:var(--primary-deep) } }
@media(max-width:640px) {
  .games { gap:10px }
  .console { padding:4px 4px 10px; align-items:center; text-align:center; border-radius:12px }
  .console .art { border-radius:8px }
  .console-title { margin-top:7px; justify-content:center }
  .console-title svg,.badge { display:none }
  .console small { padding:0 }
  .console small span { display:block }
  .tile b { font-size:15px }
  .tile small { font-size:12px }
  .game { padding:6px 6px 10px }
  .paper-search { flex:1 1 160px; width:100% }
}
</style>
