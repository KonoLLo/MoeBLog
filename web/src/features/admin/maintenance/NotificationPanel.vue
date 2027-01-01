<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Bell, Loader2, Send } from 'lucide-vue-next'
import { post } from '@/lib/api'
import { confirmDialog } from '@/lib/confirm'
import { toast } from '@/lib/toast'
import type { ChannelStatus } from '@shared/maintenance/overview'

const props = defineProps<{ channels: ChannelStatus }>()
const emit = defineEmits<{ unauthorized: []; refresh: [] }>()
const busy = ref<'settings' | 'test' | ''>('')
const error = ref('')
const saved = ref(props.channels)
const draft = (channels: ChannelStatus) => ({
  telegram: channels.telegram, webhook: channels.webhook,
  token: '', chat: '', url: '', clearTelegram: false, clearWebhook: false,
})
const form = ref(draft(saved.value))
const dirty = computed(() => JSON.stringify(form.value) !== JSON.stringify(draft(saved.value)))
watch(() => props.channels, channels => {
  if (!dirty.value && !busy.value) {
    saved.value = channels
    form.value = draft(channels)
  }
})

async function submit(action: 'settings' | 'test') {
  if (busy.value) return
  const reset = saved.value.invalid
  if (action === 'settings' && (reset || form.value.clearTelegram || form.value.clearWebhook)) {
    if (!await confirmDialog({
      title: reset ? '重置通知渠道？' : '清除所选渠道的凭据？',
      text: reset ? '旧的渠道配置已无法解密，保存会用当前表单替换全部旧设置。'
        : '清除后将回退到 Worker 环境变量。只想暂停通知时，取消勾选启用即可保留凭据。',
      okText: '确认保存', danger: true,
    })) return
  }
  busy.value = action
  error.value = ''
  try {
    if (action === 'settings') {
      saved.value = await post<ChannelStatus>('/api/maintenance/notify/settings', { ...form.value, reset })
      form.value = draft(saved.value)
      toast('已保存通知设置', 'ok')
    } else {
      await post('/api/maintenance/notify/test')
      toast('测试通知已发送', 'ok')
    }
    emit('refresh')
  } catch (e: any) {
    if (e?.status === 401) return emit('unauthorized')
    error.value = e instanceof Error ? e.message : '请求失败，请稍后重试'
    if (action === 'test') emit('refresh')
  } finally {
    busy.value = ''
  }
}
</script>

<template>
  <details class="card maint-fold" :open="saved.invalid">
    <summary><span class="maint-title"><Bell />告警通知</span>
      <span class="maint-state">{{ saved.invalid ? '需重新配置' : dirty ? '未保存' : [saved.telegram && 'Telegram',saved.webhook && 'Webhook'].filter(Boolean).join(' · ') || '已关闭' }}</span>
    </summary>
    <p class="mt-2 text-sm leading-relaxed text-dim">
      异常及恢复时发送通知。凭据留空沿用原值，测试会发送到所有已启用的渠道。
    </p>
    <p v-if="saved.invalid" class="mt-2 text-sm text-err" role="alert">原配置无法解密。请先核对密钥，确认无需保留旧配置后再重置。</p>
    <form class="mt-4 grid gap-4" autocomplete="off" @submit.prevent="submit('settings')">
      <fieldset class="grid min-w-0 gap-5 md:grid-cols-2" :disabled="!!busy">
        <div class="min-w-0 space-y-2">
          <label class="flex flex-wrap items-center gap-2 font-bold">
            <input v-model="form.telegram" type="checkbox" />启用 Telegram
            <small class="text-faint">{{ saved.telegramReady ? (saved.savedTelegram ? '已保存凭据' : '环境变量已配置') : '待配置' }}</small>
          </label>
          <label class="block text-sm">Bot Token
            <input v-model.trim="form.token" class="inp mt-1" type="password" autocomplete="new-password" :disabled="form.clearTelegram" maxlength="200" placeholder="仅填写新令牌" />
          </label>
          <label class="block text-sm">会话 ID
            <input v-model.trim="form.chat" class="inp mt-1" type="password" autocomplete="new-password" :disabled="form.clearTelegram" maxlength="40" placeholder="数字 ID 或 @频道名" />
          </label>
          <label v-if="saved.savedTelegram" class="flex items-center gap-2 text-xs text-dim">
            <input v-model="form.clearTelegram" type="checkbox" />保存时清除已存令牌与会话 ID
          </label>
        </div>
        <div class="min-w-0 space-y-2">
          <label class="flex flex-wrap items-center gap-2 font-bold">
            <input v-model="form.webhook" type="checkbox" />启用 Webhook
            <small class="text-faint">{{ saved.webhookReady ? (saved.savedWebhook ? '已保存地址' : '环境变量已配置') : '待配置' }}</small>
          </label>
          <label class="block text-sm">接收地址
            <input v-model.trim="form.url" class="inp mt-1" type="password" autocomplete="new-password" :disabled="form.clearWebhook" maxlength="1800" placeholder="https://…" />
          </label>
          <p class="text-xs leading-relaxed text-dim">使用默认端口的公网 HTTPS 地址。以 POST 发送 JSON，包含来源、级别、消息、时间和测试标记。</p>
          <label v-if="saved.savedWebhook" class="flex items-center gap-2 text-xs text-dim">
            <input v-model="form.clearWebhook" type="checkbox" />保存时清除已存地址
          </label>
        </div>
      </fieldset>
      <p v-if="error" class="text-sm text-err" role="alert">{{ error }}</p>
      <div class="flex flex-wrap items-center gap-2">
        <button class="btn btn-sm" type="submit" :disabled="!!busy || (!dirty && !saved.invalid)">
          <Loader2 v-if="busy === 'settings'" class="size-4 animate-spin" />{{ saved.invalid ? '重置并保存' : '保存通知设置' }}
        </button>
        <button class="btn btn-ghost btn-sm" type="button" :disabled="!!busy || dirty || saved.invalid || !(saved.telegram || saved.webhook)" @click="submit('test')">
          <Loader2 v-if="busy === 'test'" class="size-4 animate-spin" /><Send v-else class="size-4" />发送测试
        </button>
        <span v-if="dirty" class="text-xs text-faint">保存后可发送测试</span>
      </div>
    </form>
  </details>
</template>
