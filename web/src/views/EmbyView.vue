<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { ArrowLeft, ArrowUpRight, LibraryBig, Loader2, LockKeyhole, Server, Settings2 } from 'lucide-vue-next'
import type { EmbyServer } from '@shared/media/emby'
import { api, ApiError } from '@/lib/api'
import { RequestScope } from '@/lib/abort'
import { AUTH_CHANGED } from '@/lib/guestHint'
import { within } from '@/lib/mediaRuntime'
import { EmbyClient, type EmbyAccess } from '@/features/emby/client'
import type { EmbyItem } from '@/features/emby/catalog'
import { createEmbyFollows, type EmbyFollows } from '@/features/emby/follows'

const EmbyLibrary = defineAsyncComponent(() => import('@/features/emby/EmbyLibrary.vue'))
const EmbyPlayer = defineAsyncComponent(() => import('@/features/emby/EmbyPlayer.vue'))

const servers = shallowRef<EmbyServer[]>([])
const selected = ref('')
const server = computed(() => servers.value.find(s => s.id === selected.value))
const phase = ref<'loading' | 'guest' | 'unavailable' | 'ready'>('loading')
const busy = ref(false)
const error = ref('')
const client = shallowRef<EmbyClient>()
const follows = shallowRef<EmbyFollows>()
const playing = shallowRef<EmbyItem>()
const library = ref<InstanceType<typeof EmbyLibrary>>()
const player = ref<InstanceType<typeof EmbyPlayer>>()
const checking = new RequestScope()
const loading = new RequestScope()
let verified = 0
let listTop = 0

function disconnect() {
  loading.abort()
  busy.value = false
  error.value = ''
  void player.value?.stop()
  playing.value = undefined
  follows.value?.dispose()
  follows.value = undefined
  client.value?.forget()
  client.value = undefined
}

async function verify(background = false) {
  const signal = checking.next()
  if (!background) {
    phase.value = 'loading'
    error.value = ''
  }
  try {
    const result = await within(signal, 10000, active =>
      api<{ servers: EmbyServer[] }>('/api/video/admin/emby', { signal: active, cache: 'no-store' }))
    if (signal.aborted) return
    const allowed = result.servers.filter(s => s.enabled && s.bound)
    if (server.value && !allowed.some(s => s.id === selected.value && s.url === server.value?.url)) disconnect()
    servers.value = allowed
    if (!server.value) selected.value = (allowed.find(s => s.isDefault) || allowed[0])?.id || ''
    phase.value = 'ready'
    verified = Date.now()
    if (server.value && !client.value && !busy.value) void connect()
  } catch (e) {
    if (signal.aborted) return
    disconnect()
    servers.value = []
    selected.value = ''
    phase.value = e instanceof ApiError && e.status === 401 ? 'guest' : 'unavailable'
  }
}

function changeServer(event: Event) {
  disconnect()
  selected.value = (event.target as HTMLSelectElement).value
  void connect()
}

async function connect() {
  const target = server.value
  if (busy.value || !target) return
  const signal = loading.next()
  busy.value = true
  error.value = ''
  try {
    const path = '/api/video/admin/emby/' + encodeURIComponent(target.id) + '/access'
    const account = await within(signal, 10000, active => api<EmbyAccess>(path, { signal: active, cache: 'no-store' }))
    if (signal.aborted) return
    const connection = EmbyClient.connect(target, account, () => {
      if (client.value !== connection) return
      disconnect()
      error.value = 'Emby 授权已失效，请在后台重新绑定账号'
    })
    follows.value = createEmbyFollows(connection)
    client.value = connection
  } catch (e) {
    if (signal.aborted) return
    if (e instanceof ApiError && e.status === 401) {
      servers.value = []
      selected.value = ''
      phase.value = 'guest'
    } else {
      error.value = e instanceof ApiError ? e.message : '无法连接影库，请稍后重试'
    }
  } finally {
    if (!signal.aborted) busy.value = false
  }
}

function open(item: EmbyItem) {
  if (!client.value) return
  listTop = window.scrollY
  playing.value = item
  window.scrollTo(0, 0)
}
async function back() {
  const current = playing.value
  await player.value?.stop()
  if (current !== playing.value) return
  playing.value = undefined
  await nextTick()
  window.scrollTo(0, listTop)
}

function authChanged(event: StorageEvent) {
  if (event.key !== AUTH_CHANGED && event.key !== 'moe.emby.changed') return
  disconnect()
  servers.value = []
  void verify()
}
function visibility() {
  if (!document.hidden && (Date.now() - verified > 300_000 || phase.value === 'guest' ||
      (phase.value === 'ready' && !server.value))) void verify(true)
}
function leave() {
  checking.abort()
  disconnect()
  phase.value = 'loading'
  servers.value = []
}
function restore(event: PageTransitionEvent) {
  if (event.persisted) void verify()
}
onMounted(() => {
  window.addEventListener('storage', authChanged)
  window.addEventListener('pagehide', leave)
  window.addEventListener('pageshow', restore)
  document.addEventListener('visibilitychange', visibility)
  void verify()
})
onBeforeUnmount(() => {
  window.removeEventListener('storage', authChanged)
  window.removeEventListener('pagehide', leave)
  window.removeEventListener('pageshow', restore)
  document.removeEventListener('visibilitychange', visibility)
  leave()
})
</script>

<template>
  <div class="emby-page">
    <header v-if="!playing" class="emby-heading">
      <button v-if="library?.seriesDetail" type="button" class="btn btn-ghost btn-sm" @click="library.back()">
        <ArrowLeft :size="16" />返回影库
      </button>
      <RouterLink v-else class="btn btn-ghost btn-sm" to="/video/"><ArrowLeft :size="16" />返回视频</RouterLink>
      <h1><LibraryBig :size="22" />Emby 影库</h1>
      <div v-if="server && phase === 'ready'" class="account">
        <span v-if="client" :title="client.name">{{ client.name }}</span>
        <select v-if="servers.length > 1" class="inp" aria-label="选择影库服务器" :value="selected" @change="changeServer">
          <option v-for="entry in servers" :key="entry.id" :value="entry.id">{{ entry.name }}</option>
        </select>
        <span v-else>{{ server.name }}</span>
        <a class="btn btn-soft btn-sm" href="/admin/?tab=vsites" target="_blank" rel="noopener noreferrer">
          <Settings2 :size="16" />管理服务器
        </a>
      </div>
    </header>
    <div v-if="client && follows" :key="selected">
      <KeepAlive>
        <EmbyLibrary v-if="!playing" ref="library" :client="client" :follows="follows" @play="open" />
      </KeepAlive>
      <EmbyPlayer v-if="playing" ref="player" :client="client" :follows="follows" :item="playing" :server-name="server?.name" @back="back" />
    </div>
    <section v-else class="card access">
      <div v-if="phase === 'loading'" class="hint" role="status"><Loader2 class="animate-spin" :size="18" />正在读取影库设置…</div>
      <template v-else-if="phase === 'guest'">
        <LockKeyhole class="symbol" :size="28" />
        <h2>私人影库</h2>
        <p>此影库仅对站点管理员开放。在新标签页登录后台后即可访问。</p>
        <a class="btn btn-primary" href="/admin/" target="_blank" rel="noopener noreferrer">登录后台<ArrowUpRight :size="15" /></a>
        <button class="retry" @click="verify()">已登录，重新检查</button>
      </template>
      <template v-else-if="phase === 'unavailable'">
        <h2>暂时无法读取影库设置</h2>
        <p>请检查站点连接，稍后重试。</p>
        <button class="btn btn-soft" @click="verify()">重试</button>
      </template>
      <template v-else-if="!server">
        <Server class="symbol" :size="28" />
        <h2>还没有可用的服务器</h2>
        <p>在后台的「媒体资源 → 视频源」里启用 Emby 服务器，并绑定一个有观看权限的账号。</p>
        <a class="btn btn-primary" href="/admin/?tab=vsites" target="_blank" rel="noopener noreferrer">
          <Settings2 :size="16" />管理服务器<ArrowUpRight :size="15" />
        </a>
        <button class="retry" @click="verify()">刷新服务器列表</button>
      </template>
      <div v-else-if="busy" class="hint" role="status"><Loader2 class="animate-spin" :size="18" />正在打开影库…</div>
      <template v-else>
        <h2>暂时无法打开影库</h2>
        <p role="alert">{{ error }}</p>
        <button type="button" class="btn btn-soft" @click="verify()">重新连接</button>
      </template>
    </section>
  </div>
</template>

<style scoped>
.emby-page { min-width:0 }
.emby-heading,.account,h1,.hint,.retry { display:flex; align-items:center; gap:10px }
.emby-heading { flex-wrap:wrap; margin-bottom:24px; gap:12px 20px }
h1 { font-weight:800; font-size:22px }
h1 svg,.symbol,.retry { color:var(--primary) }
.account { margin-left:auto; min-width:0 }
.account span { font-size:14px; color:var(--color-text-muted); overflow:hidden; white-space:nowrap; text-overflow:ellipsis }
.account a { flex:none }
.account select { max-width:200px; min-width:0; flex:1; width:auto }
.access { width:min(100%,430px); margin:clamp(28px,6vh,80px) auto; padding:clamp(20px,4vw,32px) }
.access { display:flex; flex-direction:column; gap:16px; min-width:0 }
.inp { width:100%; font-weight:400; min-height:44px }
h2 { font-size:22px; font-weight:750 }
.access p { font-size:13px; font-weight:400; line-height:1.75; overflow-wrap:anywhere }
.access p:not([role=alert]) { color:var(--color-text-muted) }
.retry,.hint { font-size:14px; justify-content:center; gap:6px }
@media(max-width:600px) { .account { justify-content:space-between; width:100% } h1 { font-size:20px } }
</style>
