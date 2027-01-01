<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { Plus, Rss } from 'lucide-vue-next'
import { ApiError } from '@/lib/api'
import { cacheDeletePrefix } from '@/lib/sessionCache'
import { toast } from '@/lib/toast'
import type { SourceSubscription, SubscriptionBackup } from '@shared/media/subscriptions'
import { subscriptionApi, type SubscriptionDraft, type SubscriptionKind } from './sourceSubscriptions'
import SourceModal from './SourceModal.vue'
import SubscriptionCheck from './SubscriptionCheck.vue'

const props = defineProps<{ kind: SubscriptionKind; client?:ReturnType<typeof subscriptionApi> }>()
const emit = defineEmits<{ changed: []; unauthorized: [] }>()
const client = props.client ?? subscriptionApi(props.kind)
const label = { book: '小说源', comic: '漫画源', listen:'听书源', video: '视频源' }[props.kind]
const format = { book: '「阅读」书源 JSON', comic: 'Venera 配置 JSON', listen:'MoeSource 听书订阅', video: 'TVBox 苹果 CMS 配置 JSON' }[props.kind]
type View =
  | { page: 'list' }
  | { page: 'edit'; draft: SubscriptionDraft }
  | { page: 'remove'; subscription: SourceSubscription }
  | { page: 'rollback'; backup: SubscriptionBackup }
  | { page: 'check'; subscription: SourceSubscription }

const view = ref<View>()
const subscriptions = ref<SourceSubscription[]>([])
const backups = ref<SubscriptionBackup[]>([])
const loading = ref(false)
const saving = ref(false)
const error = ref('')
let request: AbortController | undefined
let refreshBackups = false

function close() {
  request?.abort()
  view.value = undefined
}
onBeforeUnmount(close)

function report(e: unknown) {
  if (e instanceof ApiError && e.status === 401) return emit('unauthorized')
  error.value = e instanceof ApiError || (props.kind==='listen' && e instanceof Error) ? e.message : '请求失败，请检查网络后重试'
}

async function open() {
  request?.abort()
  const { signal } = request = new AbortController()
  view.value = { page: 'list' }
  loading.value = true
  error.value = ''
  try {
    const data = await client.list(signal)
    if (signal.aborted) return
    subscriptions.value = data.subscriptions
    backups.value = data.backups
    refreshBackups = false
  } catch (e) {
    if (!signal.aborted) report(e)
  } finally {
    if (!signal.aborted) loading.value = false
  }
}

function back() {
  error.value = ''
  view.value = { page: 'list' }
  if (refreshBackups) void open()
}

function changed() {
  cacheDeletePrefix(props.kind + ':')
  refreshBackups = true
  emit('changed')
}

async function submit() {
  const current = view.value
  if (!current || saving.value) return
  saving.value = true
  error.value = ''
  try {
    if (current.page === 'edit') {
      const { subscription } = await client.save(current.draft)
      subscriptions.value = [subscription, ...subscriptions.value.filter(s => s.id !== subscription.id)]
      toast('订阅已保存', 'ok')
    } else if (current.page === 'remove') {
      await client.remove(current.subscription.id)
      subscriptions.value = subscriptions.value.filter(s => s.id !== current.subscription.id)
      toast('订阅已删除', 'ok')
    } else if (current.page === 'rollback') {
      await client.rollback(current.backup.sourceId)
      changed()
      toast('已回退到更新前的版本', 'ok')
    } else return
    back()
  } catch (e) {
    report(e)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <button type="button" class="btn subscription-trigger" aria-haspopup="dialog" @click="open">
    <Rss class="size-4" aria-hidden="true" />订阅管理
  </button>
  <SubscriptionCheck v-if="view?.page === 'check'" :kind="kind" :client="client" :subscription="view.subscription"
    @changed="changed" @back="back" @close="close" @unauthorized="emit('unauthorized')" />
  <SourceModal v-else-if="view" :key="view.page" :title="label + '订阅管理'" :busy="saving"
    @close="close" @submit="submit">
    <p v-if="error" role="alert" class="src-cfg-err">{{ error }}</p>
    <template v-if="view.page === 'list'">
      <p v-if="loading" role="status">正在读取订阅…</p>
      <template v-else-if="!error">
        <p class="src-modal-note">支持{{ format }}。点击「检查更新」可查看差异，再勾选要导入或更新的源。</p>
        <details v-if="backups.length">
          <summary class="cursor-pointer font-semibold">可回退的{{ label }}（{{ backups.length }}）</summary>
          <div v-for="b in backups" :key="b.sourceId" class="subscription-row">
            <div class="min-w-0 flex-1">
              <strong>{{ b.name }} · #{{ b.sourceId }}</strong>
              <p class="src-modal-note">更新于 {{ new Date(b.updatedAt * 1000).toLocaleString() }}</p>
            </div>
            <button type="button" class="src-btn" @click="view = { page: 'rollback', backup: b }">回退</button>
          </div>
        </details>
        <p v-if="!subscriptions.length" class="src-empty">暂无订阅，可添加{{ format }}地址。</p>
        <div v-for="s in subscriptions" :key="s.id" class="subscription-row">
          <div class="subscription-name">
            <strong>{{ s.name }}</strong>
            <p class="src-modal-note truncate">{{ s.url }}</p>
          </div>
          <div class="src-row-actions">
            <button type="button" class="src-btn accent" @click="view = { page: 'check', subscription: s }">检查更新</button>
            <button type="button" class="src-btn" @click="view = { page: 'edit', draft: { ...s } }">编辑</button>
            <button type="button" class="src-btn danger" @click="view = { page: 'remove', subscription: s }">删除</button>
          </div>
        </div>
      </template>
    </template>
    <template v-else-if="view.page === 'edit'">
      <label class="field">订阅名称
        <input v-model="view.draft.name" class="inp" required maxlength="60" :disabled="saving" />
      </label>
      <label class="field">{{ format }} 地址
        <input v-model="view.draft.url" class="inp" type="url" required maxlength="2048" :disabled="saving"
          :placeholder="kind==='listen'?'https://example.com/listen/index.json':'https://example.com/index.json'" autocomplete="off" spellcheck="false" />
      </label>
      <p v-if="kind==='listen'" class="src-modal-note">填写 MoeSource 听书页复制的 HTTPS 地址。保存后点击「检查更新」，勾选要导入的源。</p>
      <p v-else class="src-modal-note">请填写可信的公开 HTTP 或 HTTPS 地址，不要包含登录信息。保存后需手动检查更新。</p>
      <p v-if="kind === 'video'" class="src-modal-note">支持 api_site 映射、数组及 sites 中的 type 1 接口。仅解析苹果 CMS JSON，跳过 XML 接口。关联固定标识后可以跟踪换址，没有标识时只按接口地址匹配。</p>
      <p v-if="kind === 'video' && view.draft.id" class="src-modal-note">更换订阅地址将解除原有站点关联，已导入的采集站和回退备份都会保留。</p>
    </template>
    <p v-else-if="view.page === 'remove'" class="wrap-anywhere">
      删除订阅「{{ view.subscription.name }}」？已导入的源会保留。
    </p>
    <p v-else-if="view.page === 'rollback'" class="wrap-anywhere">
      将「{{ view.backup.name }}」回退到上次更新前的版本？
      <template v-if="kind === 'video'">只恢复名称、接口地址和协议，保留启用状态、源等级、排序和超时设置。</template>
      <template v-else-if="kind==='listen'">恢复上次导入的名称、服务地址和版本信息。源文件由 MoeSource 管理。</template>
      <template v-else>当前{{ kind === 'book' ? '规则' : '脚本' }}会被覆盖，独立配置会保留。</template>
    </p>
    <template #footer>
      <template v-if="view.page === 'list'">
        <button type="button" class="btn" @click="close">关闭</button>
        <button v-if="error" type="button" class="btn src-primary" @click="open">重新加载</button>
        <button v-else type="button" class="btn src-primary" :disabled="loading"
          @click="view = { page: 'edit', draft: { name: '', url: '' } }">
          <Plus class="size-4" />添加订阅
        </button>
      </template>
      <template v-else>
        <button type="button" class="btn" :disabled="saving" @click="back">取消</button>
        <button v-if="view.page === 'edit'" type="submit" class="btn src-primary"
          :disabled="saving || !view.draft.name.trim() || !view.draft.url.trim()">保存订阅</button>
        <button v-else type="submit" class="btn src-danger" :disabled="saving">
          {{ view.page === 'remove' ? '确认删除' : '确认回退' }}
        </button>
      </template>
    </template>
  </SourceModal>
</template>

<style scoped>
.subscription-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding-top: 10px;
  border-top: 1px solid var(--src-line);
  overflow-wrap: anywhere;
  min-width: 0;
}
.subscription-name { flex: 1 1 200px; min-width: 0 }
details .subscription-row { margin-top: 10px }
@media (max-width: 400px) {
  :global(.src-head-actions:has(.subscription-trigger) .src-default-pick) { flex-basis: 100% }
}
</style>
