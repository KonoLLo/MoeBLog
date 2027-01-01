<script setup lang="ts">
import { computed, ref } from 'vue'
import { Loader2 } from 'lucide-vue-next'
import { put } from '@/lib/api'
import { toast } from '@/lib/toast'
import SourceModal from './SourceModal.vue'

interface ConfigFlags {
  headers_configured: number | boolean
}
const props = defineProps<{
  apiBase: string
  sourceId: number
  sourceName: string
  initial: ConfigFlags
}>()
const emit = defineEmits<{ close: []; saved: [] }>()
const configured = ref(!!props.initial.headers_configured)
const headers = ref('')
const saving = ref(false)
const clearing = ref(false)
const busy = computed(() => saving.value || clearing.value)
const errMsg = ref('')
async function update(value: string | null) {
  const r = await put<{ ok:true; config:ConfigFlags }>(`${props.apiBase}/sources/${props.sourceId}/config`, {headers:value})
  configured.value = !!r.config.headers_configured
  headers.value = ''
  emit('saved')
}
async function save() {
  if (busy.value) return
  errMsg.value = ''
  const value = headers.value.trim()
  if (!value) { toast('没有需要保存的修改', 'info'); return }
  try {
    const parsed = JSON.parse(value)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error()
  } catch {
    errMsg.value = '请求头必须是合法的 JSON 对象，例如 {"User-Agent":"..."}'
    return
  }
  saving.value = true
  try { await update(value); toast('配置已保存', 'ok') }
  catch (e) { errMsg.value = e instanceof Error ? e.message : '保存失败'; toast(errMsg.value, 'err') }
  finally { saving.value = false }
}
async function clear() {
  if (busy.value) return
  errMsg.value = ''
  clearing.value = true
  try { await update(null); toast('已清除', 'ok') }
  catch (e) { errMsg.value = e instanceof Error ? e.message : '清除失败'; toast(errMsg.value, 'err') }
  finally { clearing.value = false }
}
</script>

<template>
  <SourceModal
    :title="sourceName + ' · 请求头'"
    description="公开请求头配置保存在服务端；留空表示不修改。"
    :busy="busy"
    @close="emit('close')"
    @submit="save"
  >
    <p class="src-hint">仅支持无需登录的内容源。只配置公开请求偏好，如 User-Agent、Accept、Referer。</p>
    <div class="src-cfg-list">
      <div class="field">
        <div class="src-cfg-label">
          <label for="src-cfg-headers">请求头（JSON）</label>
          <span class="src-pill" :class="{ok:configured,dot:configured}">{{ configured ? '已配置' : '未配置' }}</span>
          <button v-if="configured" type="button" class="src-btn danger src-cfg-clear" :disabled="busy" @click="clear">
            <Loader2 v-if="clearing" class="size-3.5 animate-spin" />清除
          </button>
        </div>
        <textarea id="src-cfg-headers" v-model="headers" class="ta src-cfg-ta" :placeholder="configured ? '已配置，留空不修改；填写则覆盖' : '{&quot;User-Agent&quot;:&quot;...&quot;}'" autocomplete="off" spellcheck="false"></textarea>
      </div>
    </div>

    <p v-if="errMsg" class="src-cfg-err" role="alert">{{ errMsg }}</p>

    <template #footer>
      <button type="button" class="btn" :disabled="busy" @click="emit('close')">关闭</button>
      <span class="src-spacer"></span>
      <button type="submit" class="btn src-primary" :disabled="busy">
        <Loader2 v-if="saving" class="size-4 animate-spin" />保存配置
      </button>
    </template>
  </SourceModal>
</template>
