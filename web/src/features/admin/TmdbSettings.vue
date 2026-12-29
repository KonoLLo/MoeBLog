<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { ChevronDown, Clapperboard, ExternalLink, Loader2 } from 'lucide-vue-next'
import { api, ApiError, del, put } from '@/lib/api'
import { confirmDialog } from '@/lib/confirm'
import { toast } from '@/lib/toast'

interface TmdbStatus {
  source: 'admin' | 'env' | 'none'
  kind: 'key' | 'token' | null
  hasEnv: boolean
  revision: string
}

const emit = defineEmits<{ unauthorized: [] }>()
const endpoint = '/api/video/admin/tmdb'
const sourceNames = { admin: '后台配置', env: 'Worker Secret', none: '未配置' }
type Action = 'load' | 'save' | 'clear'
const status = ref<TmdbStatus>()
const draft = ref('')
const busy = ref<Action>()
const error = ref('')
const lifetime = new AbortController()
const { signal } = lifetime
onBeforeUnmount(() => lifetime.abort())

function toggle(event: Event) {
  if ((event.currentTarget as HTMLDetailsElement).open) run('load')
  else draft.value = ''
}

async function run(action: Action) {
  if (busy.value || signal.aborted) return
  if (action === 'save' && !draft.value.trim()) return
  busy.value = action
  try {
    if (action === 'clear') {
      if (status.value?.source !== 'admin') return
      const confirmed = await confirmDialog({
        title: '清除后台 TMDB 密钥',
        text: status.value.hasEnv ? '清除后将恢复使用 Worker Secret。' : '清除后，视频首页将改用现有榜单。',
        okText: '清除密钥',
        danger: true,
      })
      if (!confirmed || signal.aborted) return
    }
    error.value = ''
    if (action === 'load') {
      status.value = undefined
      status.value = await api<TmdbStatus>(endpoint, { cache: 'no-store', signal })
      return
    }
    const request = action === 'save'
      ? put<TmdbStatus>(endpoint, { key: draft.value.trim() }, { signal })
      : del<TmdbStatus>(endpoint, { signal })
    draft.value = ''
    status.value = await request
    try { localStorage.setItem('moe.tmdb.changed', status.value.revision) } catch {}
    toast(action === 'save' ? 'TMDB 周榜验证通过，密钥已保存' : '已清除后台 TMDB 密钥', 'ok')
  } catch (e) {
    if (signal.aborted) return
    if (e instanceof ApiError && e.status === 401) emit('unauthorized')
    else error.value = e instanceof ApiError ? e.message : '请求失败，请重试'
  } finally {
    busy.value = undefined
  }
}
</script>

<template>
  <details class="card src-card src-fold" @toggle="toggle">
    <summary>
      <span class="src-fold-title">
        <Clapperboard class="size-4" aria-hidden="true" />TMDB 密钥
        <span v-if="status" class="src-pill" :class="{ ok: status.source !== 'none' }">{{ sourceNames[status.source] }}</span>
      </span>
      <span class="src-fold-right">
        <span class="src-card-meta">视频首页 · 本周热门</span>
        <ChevronDown class="size-4 src-fold-chev" aria-hidden="true" />
      </span>
    </summary>
    <div class="src-fold-body">
      <p v-if="busy === 'load'" role="status" class="src-hint">正在读取 TMDB 配置…</p>
      <template v-if="status">
        <p class="src-modal-note">
          <template v-if="status.source === 'none'">暂未配置 TMDB，视频首页使用现有榜单。</template>
          <template v-else>
            当前使用 {{ sourceNames[status.source] }} 中的 {{ status.kind === 'token' ? 'API Read Access Token' : 'API Key' }}，密钥不回显。
            <template v-if="status.source === 'env'">保存后优先使用后台密钥。</template>
            <template v-else-if="status.hasEnv">清除后恢复使用 Worker Secret。</template>
            <template v-else>清除后，视频首页将改用现有榜单。</template>
          </template>
        </p>
        <form class="mt-3 flex flex-wrap items-end gap-2" autocomplete="off" @submit.prevent="run('save')">
          <label class="field flex-[1_1_16rem]">
            {{ status.source === 'admin' ? '更新 TMDB 密钥' : 'TMDB 密钥' }}
            <input v-model="draft" class="inp" type="password" autocomplete="new-password" spellcheck="false"
              placeholder="粘贴 API Key 或访问令牌" :disabled="!!busy" required />
          </label>
          <button type="submit" class="btn src-primary" :disabled="!!busy || !draft.trim()">
            <Loader2 v-if="busy === 'save'" class="size-4 animate-spin" aria-hidden="true" />
            {{ busy === 'save' ? '验证中…' : '验证并保存' }}
          </button>
          <button v-if="status.source === 'admin'" type="button" class="src-btn danger src-field-btn"
            :disabled="!!busy" @click="run('clear')">清除后台密钥</button>
        </form>
        <p class="src-hint">
          从 <a class="inline-flex items-center gap-1 underline" href="https://www.themoviedb.org/settings/api"
            target="_blank" rel="noopener noreferrer">TMDB API 设置<ExternalLink class="size-3" aria-hidden="true" /></a>
          复制 v3 API Key 或 API Read Access Token。系统会自动识别，成功获取本周热门后才保存。
        </p>
      </template>
      <p v-if="error" role="alert" class="mt-2 text-sm text-[var(--src-bad)]">
        {{ error }}
        <button v-if="!status" type="button" class="src-btn" @click="run('load')">重新加载</button>
      </p>
    </div>
  </details>
</template>
