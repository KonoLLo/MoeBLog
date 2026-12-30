<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { Loader2, Plus } from 'lucide-vue-next'
import { normalizeEmbyUrl, type EmbyServer } from '@shared/media/emby'
import { api, ApiError, del, post, put } from '@/lib/api'
import { confirmDialog } from '@/lib/confirm'
import { within } from '@/lib/mediaRuntime'
import { toast } from '@/lib/toast'
import { clearEmbyShelfCache } from '@/lib/embyShelfStorage'
import { bindEmby, unbindEmby } from '@/features/emby/bind'
import SourceModal from './SourceModal.vue'

const emit = defineEmits<{ unauthorized: [] }>()
const endpoint = '/api/video/admin/emby'
const servers = ref<EmbyServer[]>()
const busy = ref(false)
const error = ref('')
const editing = ref<EmbyServer>()
const name = ref('')
const url = ref('')
const checking = ref('')
const binding = ref<EmbyServer>()
const username = ref('')
const password = ref('')
const lifetime = new AbortController()
onBeforeUnmount(() => {
  lifetime.abort()
  showBinding()
})

async function run(request: () => Promise<{ servers: EmbyServer[] } | void>, message?: string) {
  if (busy.value) return false
  error.value = ''
  busy.value = true
  try {
    const result = await request()
    if (message) {
      clearEmbyShelfCache()
      // 只通知其他标签页重新验证权限，不在本地保存地址或账号。
      try { localStorage.setItem('moe.emby.changed', String(Date.now())) } catch {}
      toast(message, 'ok')
    }
    servers.value = (result ?? await read()).servers
    return true
  } catch (e) {
    if (lifetime.signal.aborted) return false
    if (e instanceof ApiError && e.status === 401) emit('unauthorized')
    else error.value = e instanceof Error ? e.message : '操作失败，请重试'
    return false
  } finally {
    busy.value = false
  }
}
const read = () => api<{ servers: EmbyServer[] }>(endpoint, { cache: 'no-store', signal: lifetime.signal })
const load = () => run(read)
onMounted(load)

function showBinding(server?: EmbyServer) {
  binding.value = server
  error.value = username.value = password.value = ''
}

async function bind() {
  const server = binding.value
  if (!server || !username.value.trim() || busy.value) return
  await run(async () => {
    const pending = bindEmby(server, username.value.trim(), password.value, lifetime.signal)
    password.value = ''
    await pending
    showBinding()
  }, '已绑定 Emby 账号')
}

async function unbind(server: EmbyServer) {
  if (await confirmDialog({
    title: '解除 Emby 账号绑定', text: '确定解除「' + server.name + '」的站内绑定？', okText: '解除绑定', danger: true,
  })) await run(() => unbindEmby(server), '已解除绑定')
}

function startEdit(server?: EmbyServer) {
  editing.value = server
  name.value = server?.name ?? ''
  url.value = server?.url ?? ''
  error.value = ''
}

function address(input: string) {
  const base = normalizeEmbyUrl(input)
  if (!base) toast('请填写 HTTPS 站点地址，去掉账号、密码、参数和片段', 'err')
  return base
}

async function save() {
  const base = address(url.value)
  if (!base) return
  const server = editing.value
  const data = { name: name.value.trim(), url: base, enabled: server?.enabled ?? true }
  const saved = server
    ? await run(() => put(endpoint + '/' + server.id, data), '已保存服务器')
    : await run(() => post(endpoint, data), '已添加服务器')
  if (saved) startEdit()
}

function toggle({ id, name, url, enabled }: EmbyServer) {
  return run(() => put(endpoint + '/' + id, { name, url, enabled: !enabled }), enabled ? '已停用' : '已启用')
}

async function remove(server: EmbyServer) {
  if (await confirmDialog({
    title: '删除 Emby 服务器', text: '确定从本站移除「' + server.name + '」？Emby 上的媒体会保留。',
    okText: '删除', danger: true,
  })) await run(() => del(endpoint + '/' + server.id), '已删除服务器')
}

// 在当前浏览器验证地址与跨域访问。只请求公开信息，不发送本站或 Emby 的登录态。
async function check(input: string, key: string) {
  const base = address(input)
  if (!base || checking.value) return
  checking.value = key
  try {
    const { res, info } = await within(lifetime.signal, 8000, async signal => {
      const res = await fetch(base + '/emby/System/Info/Public', {
        credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', redirect: 'error', signal,
      })
      return { res, info: res.ok ? await res.json().catch(() => null) : null }
    })
    if (!res.ok) return toast('连接失败，HTTP ' + res.status, 'err')
    if (typeof info?.Id !== 'string' || !info.Id.trim() || typeof info.Version !== 'string' || !info.Version.trim() ||
      typeof info.ServerName !== 'string' || !info.ServerName.trim() ||
      (info.ProductName && !/emby/i.test(info.ProductName))) {
      return toast('未识别到 Emby 服务器，请检查站点地址和反代路径', 'err')
    }
    toast('已连接 ' + info.ServerName.slice(0, 60) + ' · ' + info.Version.slice(0, 24), 'ok')
  } catch (e) {
    if (!lifetime.signal.aborted)
      toast(e instanceof Error && e.name === 'TimeoutError' ? '连接超时' : '连接失败，请检查地址、HTTPS 证书和 CORS 设置', 'err')
  } finally {
    checking.value = ''
  }
}
</script>

<template>
  <div class="src-fold-body">
    <p class="src-modal-note">
      填写 HTTPS 站点根地址或反代子路径，无需添加 /emby。跨域访问时请在 Emby 或反向代理上配置 CORS，允许本站来源。
      保存后绑定专用的非管理员 Emby 账号，登录本站后台后即可访问影库。
      解除绑定或删除服务器会清除站内绑定。如需撤销已登录的设备，请到 Emby 管理页操作。
    </p>
    <p v-if="error && !binding" role="alert" class="mt-3 text-sm">
      {{ error }}
      <button type="button" class="src-btn" :disabled="busy" @click="load">重新加载</button>
    </p>
    <p v-if="!servers && busy" class="src-hint">正在加载服务器…</p>
    <template v-if="servers">
      <form class="mt-3" @submit.prevent="save">
        <div class="src-form-row">
          <label class="field">服务器名称
            <input v-model="name" class="inp" required maxlength="40" placeholder="家庭影音" :disabled="busy" />
          </label>
          <label class="field">服务器地址
            <input v-model="url" class="inp" required maxlength="2048" type="url" placeholder="https://media.example.com"
              autocomplete="off" spellcheck="false" :disabled="busy" />
          </label>
        </div>
        <div class="mt-3 flex flex-wrap items-center gap-2">
          <button type="submit" class="btn src-primary" :disabled="busy || !name.trim() || !url.trim()">
            <Plus v-if="!editing" class="size-4" />{{ editing ? '保存修改' : '添加服务器' }}
          </button>
          <button type="button" class="btn" :disabled="!url.trim() || !!checking" @click="check(url, 'draft')">
            <Loader2 v-if="checking === 'draft'" class="size-4 animate-spin" />测试连接
          </button>
          <button v-if="editing" type="button" class="btn" :disabled="busy" @click="startEdit()">取消</button>
        </div>
        <p v-if="editing?.bound && normalizeEmbyUrl(url) !== editing.url" class="src-hint mt-2">修改地址会解除绑定，保存后请重新绑定 Emby 账号。</p>
      </form>
      <p v-if="!servers.length" class="src-hint">还没有服务器。首台启用的服务器将设为默认。</p>
      <div v-for="server in servers" :key="server.id" class="emby-row">
        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-center gap-2 text-sm">
            <strong class="break-all">{{ server.name }}</strong>
            <span v-if="server.isDefault" class="src-pill ok">默认</span>
            <span v-if="!server.enabled" class="src-pill">已停用</span>
            <span class="src-pill" :class="server.bound ? 'info' : 'warn'">{{ server.bound ? '已绑定' : '未绑定' }}</span>
          </div>
          <p class="src-hint break-all">{{ server.url }}</p>
        </div>
        <div class="src-row-actions">
          <button v-if="server.enabled" type="button" class="src-btn accent" :disabled="busy || !!editing" @click="showBinding(server)">
            {{ server.bound ? '重新绑定' : '绑定账号' }}
          </button>
          <button v-if="server.bound" type="button" class="src-btn" :disabled="busy || !!editing" @click="unbind(server)">解除绑定</button>
          <button type="button" class="src-btn accent" :disabled="!!checking" @click="check(server.url, server.id)">
            <Loader2 v-if="checking === server.id" class="size-4 animate-spin" />测试连接
          </button>
          <button v-if="server.enabled && !server.isDefault" type="button" class="src-btn" :disabled="busy || !!editing"
            @click="run(() => put(endpoint + '/' + server.id + '/default'), '已设为默认')">设为默认</button>
          <button type="button" class="src-btn" :disabled="busy || !!editing" @click="startEdit(server)">编辑</button>
          <button type="button" class="src-btn" :disabled="busy || !!editing" @click="toggle(server)">{{ server.enabled ? '停用' : '启用' }}</button>
          <button type="button" class="src-btn danger" :disabled="busy || !!editing" @click="remove(server)">删除</button>
        </div>
      </div>
    </template>
    <SourceModal v-if="binding" :title="binding.bound ? '重新绑定 Emby 账号' : '绑定 Emby 账号'"
      :busy="busy" size="sm" @submit="bind" @close="showBinding()">
      <template #description>
        <span class="break-all">{{ binding.name }} · {{ binding.url }}</span>
      </template>
      <p class="src-modal-note">请核对服务器地址并使用专用的非管理员账号。浏览器直连 Emby 验证密码，本站不保存密码。</p>
      <p v-if="error" role="alert" class="src-cfg-err">{{ error }}</p>
      <label class="field">Emby 用户名
        <input v-model="username" class="inp" required autocomplete="off" spellcheck="false" :disabled="busy" />
      </label>
      <label class="field">Emby 密码
        <input v-model="password" class="inp" type="password" autocomplete="off" :disabled="busy" />
      </label>
      <template #footer>
        <button type="button" class="btn" :disabled="busy" @click="showBinding()">取消</button>
        <button type="submit" class="btn src-primary" :disabled="busy || !username.trim()">
          <Loader2 v-if="busy" class="size-4 animate-spin" />{{ binding.bound ? '重新绑定' : '绑定账号' }}
        </button>
      </template>
    </SourceModal>
  </div>
</template>

<style scoped>
.emby-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  border-top: 1px solid var(--src-line);
  margin-top: 14px;
  padding-top: 14px;
}
.emby-row > :first-child { flex-basis: 180px }
@media (max-width: 720px) {
  .emby-row { flex-direction: column; align-items: stretch; gap: 6px }
  .emby-row > :first-child { flex-basis: auto }
  .src-btn { min-height: 40px }
}
</style>
