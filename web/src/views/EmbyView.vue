<script setup lang="ts">
import { defineAsyncComponent, ref } from 'vue'
import { ArrowLeft, ArrowUpRight, LibraryBig, Loader2, LockKeyhole, Server } from 'lucide-vue-next'
import { useEmbySession } from '@/features/emby/useEmbySession'
import EmbyServerPicker from '@/features/emby/EmbyServerPicker.vue'

const EmbyLibrary = defineAsyncComponent(() => import('@/features/emby/EmbyLibrary.vue'))
const EmbyPlayer = defineAsyncComponent(() => import('@/features/emby/EmbyPlayer.vue'))
const library = ref<InstanceType<typeof EmbyLibrary>>()
const session = useEmbySession()
const { servers, selected, server, phase, busy, error, client, follows, playing, verify, changeServer, open, back } = session
</script>

<template>
  <div class="emby-page">
    <header v-if="!playing" class="emby-heading">
      <button v-if="library?.seriesDetail" type="button" class="btn btn-ghost btn-sm" @click="library.back()">
        <ArrowLeft :size="16" />返回影库
      </button>
      <RouterLink v-else class="btn btn-ghost btn-sm" to="/video/"><ArrowLeft :size="16" />返回视频</RouterLink>
      <h1><LibraryBig :size="22" />Emby 影库</h1>
    </header>
    <div v-if="client && follows" :key="selected">
      <KeepAlive>
        <EmbyLibrary v-if="!playing" ref="library" :client="client" :follows="follows" @play="open">
          <template v-if="servers.length > 1" #server>
            <EmbyServerPicker class="flex-1 sm:w-44 sm:flex-auto" :servers="servers" :selected="selected" @change="changeServer" />
          </template>
        </EmbyLibrary>
      </KeepAlive>
      <EmbyPlayer v-if="playing" :ref="session.player" :client="client" :follows="follows" :item="playing" @back="back" />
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
        <button class="retry" @click="verify()">刷新服务器列表</button>
      </template>
      <div v-else-if="busy" class="hint" role="status"><Loader2 class="animate-spin" :size="18" />正在打开影库…</div>
      <template v-else>
        <h2>暂时无法打开影库</h2>
        <p role="alert">{{ error }}</p>
        <EmbyServerPicker v-if="servers.length > 1" :servers="servers" :selected="selected" @change="changeServer" />
        <button type="button" class="btn btn-soft" @click="verify()">重新连接</button>
      </template>
    </section>
  </div>
</template>

<style scoped>
.emby-page { min-width:0 }
.emby-heading,h1,.hint,.retry { display:flex; align-items:center; gap:10px }
.emby-heading { flex-wrap:wrap; margin-bottom:24px; gap:12px 20px }
h1 { font-weight:800; font-size:22px }
h1 svg,.symbol,.retry { color:var(--primary) }
.access {
  width:min(100%,430px); margin:clamp(28px,6vh,80px) auto; padding:clamp(20px,4vw,32px);
  display:flex; flex-direction:column; gap:16px; min-width:0
}
h2 { font-size:22px; font-weight:750 }
.access p { font-size:13px; font-weight:400; line-height:1.75; overflow-wrap:anywhere }
.access p:not([role=alert]) { color:var(--color-text-muted) }
.retry,.hint { font-size:14px; justify-content:center; gap:6px }
@media(max-width:600px) { h1 { font-size:20px } }
</style>
