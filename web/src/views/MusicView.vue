<script setup lang="ts">
import {bookWindow as pageBounds, newestFirst} from '@/music/bookWindow'
import PageNav from "@/components/PageNav.vue"
import {PAGE_SIZE} from "@/lib/mediaPages"
import { watch, computed, onMounted, onUnmounted, ref } from 'vue'
import { ArrowLeft, Heart, ListPlus, Loader2, Music, Play, Search } from 'lucide-vue-next'
import { toast } from '@/lib/toast'
import { loadSiteConfig } from '@/lib/siteConfig'
import AlbumShelf from '@/components/AlbumShelf.vue'
import BrowseHero from '@/components/BrowseHero.vue'
import MediaCard from '@/components/MediaCard.vue'
import MediaGrid from '@/components/MediaGrid.vue'
import { createDiscovery, type SourceMeta } from '@/music/discovery'
import { isRateLimitedError, limitedSourcesMessage, UPSTREAM_LIMIT_MESSAGE } from '@/music/errors'
import { sourceKinds, ALL_SOURCES, MUSIC_SOURCE_KEY, musicSourceOptions, pickMusicSources, resolveMusicSources } from '@/music/sources'
import { findAudiobookChapter, readAlbumProgress, type AudiobookProgress } from '@/music/progress'
import SearchBar from '@/components/SearchBar.vue'
import SelectMenu from '@/components/SelectMenu.vue'
import { lxTrackToSong, searchLxCatalog } from '../../../src/modules/lxCatalog'
import { loadLxSources,loadLxBundle,type LxBundle,type LxSummary } from '@/music/lx/client'
import { musicCatalog, type Plugin } from '../../../src/modules/musicCatalog'
import { call, callWithSignal } from '@/music/client'
import { identity, songs, mergeTracks, mediaUrl, type Song } from '@/music/tracks'
import { searchChapters } from '@/lib/chapterSearch'
import {
  enqueue,
  favorite,
  favorites,
  applyMusicSettings,
  current,
  playing,
  active,
  toggle,
  fmt,
  flushMusicProgress,
} from '@/music/player'

type ErrorCode = '' | 'no_sources' | 'unsupported' | 'failed' | 'empty' | 'boot'
type SavedBook = {
  source: string
  albumId: string
  title: string
  artist?: string
  artwork?: string
  worksNum?: number
}
type DetailSnapshot = {
  selected: any
  source: string
  top: boolean
  albumMode: 'chapters' | 'albums' | ''
  albumTiles: any[]
  albumMore: boolean
  albumPageNo: number
  results: Song[]
  more: boolean
  page: number
  rowPage: number
  albumPage: number
  fromSaved: boolean
  error: string
  errorCode: ErrorCode
  retryHint: string
  title: string
  count: number
}
type AlbumOptions = {
  source?: string
  top?: boolean
  fromSaved?: boolean
  resume?: boolean
  keepStack?: boolean
}

const tabs = ['推荐', '榜单', 'LX 音乐', '听书', '收藏']
const tab = ref('推荐')
const query = ref('')
const results = ref<Song[]>([])
const tiles = ref<any[]>([])
const pending = ref(0)
const error = ref('')
const errorCode = ref<ErrorCode>('')
const title = ref('')
const retryHint = ref('')
const detail = ref(false)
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
      : results.value,
)
const likes = computed(() => new Set(favorites.value.map(identity)))
let seq = 0
let searchController: AbortController | undefined
function searchSignal() {
  searchController ??= new AbortController()
  return searchController.signal
}
function cancelSearch() {
  searchController?.abort()
  searchController = undefined
}
function stopSearch() {
  if (!searchController || !searchBusy.value) return
  cancelSearch()
  seq++
  pending.value = 0
  retryHint.value = '已停止搜索，保留已加载结果'
}
const lxSources=ref<LxSummary[]>([]),lxSource=ref(''),lxBundle=ref<LxBundle>(),lxPlaylist=ref('')
const lxOptions=computed(()=>lxSources.value.map(row=>({value:row.id,label:row.name})))
function lxRows(){
  const bundle=lxBundle.value;if(!bundle){results.value=[];return}
  const q=query.value.trim().slice(0,200),catalog=bundle.catalog
  const playlist=catalog.playlists.find(p=>p.id===lxPlaylist.value)
  // Already-loaded bounded manifest: search locally, no provider/network query.
  const filtered=playlist?{...catalog,tracks:playlist.trackIds.map(id=>catalog.tracks.find(t=>t.id===id)!).filter(Boolean)}:catalog
  const first=searchLxCatalog(filtered,q,1,30), tracks=[...first.items]
  for(let p=2;p<=Math.ceil(first.total/30);p++)tracks.push(...searchLxCatalog(filtered,q,p,30).items)
  results.value=tracks.map(t=>lxTrackToSong(bundle.source.id,t))
  rowPage.value=1;title.value=q;error.value='';errorCode.value=''
}
async function loadLx(refresh:boolean){
  const n=reset();pending.value=1;const signal=searchSignal()
  try{
    if(refresh){lxSources.value=await loadLxSources(false,signal);if(n!==seq||signal.aborted)return;if(!lxSources.value.some(s=>s.id===lxSource.value))lxSource.value=lxSources.value[0]?.id||''}
    const source=lxSources.value.find(s=>s.id===lxSource.value)
    if(!source){lxBundle.value=undefined;return}
    const bundle=await loadLxBundle(source,false,signal);if(n!==seq||signal.aborted)return
    lxBundle.value=bundle;lxPlaylist.value='';lxRows()
  }catch(e){if(n===seq&&!signal.aborted){error.value=e instanceof Error?e.message:'LX 清单加载失败';errorCode.value='failed'}}finally{if(n===seq)pending.value=0}
}
function switchLx(value:string|number){const next=String(value);if(next===lxSource.value)return;lxSource.value=next;lxBundle.value=undefined;void loadLx(false)}
const catalog = ref<Plugin[]>([])
const artist = (id: string) => id.startsWith('lx-catalog/')?(lxSources.value.find(s=>s.id===id.slice(11))?.name||'LX 音乐'):(catalog.value.find((p) => p.id === id)?.name || id)
const same = (song: Song) => active.value && current.value && identity(current.value) === identity(song)
function play(i: number) {
  const song = displayRows.value[i]
  if (!song) return
  if (same(song)) return toggle()
  if (chapterSearching.value) {
    const original = loadedChapters.value.findIndex((item) => identity(item) === identity(song))
    if (original >= 0) return enqueue(loadedChapters.value, original)
  }
  enqueue(displayRows.value, i)
}
const enabled = ref<string[]>([])
const configured = ref(false)
const kinds = ref(sourceKinds([]))
const channel = computed(() => tab.value === '听书' ? 'book' : 'song')
const selections = ref({ song: ALL_SOURCES, book: ALL_SOURCES })
const source = computed({
  get: () => selections.value[channel.value],
  set: (id:string) => { selections.value[channel.value] = id },
})
function storageKey(book:boolean) { return MUSIC_SOURCE_KEY + (book ? '.book' : '') }
const sourceNotice = ref('')
const sources = computed(() => {
  const ids = new Set(enabled.value)
  return catalog.value.filter((p) => ids.has(p.id) && kinds.value[p.id] === channel.value)
})
const sourceOptions = computed(() => musicSourceOptions(sources.value))
const chosenSources = computed(() => pickMusicSources(sources.value, source.value))
const discovery = createDiscovery(call, { callWithSignal: (signal,id,method,...args) => callWithSignal(signal,id,method,...args) })
function saveSource(value: string) {
  try {
    localStorage.setItem(storageKey(channel.value === 'book'), value)
  } catch {}
}
function switchProvider(value: string | number) {
  const next = String(value)
  if (next === source.value) return
  source.value = next
  sourceNotice.value = ''
  saveSource(next)
  if (tab.value === '听书') {
    if (title.value && query.value.trim()) void search()
    else void open('听书')
  } else if (tab.value === '推荐' || tab.value === '榜单') void open(tab.value)
  else if (tab.value === '搜索') {
    if (query.value.trim()) void search()
    else void open('推荐')
  }
}
function isUnsupportedError(e: unknown) {
  const err = e as { code?: string; message?: string } | null
  return err?.code === 'unsupported' || /unsupported|不支持/i.test(err?.message || '')
}
function tileKey(item: any) {
  return String(item?.albumId ?? item?.__albumId ?? item?.__bookId ?? item?.id ?? '')
}
function albumIdOf(item: any) {
  if (!item) return ''
  return String(item.albumId ?? item.__albumId ?? item.__bookId ?? item.id ?? '').trim()
}
function entryKeys(song: Song) {
  return (song.entries || []).map((e) => e.source + ':' + e.item.id)
}
function sortSongs(list: Song[]) {
  const q = title.value
  return list.sort(
    (a, b) =>
      Number(b.name === q) - Number(a.name === q) ||
      (b.entries?.length || 0) - (a.entries?.length || 0),
  )
}
const nextSheets = ref<Record<string, number>>({})
const nextSongs = ref<Record<string, number>>({})
const searchTypeMap = ref<Record<string, string>>({})
const songSources = ref<{ id: string; type: string }[]>([])
const expanded = ref('')
const groups = computed(() => {
  const map = new Map<string, any[]>()
  for (const tile of tiles.value) {
    const id = tile.provider
    if (!map.has(id)) map.set(id, [])
    map.get(id)!.push(tile)
  }
  return Array.from(map, ([id, items]) => {
    const top = tab.value === '榜单' || items.some((x) => x._top === true)
    return {
      id,
      items,
      label:
        artist(id) +
        ' · ' +
        (tab.value === '听书' ? '听书专辑' : top ? '热门榜单' : '推荐歌单'),
    }
  })
})
const tilePage = ref(1)
const rowPage = ref(1)
const chapterQuery = ref('')
const rowStart = computed(() => indexedBook.value && !chapterSearching.value ? 0 : (rowPage.value - 1) * PAGE_SIZE)
watch(chosen, () => (rowPage.value = 1))
watch(expanded, () => (tilePage.value = 1))
watch(chapterQuery, () => { rowPage.value = 1 }, { flush: 'sync' })
const canLoadSongs = computed(
  () => tab.value === '搜索' && Object.values(nextSongs.value).some(Boolean),
)
const searchBusy = computed(
  () => pending.value > 0 && (tab.value === '搜索' || (tab.value === '听书' && !!title.value && !detail.value)),
)
watch(query, value => { if (searchController && searchBusy.value && value.trim() !== title.value) stopSearch() })
function noSources() {
  errorCode.value = 'no_sources'
  error.value = channel.value === 'book' ? '暂无已启用的听书源' : '暂无已启用的歌曲源'
}
function reset() {
  cancelSearch()
  resetBookPages()
  nextSheets.value = {}
  nextSongs.value = {}
  searchTypeMap.value = {}
  songSources.value = []
  tilePage.value = rowPage.value = 1
  chapterQuery.value = ''
  more.value = false
  expanded.value = ''
  seq++
  pending.value = 0
  retryHint.value = error.value = title.value = ''
  errorCode.value = ''
  detail.value = false
  results.value = []
  tiles.value = []
  albumTiles.value = []
  detailCount.value = 0
  albumMode.value = ''
  albumSource.value = ''
  selectedTop.value = false
  fromSaved.value = false
  detailStack.value = []
  albumProgress.value = null
  resumingBook.value = false
  page = 0
  return seq
}
function emptyMessage() {
  if(tab.value==='LX 音乐')return lxSources.value.length?'没有匹配的 LX 曲目':'暂无已启用的授权 LX 清单'
  if (tab.value === '听书')
    return title.value ? '没有搜到相关的有声书，试试其他关键词' : '暂无听书内容，试试搜索书名或切换音源'
  if (tab.value === '收藏') return '点击歌曲旁的爱心，收藏到本机'
  if (tab.value === '搜索') return title.value ? '没有搜到，试试其他关键词或切换音源' : '输入关键词搜索歌曲'
  return '暂无内容，试试搜索歌曲或切换音源'
}
async function loadTiles(n: number, ids: string[], name: string, top: boolean) {
  pending.value = ids.length
  let index = 0
  const unsupported: string[] = []
  const failed: string[] = []
  const limited: string[] = []
  async function task() {
    while (n === seq && index < ids.length) {
      const id = ids[index++]
      try {
        const list = await discovery.load(id, top)
        if (n !== seq) return
        if (list.length) {
          tiles.value.push(...list)
          nextSheets.value[id] = discovery.subsequent.get(list) || 0
        }
      } catch (e) {
        if (n !== seq) return
        if (isRateLimitedError(e)) limited.push(artist(id))
        else if (isUnsupportedError(e)) unsupported.push(artist(id))
        else failed.push(artist(id))
      } finally {
        if (n === seq) pending.value--
      }
    }
  }
  await Promise.all([task(), task()])
  if (n !== seq) return
  if (!tiles.value.length) {
    if (limited.length) {
      errorCode.value = 'failed'
      error.value = limitedSourcesMessage(limited, name) + (name === '听书' ? '；仍可尝试按书名搜索' : '')
    } else if (failed.length) {
      errorCode.value = 'failed'
      error.value = `${failed.join('、')}的${name}暂时不可用，请重试或切换音源`
    } else if (unsupported.length) {
      errorCode.value = 'unsupported'
      error.value = `${unsupported.join('、')}不支持${name}，请切换音源`
    }
    return
  }
  const parts: string[] = []
  if (limited.length) parts.push(limitedSourcesMessage(limited, name, true))
  if (failed.length) parts.push(`${failed.join('、')}的${name}暂时不可用，已显示其余内容`)
  if (unsupported.length) parts.push(`${unsupported.join('、')}不支持${name}`)
  if (parts.length) retryHint.value = [retryHint.value,...parts].filter(Boolean).join('；')
}
async function showTiles(target: number) {
  if (pending.value) return
  const provider = expanded.value
  if (!provider) return
  const n = seq
  error.value = ''
  errorCode.value = ''
  const groupItems = () => tiles.value.filter((t) => t.provider === provider)
  if (nextSheets.value[provider] && groupItems().length < target * PAGE_SIZE) {
    pending.value = 1
    try {
      while (
        n === seq &&
        nextSheets.value[provider] &&
        groupItems().length < target * PAGE_SIZE
      ) {
        const items = groupItems()
        const seen = new Set(items.map((t) => tileKey(t)))
        const batch = nextSheets.value[provider]
        let fresh: any[] = []
        if (tab.value === '听书' && title.value && searchTypeMap.value[provider]) {
          const r = await callWithSignal(searchSignal(), provider, 'search', title.value, batch, searchTypeMap.value[provider])
          if (n !== seq) return
          const rows: any[] = Array.isArray(r?.data) ? r.data : Array.isArray(r?.musicList) ? r.musicList : []
          fresh = rows
            .filter((x) => x?.id != null && x?.title && !seen.has(tileKey(x)))
            .map((x) => ({ ...x, provider }))
          nextSheets.value[provider] = fresh.length && r?.isEnd !== true && batch < 50 ? batch + 1 : 0
        } else {
          const providerTop = tab.value === '榜单' || items.some((x) => x._top === true)
          const batchItems = await discovery.fetchTiles(provider, providerTop, batch)
          if (n !== seq) return
          fresh = batchItems.filter((x) => !seen.has(tileKey(x)))
          nextSheets.value[provider] = fresh.length ? discovery.subsequent.get(batchItems) || 0 : 0
        }
        if (n !== seq) return
        tiles.value.push(...fresh)
      }
    } catch (e) {
      if (n === seq) {
        errorCode.value = isUnsupportedError(e) ? 'unsupported' : 'failed'
        error.value = isRateLimitedError(e) ? limitedSourcesMessage([artist(provider)], tab.value) : isUnsupportedError(e)
          ? `${artist(provider)}不支持${tab.value}，请切换音源`
          : `${artist(provider)}的${tab.value}暂时不可用，请重试或切换音源`
      }
      return
    } finally {
      if (n === seq) pending.value = 0
    }
  }
  if (n !== seq) return
  const count = groupItems().length
  if (count > (target - 1) * PAGE_SIZE) tilePage.value = target
  else tilePage.value = Math.max(1, Math.min(target, Math.ceil(count / PAGE_SIZE) || 1))
  window.scrollTo(0, 0)
}
function expand(id: string) {
  expanded.value = id
  tilePage.value = 1
  void showTiles(1)
}
async function open(name: string) {
  tab.value = name
  if(name==='LX 音乐'){query.value='';await loadLx(true);return}
  if (name === '收藏') chosen.value = -1
  if (name === '听书') query.value = ''
  const n = reset()
  if (!['推荐', '榜单', '听书'].includes(name)) return
  const ids = chosenSources.value.map((p) => p.id)
  if (!ids.length) return noSources()
  await loadTiles(n, ids, name, name === '榜单')
}
async function loadMoreSongsOnce(n: number) {
  for (const { id } of songSources.value) {
    if (n !== seq) return
    const batch = nextSongs.value[id]
    if (!batch) continue
    const r = await callWithSignal(searchSignal(), id, 'search', title.value, batch, 'music')
    if (n !== seq) return
    const rows: any[] = Array.isArray(r?.data) ? r.data : Array.isArray(r?.musicList) ? r.musicList : []
    const incoming = songs(id, rows)
    const seen = new Set(results.value.flatMap(entryKeys))
    const fresh = incoming.filter((x) => !seen.has(identity(x)))
    const merged = mergeTracks([...results.value, ...fresh])
    nextSongs.value[id] = r?.isEnd === true || batch >= 50 || !fresh.length ? 0 : batch + 1
    results.value = sortSongs(merged)
  }
}
async function showRows(target: number) {
  if (pending.value) return
  if (indexedBook.value && !chapterSearching.value) {
    await jumpBook(target)
    return
  }
  if (detail.value) {
    if (chapterSearching.value) {
      rowPage.value = Math.max(
        1,
        Math.min(target, Math.ceil(displayRows.value.length / PAGE_SIZE) || 1),
      )
      window.scrollTo(0, 0)
      return
    }
    const n = seq
    pending.value = 1
    error.value = ''
    errorCode.value = ''
    try {
      while (n === seq && more.value && results.value.length < target * PAGE_SIZE && (isBook.value || page < 50)) {
        await fetchNextDetailPage()
      }
      if (n !== seq) return
      if (results.value.length > (target - 1) * PAGE_SIZE) rowPage.value = target
      else
        rowPage.value = Math.max(
          1,
          Math.min(target, Math.ceil(results.value.length / PAGE_SIZE) || 1),
        )
    } catch (e) {
      if (n === seq) {
        error.value = isRateLimitedError(e) ? UPSTREAM_LIMIT_MESSAGE : '列表加载失败，请重试'
        errorCode.value = 'failed'
      }
    } finally {
      if (n === seq) pending.value = 0
    }
    if (n === seq) window.scrollTo(0, 0)
    return
  }
  const n = seq
  if (canLoadSongs.value && results.value.length < target * PAGE_SIZE) {
    pending.value = 1
    error.value = ''
    errorCode.value = ''
    try {
      let guard = 0
      while (
        n === seq &&
        canLoadSongs.value &&
        results.value.length < target * PAGE_SIZE &&
        guard++ < 50
      ) {
        await loadMoreSongsOnce(n)
      }
    } catch (e) {
      if (n === seq) {
        error.value = isRateLimitedError(e) ? UPSTREAM_LIMIT_MESSAGE : '搜索加载失败，请重试'
        errorCode.value = 'failed'
      }
    } finally {
      if (n === seq) pending.value = 0
    }
  }
  if (n !== seq) return
  if (results.value.length > (target - 1) * PAGE_SIZE) rowPage.value = target
  else
    rowPage.value = Math.max(
      1,
      Math.min(target, Math.ceil(results.value.length / PAGE_SIZE) || 1),
    )
  window.scrollTo(0, 0)
}
async function search() {
  if(tab.value==='LX 音乐'){if(!pending.value)lxRows();return}
  const q = query.value.trim()
  const book = tab.value === '听书'
  if (!q) return
  const n = reset()
  tab.value = book ? '听书' : '搜索'
  title.value = q
  const ids = chosenSources.value.map((p) => p.id)
  if (!ids.length) return noSources()
  const unsupported: string[] = []
  const failed: string[] = []
  const limited: string[] = []
  const signal = searchSignal()
  pending.value = ids.length
  let cursor = 0
  let answered = 0
  const all: Song[] = []
  const seenKeys = new Set<string>()
  async function task() {
    while (n === seq && !signal.aborted && cursor < ids.length) {
      const id = ids[cursor++]
      try {
        // 元数据和搜索串成同一条源任务：首个快源无需等待其他源的元数据。
        const meta: SourceMeta | null = await discovery.describe(id, signal)
        if (n !== seq || signal.aborted) return
        let type = book ? 'album' : 'music'
        if (meta) {
          if (!meta.methods.includes('search')) { unsupported.push(artist(id)); continue }
          if (book && !meta.searchTypes.includes('album')) type = 'sheet'
          if (!meta.searchTypes.includes(type)) { unsupported.push(artist(id)); continue }
        }
        if (!book) songSources.value.push({ id, type })
        searchTypeMap.value[id] = type
        const r = await discovery.searchTracks(id, q, type, signal)
        if (n !== seq || signal.aborted) return
        answered++
        if (r?.previewCount) retryHint.value = 'SpaceDJ 暂不支持全站搜索，已在榜单前 ' + r.previewCount + ' 首中查找'
        const rows: any[] = Array.isArray(r?.data) ? r.data : Array.isArray(r?.musicList) ? r.musicList : []
        if (book) {
          const fresh = rows
            .filter((x) => x?.id != null && x?.title)
            .filter((x) => {
              const key = id + ':' + tileKey(x)
              if (seenKeys.has(key)) return false
              seenKeys.add(key)
              return true
            })
            .map((x) => ({ ...x, provider: id }))
          tiles.value.push(...fresh)
          nextSheets.value[id] = fresh.length && r?.isEnd !== true ? 2 : 0
        } else {
          const incoming = songs(id, rows)
          for (const s of incoming) {
            const key = identity(s)
            if (seenKeys.has(key)) continue
            seenKeys.add(key)
            all.push(s)
          }
          nextSongs.value[id] = rows.length && r?.isEnd !== true ? 2 : 0
          // 每批保留去重与多源合并，不将搜索结果的列表变更写入播放队列。
          results.value = sortSongs(mergeTracks(all))
        }
      } catch (e) {
        if (n !== seq || signal.aborted) return
        if (isRateLimitedError(e)) limited.push(artist(id))
        else if (isUnsupportedError(e)) unsupported.push(artist(id))
        else failed.push(artist(id))
        if (book) nextSheets.value[id] = 0
        else nextSongs.value[id] = 0
      } finally {
        if (n === seq && !signal.aborted) pending.value--
      }
    }
  }
  await Promise.all([task(), task()])
  if (n !== seq || signal.aborted) return
  if (!book && results.value.length < PAGE_SIZE && canLoadSongs.value) await showRows(1)
  if (n !== seq) return
  const parts: string[] = []
  if (limited.length && (tiles.value.length || results.value.length)) parts.push(limitedSourcesMessage(limited, book ? '听书搜索' : '搜索', true))
  if (failed.length) parts.push(`${failed.join('、')}的搜索暂时不可用，已显示其余结果`)
  if (unsupported.length) parts.push(`${unsupported.join('、')}不支持${book ? '听书搜索' : '搜索'}`)
  if (parts.length) retryHint.value = [retryHint.value,...parts].filter(Boolean).join('；')
  if (!tiles.value.length && !results.value.length) {
    if (limited.length) {
      errorCode.value = 'failed'
      error.value = limitedSourcesMessage(limited, book ? '听书搜索' : '搜索')
    } else if (failed.length) {
      errorCode.value = 'failed'
      error.value = `${failed.join('、')}的${book ? '听书搜索' : '搜索'}暂时不可用，请重试或切换音源`
    } else if (unsupported.length && answered === 0) {
      errorCode.value = 'unsupported'
      error.value = `${unsupported.join('、')}不支持${book ? '听书搜索' : '搜索'}，请切换音源`
    } else {
      errorCode.value = 'empty'
      error.value = book ? '没有搜到相关的有声书，试试其他关键词' : '没有搜到，试试其他关键词或切换音源'
    }
  }
}
const selected = ref<any>()
const albumSource = ref('')
const selectedTop = ref(false)
const albumMode = ref<'chapters' | 'albums' | ''>('')
const detailCount = ref(0)
const albumTiles = ref<any[]>([])
const albumMore = ref(false)
const albumPageNo = ref(0)
const albumPage = ref(1)
const detailStack = ref<DetailSnapshot[]>([])
const fromSaved = ref(false)
const albumProgress = ref<AudiobookProgress | null>(null)
const resumingBook = ref(false)
let page = 0
const more = ref(false)
const savedBooks = ref<SavedBook[]>([])
const bookPage = ref(1)
try {
  const stored = JSON.parse(localStorage.getItem('music.books') || '[]')
  if (Array.isArray(stored))
    savedBooks.value = stored.filter((b) => b?.source && b?.albumId && b?.title)
} catch {}
const isBook = computed(
  () =>
    detail.value &&
    tab.value === '听书' &&
    !selectedTop.value &&
    albumMode.value === 'chapters' &&
    !!albumIdOf(selected.value),
)
function refreshAlbumProgress() {
  if (!isBook.value) {
    albumProgress.value = null
    return
  }
  albumProgress.value = readAlbumProgress(albumIdOf(selected.value), undefined, albumSource.value)
}
watch([isBook, selected, albumSource], refreshAlbumProgress)
watch([playing, active, current], () => {
  if (isBook.value) refreshAlbumProgress()
})
const chapterSearching = computed(
  () => detail.value && isBook.value && !!chapterQuery.value.trim(),
)
const bookSize = ref(0)
const reversed = ref(false)
const orderLabel = computed(() => {
  const desc = newestFirst(bookPages.value.get(1) || [])
  if (desc == null) return reversed.value ? '恢复原序' : '反转顺序'
  return desc !== reversed.value ? '切换正序' : '切换倒序'
})
const bookPages = ref(new Map<number,Song[]>())
const indexedBook = computed(() => isBook.value && bookSize.value > 0)
const scanning = ref(false)
const bookWindow = ref(1)
const loadedChapters = computed(() => indexedBook.value
  ? [...bookPages.value].sort(([a],[b]) => a-b).flatMap(([,items]) => items)
  : results.value)
const displayRows = computed(() =>
  chapterSearching.value ? searchChapters(loadedChapters.value, chapterQuery.value) : rows.value,
)
const listMore = computed(() =>
  detail.value ? !chapterSearching.value && more.value : !detail.value && canLoadSongs.value,
)
const listPages = computed(() =>
  indexedBook.value && !chapterSearching.value ? Math.ceil(detailCount.value / PAGE_SIZE) :
    listMore.value ? 0 : Math.ceil(displayRows.value.length / PAGE_SIZE),
)
const hasBook = computed(() =>
  savedBooks.value.some(
    (b) => b.source === albumSource.value && String(b.albumId) === albumIdOf(selected.value),
  ),
)
function saveBook() {
  if (!isBook.value) return
  const albumId = albumIdOf(selected.value)
  const sourceId = albumSource.value
  const exists = savedBooks.value.some(
    (b) => b.source === sourceId && String(b.albumId) === albumId,
  )
  const item = selected.value || {}
  const next = exists
    ? savedBooks.value.filter((b) => !(b.source === sourceId && String(b.albumId) === albumId))
    : [
        {
          source: sourceId,
          albumId,
          title: String(item.title || ''),
          artist: String(item.artist || ''),
          artwork: String(item.artwork || item.coverImg || ''),
          worksNum: Number(item.worksNum ?? item.total) || 0,
        },
        ...savedBooks.value,
      ]
  try {
    localStorage.setItem('music.books', JSON.stringify(next))
    savedBooks.value = next
    bookPage.value = Math.min(bookPage.value, Math.max(1, Math.ceil(next.length / PAGE_SIZE)))
  } catch {
    toast('本机存储空间不足，未能保存', 'err')
  }
}
function openSavedBook(b: SavedBook) {
  if (!enabled.value.includes(b.source) || kinds.value[b.source] !== 'book') return toast('该有声书所属音源已停用或不存在', 'info')
  reset()
  tab.value = '听书'
  source.value = b.source
  query.value = ''
  void openAlbum(
    {
      albumId: b.albumId,
      id: b.albumId,
      title: b.title,
      artist: b.artist,
      artwork: b.artwork,
      worksNum: b.worksNum,
    },
    { source: b.source, top: false, fromSaved: true, resume: true },
  )
}
function rowsOf(res: any): any[] {
  if (Array.isArray(res?.musicList)) return res.musicList
  if (Array.isArray(res?.data)) return res.data
  return []
}
function detailTotal(res: any, item: any) {
  const v = Number(res?.total ?? res?.totalCount ?? res?.worksNum ?? item?.worksNum ?? item?.total ?? 0)
  return Number.isFinite(v) && v > 0 ? Math.floor(v) : 0
}
function fallbackAlbumId() {
  if (selectedTop.value) return ''
  const s = selected.value || {}
  return String(s.albumId ?? s.__albumId ?? s.__bookId ?? s.id ?? '').trim()
}
function decorate(rows: any[], sourceId: string, offset: number, total: number, albumId: string) {
  const out: any[] = []
  for (const r of rows) {
    if (r?.id == null || !r?.title) continue
    const own = String(r.albumId ?? r.__albumId ?? r.__bookId ?? '').trim()
    const row: any = { ...r, provider: sourceId, index: offset + out.length }
    const id = own || albumId
    if (id) row.albumId = id
    const t = Number(r.total)
    if (Number.isSafeInteger(t) && t > 0) row.total = t
    else if (total > 0) row.total = total
    out.push(row)
  }
  return out
}
function resetBookPages() {
  scanning.value = false
  reversed.value = false
  bookWindow.value = 1
  bookPages.value = new Map()
  bookSize.value = 0
}
watch(chapterQuery, () => {
  scanning.value = false
  if (!chapterSearching.value && indexedBook.value) rowPage.value = bookWindow.value
}, { flush:'sync' })

async function bookBatch(number:number) {
  const cached = bookPages.value.get(number)
  if (cached) return cached
  const n = seq
  const provider = albumSource.value
  const res = await discovery.detail({...selected.value, provider}, false, number)
  if (seq !== n) throw new Error('已切换专辑')
  const offset = (number-1)*bookSize.value
  const items = songs(provider, decorate(rowsOf(res), provider, offset, detailCount.value, fallbackAlbumId()))
  if (!items.length || (number > 1 && identity(items[0]) === identity(bookPages.value.get(1)![0])))
    throw new Error('音源没有返回对应页')
  bookPages.value.set(number,items)
  return items
}
async function jumpBook(target:number, reverse = reversed.value) {
  const n = seq
  const bounds = pageBounds(detailCount.value,bookSize.value,target,PAGE_SIZE,reverse)
  if (!bounds) return false
  const {first,end,from,to} = bounds
  pending.value++
  try {
    const items:Song[] = []
    for(let i=first;i<end;i++){
      items.push(...await bookBatch(i+1))
      if(n!==seq) return false
    }
    const slice = items.slice(from,to)
    if (!slice.length) throw Error()
    results.value = reverse ? slice.reverse() : slice
    reversed.value = reverse
    bookWindow.value = rowPage.value = target
    window.scrollTo(0,0)
    return true
  } catch {
    if(n===seq) toast('该页未加载成功，请重试','err')
    return false
  } finally { if(n===seq) pending.value-- }
}
async function scanBook() {
  if (pending.value || scanning.value) return
  const n = seq
  scanning.value = true
  pending.value++
  try {
    if(indexedBook.value) {
      for(let i=1;scanning.value && n===seq && i<=Math.ceil(detailCount.value/bookSize.value);i++)
        await bookBatch(i)
    } else {
      while(scanning.value && n===seq && more.value) await fetchNextDetailPage()
    }
  } catch {
    if(n===seq) toast('目录加载中断，可继续检索','err')
  } finally {
    if(n===seq){scanning.value=false;pending.value--}
  }
}
async function fetchNextDetailPage() {
  const n = seq
  const nextPage = page + 1
  const res = await discovery.detail(
    { ...selected.value, provider: albumSource.value },
    selectedTop.value,
    nextPage,
  )
  if (n !== seq) return
  const rows = rowsOf(res)
  const total = detailTotal(res, selected.value)
  if (total > 0) detailCount.value = total
  const decorated = decorate(rows, albumSource.value, results.value.length, total, fallbackAlbumId())
  const incoming = songs(albumSource.value, decorated)
  const seen = new Set(results.value.flatMap(entryKeys))
  const fresh = incoming.filter((x) => !seen.has(identity(x)))
  results.value.push(...fresh)
  page = nextPage
  more.value = res?.isEnd === false && fresh.length > 0 && (isBook.value || page < 50)
}
function continueListening() {
  void resumeAlbumProgress(true)
}
async function resumeAlbumProgress(notify = false) {
  if (resumingBook.value || scanning.value) return
  const sourceId = albumSource.value
  const albumId = albumIdOf(selected.value)
  const progress = readAlbumProgress(albumId, undefined, sourceId)
  albumProgress.value = progress
  if (!progress) {
    if (notify) toast('暂无上次收听进度', 'info')
    return
  }
  chapterQuery.value = ''
  const find = () => findAudiobookChapter(results.value, sourceId, progress.chapterId)
  if (indexedBook.value && progress.index != null && !chapterSearching.value) {
    resumingBook.value = true
    const n = seq
    try {
      for (const at of [progress.index, progress.index + PAGE_SIZE, progress.index - PAGE_SIZE]) {
        if (at < 0 || at >= detailCount.value) continue
        if (!(await jumpBook(Math.floor(at/PAGE_SIZE)+1,false)) || n!==seq) return
        const hit = find()
        if (hit >= 0) return enqueue(results.value,hit,progress.position)
      }
      if (notify) toast('章节位置已变动，请搜索章节名','info')
      return
    } finally { if(n===seq) resumingBook.value=false }
  }
  let found = find()
  if (found < 0 && progress.index != null && more.value && results.value.length) {
    resumingBook.value = true
    const n = seq
    const page1Results = results.value.slice()
    const page1More = more.value
    const page1Page = page
    const page1Row = rowPage.value
    try {
      while (
        n === seq &&
        more.value &&
        results.value.length <= progress.index &&
        (isBook.value || page < 50)
      ) {
        await fetchNextDetailPage()
        if (n !== seq) return
        found = find()
        if (found >= 0) break
      }
    } catch {
      if (n === seq) {
        results.value = page1Results
        more.value = page1More
        page = page1Page
        rowPage.value = page1Row
        error.value = '列表加载失败，请重试'
        errorCode.value = 'failed'
      }
      return
    } finally {
      resumingBook.value = false
    }
    if (n !== seq) return
    if (found < 0) found = find()
    if (found < 0) {
      results.value = page1Results
      more.value = page1More
      page = page1Page
      rowPage.value = page1Row
    }
  }
  if (found < 0) {
    if (notify) toast('未找到上次收听的章节', 'info')
    return
  }
  chapterQuery.value = ''
  rowPage.value = Math.floor(found / PAGE_SIZE) + 1
  enqueue(results.value, found, progress.position)
  window.scrollTo(0, 0)
}
async function openAlbum(item: any, opts: AlbumOptions = {}) {
  const sourceId = opts.source || item?.provider || ''
  if (!sourceId || !item) return
  if (!opts.keepStack) detailStack.value = []
  resetBookPages()
  cancelSearch()
  const n = ++seq
  detail.value = true
  selected.value = item
  albumSource.value = sourceId
  selectedTop.value = opts.top ?? item._top === true
  fromSaved.value = !!opts.fromSaved
  albumMode.value = ''
  detailCount.value = 0
  albumTiles.value = []
  albumMore.value = false
  albumPageNo.value = 0
  albumPage.value = 1
  results.value = []
  more.value = false
  page = 0
  rowPage.value = 1
  chapterQuery.value = ''
  albumProgress.value = null
  resumingBook.value = false
  error.value = ''
  errorCode.value = ''
  retryHint.value = ''
  pending.value = 1
  try {
    const res = await discovery.detail({ ...item, provider: sourceId }, selectedTop.value, 1)
    if (n !== seq) return
    const rows = rowsOf(res)
    if (rows.some((r) => r?.__asAlbum === true)) {
      albumMode.value = 'albums'
      const seen = new Set<string>()
      for (const r of rows) {
        if (r?.__asAlbum !== true || r?.id == null || !r?.title) continue
        const key = String(r.id)
        if (seen.has(key)) continue
        seen.add(key)
        albumTiles.value.push({ ...r, provider: sourceId })
      }
      albumMore.value = res?.isEnd === false && albumTiles.value.length > 0
      albumPageNo.value = 1
      albumPage.value = 1
      if (!albumTiles.value.length) {
        error.value = '该列表暂无内容'
        errorCode.value = 'empty'
      }
      return
    }
    albumMode.value = 'chapters'
    const total = detailTotal(res, item)
    detailCount.value = total
    results.value = songs(
      sourceId,
      decorate(rows, sourceId, 0, total, fallbackAlbumId()),
    )
    more.value = res?.isEnd === false && results.value.length > 0
    page = 1
    if (isBook.value && results.value.length && (total > results.value.length || !more.value)) {
      if (res?.isEnd === true || total < results.value.length) detailCount.value = results.value.length
      else detailCount.value = total || results.value.length
      bookSize.value = results.value.length
      bookPages.value.set(1,results.value)
      more.value = false
      if (!(await jumpBook(1)) || n!==seq) return
    }
    while (n === seq && more.value && results.value.length < PAGE_SIZE && page < 50) {
      await fetchNextDetailPage()
    }
    if (n !== seq) return
    if (!results.value.length) {
      error.value = '该列表暂无内容'
      errorCode.value = 'empty'
      return
    }
    refreshAlbumProgress()
    if (opts.resume) await resumeAlbumProgress()
  } catch (e) {
    if (n === seq) {
      error.value = isRateLimitedError(e) ? UPSTREAM_LIMIT_MESSAGE : '列表加载失败，请重试'
      errorCode.value = 'failed'
    }
  } finally {
    if (n === seq) pending.value = 0
  }
}
function select(item: any) {
  void openAlbum(item)
}
async function showAlbums(target: number) {
  if (pending.value) return
  if (albumMode.value !== 'albums' || !albumTiles.value.length) return
  const n = seq
  error.value = ''
  errorCode.value = ''
  if (albumMore.value && albumTiles.value.length < target * PAGE_SIZE) {
    pending.value = 1
    try {
      while (
        n === seq &&
        albumMore.value &&
        albumTiles.value.length < target * PAGE_SIZE &&
        albumPageNo.value < 50
      ) {
        const nextPage = albumPageNo.value + 1
        const res = await discovery.detail(
          { ...selected.value, provider: albumSource.value },
          true,
          nextPage,
        )
        if (n !== seq) return
        const rows = rowsOf(res)
        const seen = new Set(albumTiles.value.map((t) => String(t.id)))
        const fresh: any[] = []
        for (const r of rows) {
          if (r?.__asAlbum !== true || r?.id == null || !r?.title || seen.has(String(r.id))) continue
          seen.add(String(r.id))
          fresh.push({ ...r, provider: albumSource.value })
        }
        albumPageNo.value = nextPage
        albumTiles.value.push(...fresh)
        albumMore.value = res?.isEnd === false && fresh.length > 0 && nextPage < 50
      }
    } catch (e) {
      if (n === seq) {
        error.value = isRateLimitedError(e) ? UPSTREAM_LIMIT_MESSAGE : '列表加载失败，请重试'
        errorCode.value = 'failed'
      }
      return
    } finally {
      if (n === seq) pending.value = 0
    }
  }
  if (n !== seq) return
  if (albumTiles.value.length > (target - 1) * PAGE_SIZE) albumPage.value = target
  else
    albumPage.value = Math.max(
      1,
      Math.min(target, Math.ceil(albumTiles.value.length / PAGE_SIZE) || 1),
    )
  window.scrollTo(0, 0)
}
function openAlbumRow(item: any) {
  detailStack.value.push(snapshot())
  void openAlbum(item, { source: albumSource.value, top: false, keepStack: true })
}
function snapshot(): DetailSnapshot {
  return {
    selected: selected.value,
    source: albumSource.value,
    top: selectedTop.value,
    albumMode: albumMode.value,
    albumTiles: albumTiles.value.slice(),
    albumMore: albumMore.value,
    albumPageNo: albumPageNo.value,
    results: results.value.slice(),
    more: more.value,
    page,
    rowPage: rowPage.value,
    albumPage: albumPage.value,
    fromSaved: fromSaved.value,
    error: error.value,
    errorCode: errorCode.value,
    retryHint: retryHint.value,
    title: title.value,
    count: detailCount.value,
  }
}
function restore(s: DetailSnapshot) {
  selected.value = s.selected
  albumSource.value = s.source
  selectedTop.value = s.top
  albumMode.value = s.albumMode
  albumTiles.value = s.albumTiles.slice()
  albumMore.value = s.albumMore
  albumPageNo.value = s.albumPageNo
  results.value = s.results.slice()
  more.value = s.more
  page = s.page
  rowPage.value = s.rowPage
  albumPage.value = s.albumPage
  fromSaved.value = s.fromSaved
  error.value = s.error
  errorCode.value = s.errorCode
  retryHint.value = s.retryHint
  title.value = s.title
  detailCount.value = s.count
  detail.value = true
  refreshAlbumProgress()
}
function back() {
  resetBookPages()
  chapterQuery.value = ''
  if (detailStack.value.length) {
    seq++
    pending.value = 0
    restore(detailStack.value.pop()!)
    return
  }
  if (fromSaved.value) return void open('收藏')
  ++seq
  pending.value = 0
  detail.value = false
  results.value = []
  detailCount.value = 0
  albumTiles.value = []
  albumMode.value = ''
  selected.value = undefined
  error.value = ''
  errorCode.value = ''
  retryHint.value = ''
  more.value = false
  albumMore.value = false
  fromSaved.value = false
  page = 0
  rowPage.value = 1
  albumPage.value = 1
  albumProgress.value = null
  resumingBook.value = false
}
function playAll() {
  const list = displayRows.value
  if (!list.length) return
  enqueue(list, detail.value && isBook.value ? rowStart.value : 0)
}
const bootFailed = ref(false)
function savedSource(book:boolean) {
  try {
    return localStorage.getItem(storageKey(book))
  } catch {
    return null
  }
}
async function boot() {
  bootFailed.value = false
  configured.value = false
  error.value = ''
  errorCode.value = ''
  const cfg = await loadSiteConfig().catch(() => null)
  if (seq) return
  catalog.value = musicCatalog(cfg?.music_plugins, cfg?.music_order)
  kinds.value = sourceKinds(catalog.value, cfg?.music_kinds)
  enabled.value = resolveMusicSources(catalog.value, cfg).sources.map(p => p.id)
  for (const kind of ['song','book'] as const) {
    const list = catalog.value.filter(p => kinds.value[p.id] === kind)
    const resolved = resolveMusicSources(list, cfg, savedSource(kind === 'book'))
    selections.value[kind] = resolved.source
    if (resolved.fallback) {
      try { localStorage.removeItem(storageKey(kind === 'book')) } catch {}
    }
  }
  if (cfg) applyMusicSettings(cfg)
  configured.value = true
  if (!cfg) {
    bootFailed.value = true
    errorCode.value = 'boot'
    error.value = '音乐设置加载失败，请刷新重试'
    return
  }
  void open('推荐')
}
function retry() {
  if (bootFailed.value) return void boot()
  if(tab.value==='LX 音乐')return void loadLx(true)
  if (!canRetry.value) return
  if (detail.value) {
    if (albumMode.value === 'albums' && albumTiles.value.length && albumMore.value)
      return void showAlbums(albumPage.value + 1)
    if (results.value.length && more.value) return void showRows(rowPage.value + 1)
    return void openAlbum(selected.value, {
      source: albumSource.value,
      top: selectedTop.value,
      fromSaved: fromSaved.value,
      resume: fromSaved.value,
      keepStack: detailStack.value.length > 0,
    })
  }
  if (expanded.value && nextSheets.value[expanded.value])
    return void showTiles(tilePage.value + 1)
  if (tab.value === '听书') return title.value ? void search() : void open('听书')
  if (tab.value === '搜索') return query.value.trim() ? void search() : void open('推荐')
  if (tab.value === '推荐' || tab.value === '榜单') return void open(tab.value)
  return void boot()
}
const canRetry = computed(() => {
  if (!error.value) return false
  if (bootFailed.value) return true
  if(tab.value==='LX 音乐')return errorCode.value==='failed'
  if (errorCode.value === 'no_sources' || errorCode.value === 'unsupported' || errorCode.value === 'empty')
    return false
  if (!sources.value.length) return false
  if (detail.value) return errorCode.value === 'failed'
  if (expanded.value && nextSheets.value[expanded.value]) return true
  if (tab.value === '听书') return true
  if (tab.value === '搜索') return !!query.value.trim()
  if (tab.value === '推荐' || tab.value === '榜单') return true
  return false
})
watch(
  () => rows.value.length,
  (n) => {
    if (detail.value) return
    const max = Math.max(1, Math.ceil(n / PAGE_SIZE))
    if (rowPage.value > max) rowPage.value = max
  },
)
onMounted(() => {
  void boot()
})
onUnmounted(() => {
  flushMusicProgress()
  cancelSearch()
  seq++
})
</script>

<template>
  <div v-if="!configured" class="empty">正在加载音乐…</div>
  <div v-else class="music flex flex-col gap-7">
    <BrowseHero
      title="音乐"
      description="切换授权 LX 清单或现有音乐源；收藏、歌单和播放进度保存在本机。"
    >
      <template #form>
        <SearchBar
          v-model="query"
          :busy="searchBusy"
          :placeholder="tab === '听书' ? '搜索有声书、评书…' : '搜索歌曲、歌手…'"
          @submit="search"
        >
          <SelectMenu v-if="tab==='LX 音乐'&&lxOptions.length" :model-value="lxSource" :options="lxOptions" sr-label="LX 音源" @update:model-value="switchLx" />
          <SelectMenu
            v-else-if="tab!=='LX 音乐'&&sourceOptions.length"
            :model-value="source"
            :options="sourceOptions"
            sr-label="音源"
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
    <div v-if="tab==='LX 音乐'&&lxBundle" class="flex flex-wrap items-center gap-2 text-sm">
      <label>歌单 <select v-model="lxPlaylist" class="inp" @change="lxRows"><option value="">全部曲目</option><option v-for="item in lxBundle.catalog.playlists" :key="item.id" :value="item.id">{{item.name}}</option></select></label>
      <span class="text-dim">仅播放已审核清单中的音频，脚本不支持额外网络或账号能力。</span>
    </div>
    <p v-if="sourceNotice&&tab!=='LX 音乐'" class="text-dim text-sm" role="status">{{ sourceNotice }}</p>
      <section v-if="tab==='收藏' && savedBooks.length && chosen===-1">
        <h2 class="h-sec mb-4">收藏的有声书 · {{ savedBooks.length }}</h2>
        <MediaGrid>
          <MediaCard v-for="b in savedBooks.slice((bookPage-1)*PAGE_SIZE,bookPage*PAGE_SIZE)" :key="b.source + ':' + b.albumId"
            square :title="b.title" :cover="mediaUrl(b.artwork)" @click="openSavedBook(b)"/>
        </MediaGrid>
        <PageNav :page="bookPage" :pages="Math.ceil(savedBooks.length/PAGE_SIZE)" @change="bookPage=$event"/>
      </section>
      <div v-if="tab === '收藏' && playlists.length" class="flex gap-2 flex-wrap">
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
      <div v-if="detail" class="flex items-center gap-3">
        <button class="btn btn-ghost shrink-0" @click="back"><ArrowLeft class="size-4" />返回</button>
        <h2 class="font-bold truncate flex-1" :title="selected?.title">{{ selected?.title }}</h2>
        <button v-if="isBook" class="btn btn-soft shrink-0" :aria-pressed="hasBook" @click="saveBook">
          <Heart class="size-4" :class="hasBook&&'fill-current'"/>{{ hasBook?'已收藏':'收藏整本' }}
        </button>
      </div>
      <section v-if="detail && albumMode === 'albums' && albumTiles.length">
        <MediaGrid>
          <MediaCard
            v-for="item in albumTiles.slice((albumPage-1)*PAGE_SIZE, albumPage*PAGE_SIZE)"
            :key="item.id"
            square
            :title="item.title"
            :cover="mediaUrl(item.artwork || item.coverImg)"
            @click="openAlbumRow(item)"
          />
        </MediaGrid>
        <PageNav
          :page="albumPage"
          :pages="albumMore ? 0 : Math.ceil(albumTiles.length/PAGE_SIZE)"
          :has-next="albumMore"
          @change="showAlbums"
        />
      </section>
      <template v-if="!detail && tiles.length">
        <template v-for="group in groups" :key="group.id + tab">
          <section v-if="expanded === group.id">
            <header class="flex justify-between items-center mb-4">
              <h2 class="h-sec">{{ group.label }}</h2>
              <button class="btn btn-sm btn-ghost" @click="expanded = ''">收起</button>
            </header>
            <MediaGrid>
              <MediaCard
                v-for="item in group.items.slice((tilePage-1)*PAGE_SIZE, tilePage*PAGE_SIZE)"
                :key="group.id + ':' + tileKey(item)"
                square
                :title="item.title"
                :cover="mediaUrl(item.artwork || item.coverImg)"
                @click="select(item)"
              />
            </MediaGrid>
            <PageNav
              :page="tilePage"
              :pages="nextSheets[group.id] ? 0 : Math.ceil(group.items.length/PAGE_SIZE)"
              :has-next="!!nextSheets[group.id]"
              @change="showTiles"
            />
          </section>
          <AlbumShelf v-else :albums="group.items" :label="group.label" @choose="select" @more="expand(group.id)"/>
        </template>
      </template>
      <div v-if="pending" class="text-dim text-sm flex gap-2 items-center" role="status">
        <Loader2 class="animate-spin size-4" />正在加载{{
          pending > 1 ? ' · 剩余 ' + pending + ' 个音源' : '…'
        }}
        <button v-if="searchBusy && searchController" class="btn btn-ghost btn-sm" @click="stopSearch">停止搜索</button>
      </div>
      <p v-if="retryHint" class="text-dim text-sm">{{ retryHint }}</p>
      <div v-if="error" class="card text-dim" role="status">
        {{ error }} <button v-if="canRetry" class="btn btn-sm" @click="retry">重试</button>
      </div>
      <section v-if="rows.length" class="card">
        <header class="flex flex-wrap justify-between items-center mb-3 gap-2">
          <h2 class="h-sec truncate">
            {{ detail ? (isBook ? '选集' : '歌曲') : tab === '搜索' ? title : tab }}
            · {{ detail && isBook && detailCount > 0 ? detailCount : rows.length }}
          </h2>
          <button v-if="indexedBook && !chapterSearching" class="btn btn-soft btn-sm" :disabled="!!pending" @click="jumpBook(1,!reversed)">
            {{ orderLabel }}
          </button>
          <button class="btn btn-sm shrink-0" @click="playAll">
            <Play class="size-4" />{{ isBook?'播放本页':'播放全部' }}
          </button>
        </header>
        <div v-if="isBook && albumProgress" class="resume-bar">
          <span class="resume-icon" aria-hidden="true"><Play class="size-4" /></span>
          <span class="resume-copy">
            <small>上次听到 · {{ fmt(albumProgress.position) }}</small>
            <b class="truncate">{{ albumProgress.name || '第 ' + albumProgress.chapterId + ' 集' }}</b>
          </span>
          <button class="btn btn-soft resume-btn" :disabled="resumingBook" @click="continueListening">
            <Loader2 v-if="resumingBook" class="size-4 animate-spin" />
            <Play v-else class="size-4" />继续收听
          </button>
        </div>
        <div v-if="isBook" class="toc-tools">
          <div class="toc-search relative">
            <Search class="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
            <input
              v-model="chapterQuery"
              type="search"
              class="inp !pl-9"
              placeholder="搜索章节名或集数"
              aria-label="搜索章节名或集数"
              enterkeyhint="search"
              @keydown.enter="($event.target as HTMLInputElement).blur()"
            />
          </div>
          <div v-if="chapterQuery.trim()" class="toc-range">
            <span role="status" class="text-[12.5px] text-faint">
              已查 {{ loadedChapters.length }} 章，找到 {{ displayRows.length }} 章
              <button v-if="scanning" @click="scanning=false">停止</button>
              <button v-else-if="indexedBook ? loadedChapters.length < detailCount : more" :disabled="!!pending" class="text-primary-deep" @click="scanBook">检索剩余章节</button>
            </span>
            <button v-if="chapterQuery" class="text-sm text-primary-deep" @click="chapterQuery = ''">
              清空
            </button>
          </div>
        </div>
        <div v-if="!displayRows.length" class="empty !py-8">没有匹配的章节</div>
        <template v-else>
          <div class="track-grid">
          <div v-for="(s, i) in displayRows.slice(rowStart,rowStart+PAGE_SIZE)" :key="identity(s) + i" class="row">
            <button class="track" @click="play(rowStart+i)">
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
          </div>
          <PageNav
            :page="rowPage"
            :pages="listPages"
            :has-next="listMore"
            :jumpable="isBook"
            @change="showRows"
          />
        </template>
      </section>
      <div v-else-if="!error && !pending && !tiles.length && !(detail && albumMode === 'albums' && albumTiles.length) && !(tab==='收藏' && savedBooks.length)" class="card text-center text-dim">
        {{ emptyMessage() }}
      </div>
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
.toc-tools,
.toc-range {
  display: flex;
  gap: 10px;
  align-items: center;
  flex-wrap: wrap;
}
.toc-tools {
  margin-bottom: 14px;
}
.resume-bar {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  margin-bottom: 14px;
  padding: 10px 12px;
  border: 1px solid var(--primary-line);
  border-radius: 14px;
  background: color-mix(in oklch, var(--primary) 8%, var(--surface));
  color: var(--color-text);
}
.resume-icon {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  flex: none;
  border-radius: 50%;
  background: var(--primary);
  color: var(--on-primary);
}
.resume-copy {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.resume-copy small {
  color: var(--dim);
  font-size: 12px;
}
.resume-copy b {
  overflow: hidden;
  font-size: 14px;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.resume-btn {
  flex: none;
  height: 40px;
}
.toc-search {
  min-width: 0;
  flex: 1 1 220px;
}
.toc-search input {
  width: 100%;
  height: 44px;
  font-size: 16px;
}
.toc-range > button {
  min-height: 44px;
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
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 4px;
  }
  .sections button {
    padding: 0;
    min-height: 40px;
    justify-content: center;
    font-size: 13px;
  }
  .toc-tools {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    margin-bottom: 8px;
  }
  .toc-range {
    justify-content: space-between;
    gap: 6px;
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
@media(min-width:1024px){
 .track-grid{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:16px}
 .track-grid .row{display:grid;grid-template-columns:1fr auto auto;gap:5px;border:0}
 .track-grid .track{display:grid;grid-template-columns:minmax(0,1fr);grid-column:1/-1;gap:8px;position:relative}
 .track-grid .thumb{width:100%;border-radius:12px}
 .track-grid .track>small{position:absolute;top:7px;right:7px;color:white;background:#101824bf;padding:2px 6px;border-radius:5px}
 .track-grid .track+.ico{grid-column:2}
}
</style>
