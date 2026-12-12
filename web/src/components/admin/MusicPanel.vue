<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Loader2, Save } from 'lucide-vue-next'
import { api, put } from '@/lib/api'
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

const SERVER_OPTIONS = SERVERS.map((s) => ({ value: s.v, label: s.n }))
const TYPE_OPTIONS = TYPES.map((t) => ({ value: t.v, label: t.n }))

const server = ref('netease')
const type = ref('playlist')
const musicId = ref('')
const fixed = ref(true)
const autoplay = ref(false)
const live2d = ref(true)

const loading = ref(true)
const err = ref('')
const saving = ref(false)

const snippet = computed(
  () => `<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/aplayer@1.10.1/dist/APlayer.min.css">
<script src="https://cdn.jsdelivr.net/npm/aplayer@1.10.1/dist/APlayer.min.js"><\/script>
<script src="https://cdn.jsdelivr.net/npm/meting@2.0.1/dist/Meting.min.js"><\/script>

<meting-js server="${server.value}" type="${type.value}"
  id="${musicId.value || '你的歌单 ID'}" fixed="true" autoplay="false">
</meting-js>`,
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
    live2d.value = cfg.live2d_enabled !== 'false'
  } catch (e: any) {
    if (e?.status === 401) return emit('unauthorized')
    err.value = e instanceof Error ? e.message : '加载失败'
  } finally {
    loading.value = false
  }
}

async function save() {
  saving.value = true
  const items: [string, string][] = [
    ['music_server', server.value],
    ['music_type', type.value],
    ['music_id', musicId.value.trim()],
    ['music_fixed', String(fixed.value)],
    ['music_autoplay', String(autoplay.value)],
    ['live2d_enabled', String(live2d.value)],
  ]
  try {
    for (const [k, v] of items) {
      await put('/api/blog/admin/config/' + k, { value: v })
    }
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
        <p>通过 meting-js 接入网易云、QQ 音乐等歌单，填歌单 ID 即可</p>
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

        <div class="kv"><span>固定在底部</span><button class="sw" :class="{ on: fixed }" @click="fixed = !fixed"><i></i></button></div>
        <div class="kv"><span>自动播放</span><button class="sw" :class="{ on: autoplay }" @click="autoplay = !autoplay"><i></i></button></div>
        <div class="kv"><span>看板娘</span><button class="sw" :class="{ on: live2d }" @click="live2d = !live2d"><i></i></button></div>
      </section>

      <section class="card p-5">
        <h3 class="h-sec mb-3">接入方式</h3>
        <p class="mb-3 text-[12.5px] leading-relaxed text-faint">
          配置保存后由页面外壳统一注入，不用每页手写。下面这段是它实际注入的内容。
        </p>
        <div class="codebox">{{ snippet }}</div>
        <p class="mt-3 border-t border-line pt-3 text-[12px] leading-relaxed text-faint">
          播放器在浏览器里跑，音频从音乐平台直连，不消耗本站请求额度，本站也不存任何音频文件。平台改接口时升级 meting 版本即可。
        </p>
      </section>
    </div>
  </div>
</template>
