<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Loader2, Save } from 'lucide-vue-next'
import { api, put } from '@/lib/api'
import { catalog } from '@/music/client'
import { toast } from '@/lib/toast'
import SelectMenu from '@/components/SelectMenu.vue'

const emit = defineEmits<{ unauthorized: [] }>()

const SERVERS = [
  { v: 'netease', n: '网易云音乐' },
  { v: 'tencent', n: 'QQ 音乐' },
  { v: 'kugou', n: '酷狗音乐' },
  { v: 'xiami', n: '虾米音乐' },
]
const TYPES = [
  { v: 'playlist', n: '歌单' },
  { v: 'song', n: '单曲' },
  { v: 'album', n: '专辑' },
  { v: 'artist', n: '歌手' },
]

const MODES = [
  { v: 'list', n: '列表循环' },
  { v: 'one', n: '单曲循环' },
  { v: 'random', n: '随机播放' },
]

const SERVER_OPTIONS = SERVERS.map((s) => ({ value: s.v, label: s.n }))
const TYPE_OPTIONS = TYPES.map((t) => ({ value: t.v, label: t.n }))
const MODE_OPTIONS = MODES.map((m) => ({ value: m.v, label: m.n }))

const server = ref('netease')
const type = ref('playlist')
const musicId = ref('')
const fixed = ref(true)
const autoplay = ref(false)
const playMode = ref('list')
const volume = ref('0.7')
const musicApi = ref('')
const tracks = ref('')
const sources = ref(catalog.map(p=>p.id))

const loading = ref(true)
const err = ref('')
const saving = ref(false)

const snippet = computed(
  () => `GET https://api.i-meto.com/meting/api
    ?server=${server.value}
    &type=${type.value}
    &id=${musicId.value || '你的歌单 ID'}
    &r=<随机数>

返回 [{ title, author, url, pic, lrc }]，侧栏播放器直接吃这个结构。`,
)

async function load() {
  loading.value = true
  err.value = ''
  try {
    const cfg = await api<Record<string, string>>('/api/site-config')
    server.value = cfg.music_server || 'netease'
    type.value = cfg.music_type || 'playlist'
    musicId.value = cfg.music_id || ''
    fixed.value = cfg.music_fixed !== 'false'
    autoplay.value = cfg.music_autoplay === 'true'
    playMode.value = MODES.some((m) => m.v === cfg.music_play_mode) ? cfg.music_play_mode : 'list'
    volume.value = cfg.music_volume || '0.7'
    musicApi.value = cfg.music_api || ''
    tracks.value = cfg.music_tracks || ''
    if (cfg.music_sources !== undefined) sources.value = catalog.filter(p=>cfg.music_sources.split(',').includes(p.id)).map(p=>p.id)
  } catch (e: any) {
    if (e?.status === 401) return emit('unauthorized')
    err.value = e instanceof Error ? e.message : '加载失败'
  } finally {
    loading.value = false
  }
}

async function save() {
  saving.value = true
  const vol = Math.max(0, Math.min(1, Number.parseFloat(volume.value) || 0.7))
  const values: Record<string, string> = {
    music_server: server.value,
    music_type: type.value,
    music_id: musicId.value.trim(),
    music_fixed: String(fixed.value),
    music_autoplay: String(autoplay.value),
    music_play_mode: playMode.value,
    music_volume: String(vol),
    music_api: musicApi.value.trim(),
    music_tracks: tracks.value.trim(),
    music_sources: sources.value.join(','),
  }
  try {
    await put('/api/blog/admin/config', { values })
    toast('已保存，刷新页面生效', 'ok')
  } catch (e) {
    toast(e instanceof Error ? e.message : '保存失败', 'err')
  } finally {
    saving.value = false
  }
}

onMounted(load)
</script>

<template>
  <div>
    <div class="adm-head">
      <div>
        <h2>音乐</h2>
        <p>设置侧栏歌单与音乐页默认音源</p>
      </div>
      <div class="adm-tools">
        <button class="btn btn-sm" :disabled="saving" @click="save">
          <Loader2 v-if="saving" class="size-4 animate-spin" />
          <Save v-else class="size-4" />
          保存
        </button>
      </div>
    </div>

    <div v-if="loading" class="card flex items-center justify-center gap-2 py-16 text-faint">
      <Loader2 class="size-5 animate-spin" />加载中…
    </div>
    <div v-else-if="err" class="card empty">{{ err }}</div>

    <div v-else class="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <section class="card p-5 xl:col-span-2">
        <h3 class="h-sec mb-3">音乐页默认音源</h3>
        <div class="flex gap-4 flex-wrap">
          <label v-for="p in catalog" :key="p.id"><input type="checkbox" v-model="sources" :value="p.id"/> {{p.name}}</label>
        </div>
        <p class="mt-3 text-sm text-dim">onemusic 1.2.0 · 访客可在本机调整。推荐和榜单跟随所选音源，听书使用酷我听书。插件按需加载，搜索及地址解析会使用 Worker 请求，音频直连。</p>
      </section>
      <section class="card p-5">
        <h3 class="h-sec mb-4">歌单配置</h3>

        <div class="field">
          <label>音乐平台</label>
          <SelectMenu v-model="server" block :options="SERVER_OPTIONS" />
        </div>

        <div class="field">
          <label>类型</label>
          <SelectMenu v-model="type" block :options="TYPE_OPTIONS" />
        </div>

        <div class="field">
          <label>歌单 ID</label>
          <input v-model="musicId" class="inp" placeholder="填你的歌单 ID" />
        </div>

        <div class="kv"><span>自动播放</span><button class="sw" :class="{ on: autoplay }" @click="autoplay = !autoplay"><i></i></button></div>
        <div class="kv"><span>固定在底部</span><button class="sw" :class="{ on: fixed }" @click="fixed = !fixed"><i></i></button></div>
        <p class="mt-2 text-[12px] leading-relaxed text-faint">
          「固定在底部」是旧 APlayer 形态的开关，现在的侧栏播放器不读它，留着只为兼容你之前的配置。
        </p>

        <div class="field mt-4">
          <label>播放模式</label>
          <SelectMenu v-model="playMode" block :options="MODE_OPTIONS" />
        </div>

        <div class="field">
          <label>默认音量（0–1）</label>
          <input v-model="volume" class="inp" type="number" min="0" max="1" step="0.1" placeholder="0.7" />
        </div>

        <div class="field">
          <label>自定义 Meting 接口</label>
          <input v-model="musicApi" class="inp" placeholder="留空用内置接口，可含 :server :type :id :r 占位符" />
        </div>

        <div class="field">
          <label>固定音源列表（优先于歌单）</label>
          <textarea
            v-model="tracks"
            class="inp min-h-32 py-2 leading-relaxed"
            placeholder="每行一首：歌名|歌手|音频地址|封面地址|歌词地址&#10;例：Example|Someone|https://cdn.example.com/a.mp3|https://cdn.example.com/a.jpg"
          ></textarea>
          <p class="mt-2 text-[12px] leading-relaxed text-faint">
            填了这里就不请求第三方歌单接口，适合放自己的 MP3 / R2 地址。音频需要 HTTPS，封面和歌词可留空。
          </p>
        </div>
      </section>

      <section class="card p-5">
        <h3 class="h-sec mb-3">数据来源</h3>
        <p class="mb-3 text-[12.5px] leading-relaxed text-faint">
          侧栏播放器是站内自己实现的，不用第三方皮肤。它按下面的方式取歌单：
        </p>
        <div class="codebox">{{ snippet }}</div>
        <p class="mt-3 border-t border-line pt-3 text-[12px] leading-relaxed text-faint">
          请求由访客浏览器直接发出，音频从音乐平台直连，不消耗本站请求额度，本站也不存任何音频文件。
          内置接口不可用时，在上方「自定义 Meting 接口」换成自己的 Meting 服务地址，或直接在「固定音源列表」里填直链。
        </p>
      </section>
    </div>
  </div>
</template>
