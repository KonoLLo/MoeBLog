import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch, type Ref } from 'vue'
import type { EmbyServer } from '@shared/media/emby'
import { api, ApiError } from '@/lib/api'
import { RequestScope } from '@/lib/abort'
import { AUTH_CHANGED } from '@/lib/guestHint'
import { clearEmbyShelfCache } from '@/lib/embyShelfStorage'
import { within } from '@/lib/mediaRuntime'
import type { EmbyClient, EmbyAccess } from './client'
import type { EmbyItem } from './catalog'
import type EmbyPlayer from './EmbyPlayer.vue'
import { createEmbyFollows, type EmbyFollows } from './follows'

// 在影库与视频页间只记住本标签选过的服务器 ID。账号和授权随页面销毁。
let preferredServer = ''
type VideoSession = { server: null } | { server: EmbyServer; access: EmbyAccess }

export function useEmbySession(enabled: Readonly<Ref<boolean>> = ref(true), videoPage = false) {
  const servers = shallowRef<EmbyServer[]>([])
  const selected = ref('')
  const server = computed(() => servers.value.find(s => s.id === selected.value))
  const phase = ref<'loading' | 'guest' | 'unavailable' | 'ready'>('loading')
  const busy = ref(false)
  const error = ref('')
  const client = shallowRef<EmbyClient>()
  const follows = shallowRef<EmbyFollows>()
  const playing = shallowRef<EmbyItem>()
  const player = ref<InstanceType<typeof EmbyPlayer>>()
  const checking = new RequestScope()
  const loading = new RequestScope()
  const verified = ref(0)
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
    if (!enabled.value) return
    if (videoPage && background && phase.value === 'loading' && checking.signal) return
    const signal = checking.next()
    const initial = videoPage && !background && !client.value && !busy.value
    if (!background) {
      phase.value = 'loading'
      error.value = ''
    }
    try {
      let allowed: EmbyServer[]
      let access: EmbyAccess | undefined
      if (initial) {
        const preferred = preferredServer || selected.value
        const path = '/api/video/admin/emby/session' + (preferred ? '?preferred=' + encodeURIComponent(preferred) : '')
        const result = await within(signal, 10000, active =>
          api<VideoSession>(path, { signal: active, cache: 'no-store' }))
        if (signal.aborted) return
        if (result.server === null) allowed = []
        else {
          if (!result.server?.enabled || !result.server.bound || !result.access) throw new Error('影库会话无效')
          allowed = [result.server]
          access = result.access
        }
      } else {
        const result = await within(signal, 10000, active =>
          api<{ servers: EmbyServer[] }>('/api/video/admin/emby', { signal: active, cache: 'no-store' }))
        allowed = result.servers.filter(s => s.enabled && s.bound)
      }
      if (signal.aborted) return
      if (!allowed.length || (server.value && !allowed.some(s => s.id === selected.value && s.url === server.value?.url))) {
        clearEmbyShelfCache()
        disconnect()
      }
      servers.value = allowed
      if (!server.value) selected.value = (allowed.find(s => s.id === preferredServer) || allowed.find(s => s.isDefault) || allowed[0])?.id || ''
      phase.value = 'ready'
      verified.value = Date.now()
      if (server.value && !client.value && !busy.value) void connect(access)
    } catch (e) {
      if (signal.aborted) return
      disconnect()
      servers.value = []
      selected.value = ''
      phase.value = e instanceof ApiError && e.status === 401 ? 'guest' : 'unavailable'
      if (phase.value === 'guest' || (e instanceof ApiError && e.status === 409)) clearEmbyShelfCache()
      if (initial && e instanceof ApiError && e.status === 409) error.value = e.message
    }
  }

  function changeServer(event: Event) {
    const id = (event.target as HTMLSelectElement).value
    if (!id || selected.value === id || !servers.value.some(s => s.id === id)) return
    if (videoPage) checking.abort()
    clearEmbyShelfCache()
    disconnect()
    preferredServer = selected.value = id
    void connect()
  }

  async function connect(initialAccess?: EmbyAccess) {
    const target = server.value
    if (busy.value || !target) return
    const signal = loading.next()
    busy.value = true
    error.value = ''
    try {
      const path = '/api/video/admin/emby/' + encodeURIComponent(target.id) + '/access'
      const account = initialAccess ?? await within(signal, 10000, active =>
        api<EmbyAccess>(path, { signal: active, cache: 'no-store' }))
      if (signal.aborted) return
      const { EmbyClient } = await import('./client')
      if (signal.aborted || !enabled.value || server.value?.id !== target.id || server.value.url !== target.url) return
      const connection = EmbyClient.connect(target, account, () => {
        if (client.value !== connection) return
        clearEmbyShelfCache()
        disconnect()
        error.value = 'Emby 授权已失效，请在后台重新绑定账号'
      })
      follows.value = createEmbyFollows(connection)
      client.value = connection
    } catch (e) {
      if (signal.aborted) return
      if (e instanceof ApiError && e.status === 401) {
        clearEmbyShelfCache()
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
    // 直接在播放中离开页面也不能让下次进入时复用之前的进度。
    clearEmbyShelfCache()
    listTop = window.scrollY
    playing.value = item
    window.scrollTo({ top: 0, behavior: 'instant' })
  }
  async function back() {
    const current = playing.value
    await player.value?.stop()
    if (current !== playing.value) return
    playing.value = undefined
    await nextTick()
    if (!playing.value && client.value) window.scrollTo({ top: listTop, behavior: 'instant' })
  }

  function authChanged(event: StorageEvent) {
    if (event.key !== AUTH_CHANGED && event.key !== 'moe.emby.changed') return
    clearEmbyShelfCache()
    preferredServer = selected.value = ''
    leave()
    if (enabled.value) void verify()
  }
  function visibility() {
    if (enabled.value && !document.hidden && (Date.now() - verified.value > 300_000 || phase.value === 'guest')) void verify(true)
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
    if (enabled.value) void verify()
  })
  watch(enabled, active => {
    if (active) void verify()
    else { clearEmbyShelfCache(); leave() }
  }, { flush: 'sync' })
  onBeforeUnmount(() => {
    window.removeEventListener('storage', authChanged)
    window.removeEventListener('pagehide', leave)
    window.removeEventListener('pageshow', restore)
    document.removeEventListener('visibilitychange', visibility)
    leave()
  })

  return { servers, selected, server, phase, busy, error, client, follows, playing, player, verified, verify, changeServer, open, back }
}
