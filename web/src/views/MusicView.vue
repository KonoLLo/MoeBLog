<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { ArrowLeft, Heart, ListPlus, Loader2, Music, Play, Settings2 } from 'lucide-vue-next'
import { toast } from '@/lib/toast'
import { loadSiteConfig } from '@/lib/siteConfig'
import BrowseHero from '@/components/BrowseHero.vue'
import SelectMenu from '@/components/SelectMenu.vue'
import MediaRow from '@/components/MediaRow.vue'
import MediaCard from '@/components/MediaCard.vue'
import MediaGrid from '@/components/MediaGrid.vue'
import { createDiscovery } from '@/music/discovery'
import SearchBar from '@/components/SearchBar.vue'
import { listeningCharts } from '../../../src/modules/musicCatalog'
import { catalog, call } from '@/music/client'
import { identity, songs, mergeTracks, mediaUrl, type Song } from '@/music/tracks'
import {
  enqueue,
  favorite,
  favorites,
  history,
  applyMusicSettings,
  current,
  playing,
  active,
  toggle,
  fmt,
} from '@/music/player'

const tabs = ['推荐', '榜单', '听书', '收藏', '最近', '音源']
const tab = ref('推荐')
const query = ref('')
const source = ref('kw')
const results = ref<Song[]>([])
const tiles = ref<any[]>([])
const pending = ref(0)
const error = ref('')
const title = ref('')
const retryHint = ref('')
const detail = ref(false)
const status = ref<Record<string, string>>({})
const playlists = ref<{ name: string; songs: Song[] }[]>([])
const chosen = ref(-1)
const editing = ref<Song>()
const newName = ref('')
const picker = ref<HTMLDialogElement>()
try {
  const saved = JSON.parse(localStorage.getItem('music.playlists') || '[]')
  if (Array.isArray(saved))
    playlists.value = saved.filter((x) => typeof x?.name === 'string' && Array.isArray(x.songs))
} catch {}
function pick(song: Song) {
  editing.value = song
  newName.value = ''
  picker.value?.showModal()
}
function removeEmptyList() {
  playlists.value.splice(chosen.value, 1)
  chosen.value = -1
  saveLists()
}
function saveLists() {
  try {
    localStorage.setItem('music.playlists', JSON.stringify(playlists.value))
  } catch {
    toast('存储空间不足，歌单未保存', 'err')
  }
}
function updateList(i: number) {
  const song = editing.value
  if (!song) return
  if (i < 0) {
    const name = newName.value.trim()
    if (!name) return
    i = playlists.value.findIndex((p) => p.name === name)
    if (i < 0) i = playlists.value.push({ name, songs: [] }) - 1
  }
  const tracks = playlists.value[i].songs
  const j = tracks.findIndex((x) => identity(x) === identity(song))
  if (j >= 0 && newName.value.trim()) return toast('歌单中已有这首歌', 'info')
  if (j >= 0) tracks.splice(j, 1)
  else tracks.unshift(song)
  saveLists()
  picker.value?.close()
  toast(j >= 0 ? '已从歌单移除' : '已加入歌单', 'ok')
}
const rows = computed(() =>
  detail.value
    ? results.value
    : tab.value === '收藏'
      ? (playlists.value[chosen.value]?.songs ?? favorites.value)
      : tab.value === '最近'
        ? history.value
        : results.value,
)
const likes = computed(() => new Set(favorites.value.map(identity)))
let seq = 0
const artist = (id: string) => catalog.find((p) => p.id === id)?.name
const same = (song: Song) => active.value && current.value && identity(current.value) === identity(song)
const play = (i: number) => (same(rows.value[i]) ? toggle() : enqueue(rows.value, i))
let customized = false
const enabled = ref(catalog.map((p) => p.id))
try {
  const saved = JSON.parse(localStorage.getItem('music.enabled') || 'null')
  if (Array.isArray(saved)) {
    customized = true
    enabled.value = enabled.value.filter((id) => saved.includes(id))
  }
} catch {}
const options = computed(() => catalog.filter((p) => p.id !== 'kwting' && enabled.value.includes(p.id)))
function change(id: string) {
  customized = true
  enabled.value = enabled.value.includes(id) ? enabled.value.filter((x) => x !== id) : [...enabled.value, id]
  try {
    localStorage.setItem('music.enabled', JSON.stringify(enabled.value))
  } catch {}
  if (!enabled.value.includes(source.value)) source.value = options.value[0]?.id || 'all'
}
const discovery = createDiscovery(call)
const expanded = ref('')
const groups = computed(() => {
  const map = new Map<string, any[]>()
  for (const tile of tiles.value) {
    const id = tile.provider || 'kwting'
    if (!map.has(id)) map.set(id, [])
    map.get(id)!.push(tile)
  }
  return Array.from(map, ([id, items]) => ({
    id,
    items,
    label:
      id === 'kwting' ? '听书专辑' : artist(id) + ' · ' + (tab.value === '推荐' ? '推荐歌单' : '热门榜单'),
  }))
})
const menuOptions = computed(() => [
  { value: 'all', label: '全部音源' },
  ...options.value.map((p) => ({ value: p.id, label: p.name })),
])
function switchProvider(value: string | number) {
  if (value === source.value) return
  source.value = String(value)
  if (tab.value === '推荐' || tab.value === '榜单') void open(tab.value)
  else if (tab.value === '搜索') {
    if (query.value.trim()) void search()
    else void open('推荐')
  }
}
function reset() {
  expanded.value = ''
  seq++
  pending.value = 0
  retryHint.value = error.value = title.value = ''
  detail.value = false
  results.value = []
  tiles.value = []
  return seq
}
const chart = ref(listeningCharts[0])
const charts = new Map<string, { expires: number; items: any[] }>()
const browsingCharts = computed(() => tab.value === '听书' && !title.value && !detail.value)

function returnToChart() {
  query.value = ''
  void loadChart(chart.value)
}
async function loadChart(next: (typeof listeningCharts)[number]) {
  const n = reset()
  chart.value = next
  if (!enabled.value.includes('kwting')) {
    error.value = '请在音源中启用酷我听书'
    return
  }
  const cached = charts.get(next.id)
  if (cached && cached.expires > Date.now()) {
    tiles.value = cached.items
    return
  }
  pending.value = 1
  try {
    const res = await call('kwting', 'getRecommendSheetsByTag', next, 1)
    if (n !== seq) return
    const items = res.data.filter((x: any) => x?.albumId && x.title).slice(0, 20)
    if (!items.length) throw Error()
    charts.set(next.id, { items, expires: Date.now() + 10 * 60_000 })
    tiles.value = items
  } catch {
    if (n === seq) error.value = '听书榜单暂时无法加载，仍可搜索书名或主播'
  } finally {
    if (n === seq) pending.value = 0
  }
}
async function open(name: string) {
  tab.value = name
  if (name === '听书') {
    query.value = ''
    return loadChart(listeningCharts[0])
  }
  const n = reset()
  if (!['推荐', '榜单'].includes(name)) return
  const ids = options.value.filter((p) => source.value === 'all' || p.id === source.value).map((p) => p.id)
  if (!ids.length) {
    error.value = '请先在音源中启用音乐插件'
    return
  }
  pending.value = ids.length
  let index = 0
  const missing: string[] = []
  async function task() {
    while (n === seq && index < ids.length) {
      const id = ids[index++]
      try {
        const list = await discovery.load(id, name === '榜单')
        if (n !== seq) return
        if (!list.length) throw Error()
        tiles.value.push(...list)
      } catch {
        missing.push(artist(id) || id)
      } finally {
        if (n === seq) pending.value--
      }
    }
  }
  await Promise.all([task(), task()])
  if (n !== seq || !missing.length) return
  const message = missing.join('、') + '的' + name + '暂时不可用'
  if (tiles.value.length) retryHint.value = message
  else error.value = message + '，请重试或切换音源'
}
async function search() {
  const q = query.value.trim()
  if (!q) return
  const book = tab.value === '听书'
  const n = reset()
  tab.value = book ? '听书' : '搜索'
  title.value = q
  const ids = book
    ? ['kwting']
    : options.value.filter((p) => source.value === 'all' || p.id === source.value).map((p) => p.id)
  if (!ids.length || (book && !enabled.value.includes('kwting'))) {
    error.value = '请先在音源中启用对应插件'
    return
  }
  pending.value = ids.length
  const all: Song[] = []
  let failed = 0
  let index = 0
  async function task() {
    while (index < ids.length && n === seq) {
      const id = ids[index++]
      try {
        const data = await call(id, 'search', q, 1, book ? 'album' : 'music')
        if (n !== seq) return
        if (book) tiles.value = data.data || []
        else {
          all.push(...songs(id, data.data || []))
          results.value = mergeTracks(all).sort(
            (a, b) =>
              Number(b.name === q) - Number(a.name === q) ||
              (b.entries?.length || 0) - (a.entries?.length || 0),
          )
        }
        status.value[id] = '搜索正常'
      } catch {
        failed++
        status.value[id] = '暂不可用'
      } finally {
        if (n === seq) pending.value--
      }
    }
  }
  await Promise.all([task(), task()])
  if (n === seq && failed && failed < ids.length) retryHint.value = failed + ' 个音源未返回，已显示其余结果'
  if (n === seq && !tiles.value.length && !results.value.length)
    error.value = failed === ids.length ? '音源暂时无法连接，请更换音源' : '没有搜到，试试其他关键词'
}
let selected: any
let page = 0
const more = ref(false)
async function select(item: any, append = false) {
  selected = item
  if (!append) {
    page = 0
    results.value = []
    more.value = false
    detail.value = true
  }
  const n = ++seq
  pending.value = 1
  error.value = ''
  const book = tab.value === '听书',
    id = book ? 'kwting' : item.provider
  try {
    const res = book
      ? await call(id, 'getAlbumInfo', item, page + 1)
      : await discovery.detail(item, tab.value === '榜单', page + 1)
    if (n !== seq) return
    const tracks = songs(id, res.musicList || res.data || [])
    const seen = new Set(results.value.map(identity))
    const fresh = tracks.filter((s) => !seen.has(identity(s)))
    results.value.push(...fresh)
    more.value = !!fresh.length && res.isEnd === false
    page++
    if (!results.value.length) error.value = '暂无内容'
  } catch {
    if (n === seq) error.value = '列表加载失败，请稍后重试'
  } finally {
    if (n === seq) pending.value = 0
  }
}
function back() {
  ++seq
  pending.value = 0
  detail.value = false
  results.value = []
  error.value = ''
}
async function test(id: string) {
  status.value[id] = '检测中'
  try {
    const r = await call(
      id,
      'search',
      id === 'kwting' ? '三国演义' : '晴天',
      1,
      id === 'kwting' ? 'album' : 'music',
    )
    status.value[id] = r?.data?.length ? '搜索正常' : '未返回结果'
  } catch (e) {
    status.value[id] = e instanceof Error ? e.message : '暂不可用'
  }
}
onMounted(async () => {
  const cfg = await loadSiteConfig().catch(() => null)
  if (seq) return
  if (!customized && cfg?.music_sources !== undefined) {
    const ids = cfg.music_sources.split(',')
    enabled.value = enabled.value.filter((id) => ids.includes(id))
  }
  if (!enabled.value.includes(source.value)) source.value = options.value[0]?.id || 'all'
  if (cfg) applyMusicSettings(cfg)
  void open('推荐')
})
onUnmounted(() => {
  seq++
})
</script>

<template>
  <div class="music flex flex-col gap-7">
    <BrowseHero
      title="音乐"
      description="切换音源可查看对应的推荐歌单和榜单。收藏、歌单和播放记录保存在本机。"
    >
      <template #form>
        <SearchBar
          v-model="query"
          :busy="pending > 0 && (tab === '搜索' || (tab === '听书' && !browsingCharts))"
          :placeholder="tab === '听书' ? '搜索有声书、评书…' : '搜索歌曲、歌手…'"
          @submit="search"
        >
          <SelectMenu
            v-if="tab !== '听书'"
            :model-value="source"
            :options="menuOptions"
            @update:model-value="switchProvider"
          />
        </SearchBar>
      </template>
      <template #meta>
        <nav class="sections flex flex-wrap gap-2" aria-label="音乐功能">
          <button
            v-for="t in tabs"
            :key="t"
            class="btn btn-sm"
            :class="tab === t ? 'btn-soft' : 'btn-ghost'"
            :aria-pressed="tab === t"
            @click="open(t)"
          >
            {{ t }}
          </button>
        </nav>
      </template>
    </BrowseHero>
    <section v-if="tab === '音源'" class="card">
      <h2 class="h-sec flex gap-2"><Settings2 /> 本机音源</h2>
      <p class="text-sm text-dim my-3">onemusic · 1.2.0　按需加载，检测仅检查搜索。</p>
      <div v-for="p in catalog" :key="p.id" class="row">
        <label class="flex-1"
          ><input type="checkbox" :checked="enabled.includes(p.id)" @change="change(p.id)" />　{{
            p.name
          }}</label
        >
        <small class="text-dim max-w-[34%]">{{ status[p.id] }}</small>
        <button class="btn btn-ghost btn-sm" :disabled="status[p.id] === '检测中'" @click="test(p.id)">
          检测
        </button>
      </div>
    </section>
    <template v-else>
      <div v-if="tab === '收藏'" class="flex gap-2 flex-wrap">
        <button class="btn btn-sm" :class="chosen !== -1 && 'btn-ghost'" @click="chosen = -1">我喜欢</button>
        <button
          class="btn btn-sm max-w-full"
          v-for="(p, i) in playlists"
          :key="i"
          :class="chosen !== i && 'btn-ghost'"
          @click="chosen = i"
        >
          <span class="truncate">{{ p.name }} · {{ p.songs.length }}</span>
        </button>
        <button v-if="chosen >= 0 && !rows.length" class="btn btn-ghost btn-sm" @click="removeEmptyList">
          删除空歌单
        </button>
      </div>
      <nav
        v-if="browsingCharts && enabled.includes('kwting')"
        class="card flex gap-1 ranks"
        aria-label="听书榜单"
      >
        <button
          v-for="item in listeningCharts"
          :key="item.id"
          :class="{ chosen: chart.id === item.id }"
          :aria-pressed="chart.id === item.id"
          @click="loadChart(item)"
        >
          {{ item.title }}
        </button>
      </nav>
      <button
        v-if="tab === '听书' && title && !detail"
        class="btn btn-ghost self-start"
        @click="returnToChart"
      >
        <ArrowLeft class="size-4" />返回听书榜单
      </button>
      <div v-if="detail" class="flex items-center gap-3">
        <button class="btn btn-ghost shrink-0" @click="back"><ArrowLeft class="size-4" />返回</button>
        <h2 class="font-bold truncate">{{ selected.title }}</h2>
      </div>
      <template v-else-if="tiles.length">
        <template v-for="group in groups" :key="group.id + tab">
          <section v-if="expanded === group.id || tab === '听书'">
            <header class="flex justify-between items-center mb-4">
              <h2 class="h-sec">{{ browsingCharts ? chart.title : group.label }}</h2>
              <button v-if="expanded" class="btn btn-sm btn-ghost" @click="expanded = ''">收起</button>
            </header>
            <MediaGrid>
              <MediaCard
                v-for="(item, i) in group.items"
                :key="item.id"
                square
                :title="item.title"
                :cover="mediaUrl(item.artwork || item.coverImg)"
                :tag="browsingCharts ? String(i + 1) : ''"
                @click="select(item)"
              />
            </MediaGrid>
          </section>
          <MediaRow v-else-if="!expanded" :title="group.label" more @more="expanded = group.id">
            <MediaCard
              v-for="item in group.items"
              :key="item.id"
              square
              :title="item.title"
              :cover="mediaUrl(item.artwork || item.coverImg)"
              @click="select(item)"
            />
          </MediaRow>
        </template>
      </template>
      <div v-if="pending" class="text-dim text-sm flex gap-2 items-center" role="status">
        <Loader2 class="animate-spin size-4" />正在加载{{
          pending > 1 ? ' · 剩余 ' + pending + ' 个音源' : '…'
        }}
      </div>
      <p v-if="retryHint" class="text-dim text-sm">{{ retryHint }}</p>
      <div v-if="error" class="card text-dim" role="status">{{ error }}</div>
      <section v-if="rows.length" class="card">
        <header class="flex justify-between items-center mb-3 gap-2">
          <h2 class="h-sec truncate">
            {{ detail ? (tab === '听书' ? '选集' : '歌曲') : tab === '搜索' ? title : tab }}
            · {{ rows.length }}
          </h2>
          <button class="btn btn-sm shrink-0" @click="enqueue(rows, 0)">
            <Play class="size-4" />播放全部
          </button>
        </header>
        <div v-for="(s, i) in rows" :key="identity(s) + i" class="row">
          <button class="track" @click="play(i)">
            <span class="thumb"
              ><Music class="size-5" /><img
                v-if="s.pic"
                :src="s.pic"
                loading="lazy"
                alt=""
                referrerpolicy="no-referrer"
                @error="($event.target as HTMLElement).hidden = true"
            /></span>
            <span class="min-w-0 flex-1">
              <b class="block truncate" :class="same(s) && 'text-primary'"
                >{{ same(s) && playing ? '♫ ' : '' }}{{ s.name }}</b
              >
              <small class="block truncate text-dim"
                >{{ s.artist }}
                {{
                  s.entries
                    ? ' · ' +
                      (s.entries.length > 1 ? s.entries.length + ' 个源' : artist(s.entries[0].source))
                    : ''
                }}</small
              >
            </span>
            <small v-if="s.duration" class="text-faint">{{ fmt(s.duration) }}</small>
          </button>
          <button class="ico" aria-label="管理歌单" @click="pick(s)"><ListPlus /></button>
          <button class="ico" :aria-label="likes.has(identity(s)) ? '取消收藏' : '收藏'" @click="favorite(s)">
            <Heart :class="likes.has(identity(s)) ? 'text-primary fill-current' : ''" />
          </button>
        </div>
        <button
          v-if="detail && more"
          class="btn btn-ghost w-full"
          :disabled="!!pending"
          @click="select(selected, true)"
        >
          加载更多
        </button>
      </section>
      <div v-else-if="!error && !pending && !tiles.length" class="card text-center text-dim">
        {{
          tab === '听书'
            ? '在上方搜索书名或主播，选择专辑后收听'
            : tab === '收藏'
              ? '点击歌曲旁的爱心，收藏到本机'
              : tab === '最近'
                ? '还没有播放记录'
                : '搜索歌曲，或在音源中启用音乐插件'
        }}
      </div>
    </template>
    <dialog ref="picker" class="card picker">
      <div class="flex items-center justify-between">
        <h2 class="h-sec">我的歌单</h2>
        <button class="btn btn-ghost btn-sm" @click="picker?.close()">关闭</button>
      </div>
      <form class="flex gap-2 my-4" @submit.prevent="updateList(-1)">
        <input v-model="newName" class="inp min-w-0" placeholder="新歌单名称" maxlength="28" />
        <button class="btn shrink-0" :disabled="!newName.trim()">新建并加入</button>
      </form>
      <button v-for="(p, i) in playlists" :key="i" class="row w-full justify-between" @click="updateList(i)">
        <span class="truncate">{{ p.name }}</span><span class="text-primary shrink-0">{{
          editing && p.songs.some((s) => identity(s) === identity(editing!)) ? '移除' : '加入'
        }}</span>
      </button>
    </dialog>
  </div>
</template>
<style scoped>
.music {
  padding-bottom: 72px;
}
.picker {
  margin: auto;
  width: min(92vw, 440px);
  color: inherit;
  background: var(--color-surface);
}
.picker::backdrop {
  background: #0e182e80;
}
.picker input {
  font-size: 16px;
}
.music > .card:not(.browse-hero) {
  padding: 20px 24px;
}
.sections {
  grid-column: 1 / -1;
}
.sections button[aria-pressed='true'] {
  border-color: var(--color-primary);
}
.ranks button {
  flex: 1;
  min-height: 40px;
  border-radius: 12px;
  font-weight: 600;
  font-size: 14px;
}
.ranks button:hover,
.chosen,
.thumb {
  color: var(--color-primary);
  background: var(--color-surface-muted);
}
.chosen {
  box-shadow: inset 0 0 0 1px var(--color-primary);
}
.music > .card.ranks {
  padding: 6px;
}
@media (max-width: 639px) {
  .music > .card:not(.browse-hero, .ranks) {
    padding: 14px;
  }
  .sections {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: 4px;
  }
  .sections button {
    padding: 0;
    min-height: 40px;
    justify-content: center;
    font-size: 13px;
  }
}
.thumb {
  display: grid;
  place-items: center;
  position: relative;
  aspect-ratio: 1;
  overflow: hidden;
  border-radius: 16px;
}
.thumb {
  width: 46px;
  border-radius: 10px;
}
img {
  position: absolute;
  inset: 0;
  object-fit: cover;
  width: 100%;
  height: 100%;
}
.row,
.track {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.row {
  padding: 10px 0;
  border-top: 1px solid var(--color-border);
}
.track {
  flex: 1;
  text-align: left;
}
.track:hover b {
  color: var(--color-primary);
}
input {
  accent-color: var(--color-primary);
}
@media (max-width: 560px) {
  .row {
    gap: 4px;
  }
  .track {
    gap: 9px;
  }
  .row .ico {
    width: 40px;
    height: 44px;
  }
}
</style>
