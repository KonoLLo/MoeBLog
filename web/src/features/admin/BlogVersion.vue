<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { CircleCheck, GitBranch, RefreshCw } from 'lucide-vue-next'
import { PROJECT_REPOSITORY } from '@/lib/siteConfig'

declare const __BUILD_REV__: string
const current = /^[a-f\d]{7,40}$/i.test(__BUILD_REV__) ? __BUILD_REV__.toLowerCase() : ''
const key = 'moeblog.main.version'
const latest = ref('')
const busy = ref(false)
const failed = ref(false)
const controller = new AbortController()
const matches = computed(() => !!current && latest.value.startsWith(current))
const status = computed(() => {
  if (busy.value) return '正在检查…'
  if (failed.value) return '暂时无法获取最新版本'
  if (!current) return '构建时未记录版本'
  return matches.value ? '已是最新版' : '与官方最新版不同'
})

async function check() {
  if (busy.value) return
  busy.value = true
  failed.value = false
  try {
    const response = await fetch('https://api.github.com/repos/KonoLLo/MoeBLog/git/ref/heads/main', {
      credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
    })
    if (!response.ok) throw Error()
    const sha = (await response.json())?.object?.sha
    if (typeof sha !== 'string' || !/^[a-f\d]{40}$/.test(sha)) throw Error()
    latest.value = sha
    try { localStorage.setItem(key, JSON.stringify({ current, sha, at: Date.now() })) } catch { /* 无缓存也可手动检查 */ }
  } catch {
    failed.value = true
    latest.value = ''
  } finally { busy.value = false }
}
onMounted(() => {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || 'null')
    const age = Date.now() - saved?.at
    if (saved?.current === current && age >= 0 && age < 3600000 && typeof saved.sha === 'string' && /^[a-f\d]{40}$/.test(saved.sha)) {
      latest.value = saved.sha
      return
    }
  } catch { /* 首次检查 */ }
  void check()
})
onBeforeUnmount(() => controller.abort())
</script>

<template>
  <section class="mt-6 border-t border-line pt-4" aria-label="博客版本">
    <div class="adm-recent-head flex-wrap gap-2">
      <h2>博客版本</h2>
      <button type="button" class="adm-link" :disabled="busy" @click="check">
        <RefreshCw class="size-4" :class="{ 'animate-spin': busy }" />检查更新
      </button>
    </div>
    <div class="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-dim">
      <span role="status" class="inline-flex items-center gap-1.5 font-medium" :class="{ 'text-primary': matches }">
        <CircleCheck v-if="matches && !busy" class="size-4" /><GitBranch v-else class="size-4" />{{ status }}
      </span>
      <span :title="current">当前 {{ current.slice(0, 8) || '未知' }}</span>
      <a :href="PROJECT_REPOSITORY + '/commits/main/'" target="_blank" rel="noopener noreferrer"
        class="adm-link" :title="latest">{{ latest ? 'main ' + latest.slice(0, 8) : '查看更新记录' }}</a>
    </div>
  </section>
</template>
