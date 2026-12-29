<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { SUBSCRIPTION_BATCH_SIZE as limit, type SourceSubscription } from '@shared/media/subscriptions'
import { ApiError } from '@/lib/api'
import SourceModal from './SourceModal.vue'
import { canApply, subscriptionApi, type CheckedItem, type SubscriptionKind } from './sourceSubscriptions'

const props = defineProps<{ kind: SubscriptionKind; subscription: SourceSubscription }>()
const emit = defineEmits<{ changed: []; back: []; close: []; unauthorized: [] }>()
const client = subscriptionApi(props.kind)
const controller = new AbortController()
const items = ref<CheckedItem[]>([])
const selected = ref<string[]>([])
const query = ref('')
const pageSize = 50
const shown = ref(pageSize)
const checking = ref(false)
const saving = ref(false)
const review = ref(false)
const error = ref('')
const summary = ref('')
const statuses = {
  new: ['可导入', 'info'], changed: ['有变更', 'warn'], compare: ['待比对', 'warn'],
  same: ['无变化', ''], invalid: ['不可用', 'bad'], failed: ['失败', 'bad'],
  added: ['已导入', 'ok'], updated: ['已更新', 'ok'],
}

function identifier(key: string) {
  if (key.startsWith('invalid:')) return ''
  if (props.kind === 'comic') return key
  try { return new URL(key).host } catch { return '' }
}

const filtered = computed(() => {
  const word = query.value.trim().toLowerCase()
  return word ? items.value.filter(item => (item.name + ' ' + identifier(item.key)).toLowerCase().includes(word)) : items.value
})
const available = computed(() => filtered.value.filter(canApply))
const chosen = computed(() => items.value.filter(item => canApply(item) && selected.value.includes(item.key)))
const additions = computed(() => chosen.value.filter(item => item.status === 'new').length)
watch(query, () => { shown.value = pageSize })

function report(e: unknown) {
  if (controller.signal.aborted) return
  if (e instanceof ApiError && e.status === 401) return emit('unauthorized')
  error.value = e instanceof ApiError ? e.message : '请求失败，请重新检查订阅'
}

async function check() {
  if (checking.value || saving.value) return
  checking.value = true
  items.value = []
  selected.value = []
  shown.value = pageSize
  query.value = error.value = summary.value = ''
  try {
    const data = await client.check(props.subscription.id, controller.signal)
    items.value = data.items
  } catch (e) {
    report(e)
  } finally {
    checking.value = false
  }
}
onMounted(check)
onBeforeUnmount(() => controller.abort())

async function apply() {
  const batch = chosen.value
  if (!review.value || !batch.length || saving.value) return
  saving.value = true
  error.value = summary.value = ''
  try {
    await client.apply(props.subscription.id, batch)
    const count = (status: CheckedItem['status']) => batch.filter(s => s.status === status).length
    if (count('added') || count('updated')) emit('changed')
    summary.value = `已导入 ${count('added')}，已更新 ${count('updated')}，无变化 ${count('same')}，失败 ${count('failed')}`
    if (count('failed')) summary.value += '。请查看失败原因后重新检查。'
    selected.value = []
    query.value = ''
    // 将本批结果置顶，其余项保持原顺序。
    items.value = [...batch, ...items.value.filter(item => !batch.includes(item))]
  } catch (e) {
    report(e)
  } finally {
    saving.value = review.value = false
  }
}
</script>

<template>
  <SourceModal :key="String(review)" :title="review ? '确认导入和更新' : '检查更新'"
    :busy="saving" @close="emit('close')">
    <p class="wrap-anywhere"><strong>{{ subscription.name }}</strong></p>
    <p v-if="error" role="alert" class="src-cfg-err">{{ error }}</p>
    <p v-if="checking" role="status">正在检查订阅…</p>
    <p v-else-if="!items.length && !error" class="src-empty">此订阅没有可检查的源。</p>
    <template v-if="items.length">
      <p v-if="review" class="src-modal-note">
        将导入 {{ additions }} 个新源，检查并更新 {{ chosen.length - additions }} 个已有源。
        <template v-if="chosen.length > additions">更新只替换{{ kind === 'book' ? '规则' : '脚本' }}，保留独立配置。每个源只保留上一次更新前的版本，可在订阅管理中回退。</template>
      </p>
      <template v-else>
        <p v-if="summary" role="status" class="text-sm">{{ summary }}</p>
        <input v-if="items.length > limit" v-model="query" type="search" class="inp" autocomplete="off"
          placeholder="按源名称或标识筛选" aria-label="筛选订阅项" />
        <div class="flex flex-wrap items-center gap-2">
          <span class="src-muted text-xs">共 {{ filtered.length }} 项，可选 {{ available.length }} 项，每次最多 {{ limit }} 项</span>
          <button v-if="selected.length" type="button" class="src-btn" @click="selected = []">取消选择</button>
          <button v-else-if="available.length" type="button" class="src-btn"
            @click="selected = available.slice(0, limit).map(item => item.key)">
            {{ available.length > limit ? '选前 ' + limit + ' 项' : '全选可用项' }}
          </button>
        </div>
      </template>
      <label v-for="item in review ? chosen : filtered.slice(0, shown)" :key="item.key" class="subscription-item">
        <input v-if="!review" v-model="selected" type="checkbox" class="src-check"
          :disabled="!canApply(item) || (selected.length >= limit && !selected.includes(item.key))"
          :value="item.key" />
        <span class="min-w-0 flex-1">
          <span class="flex flex-wrap items-center gap-2">
            <strong>{{ item.name || '未命名源' }}</strong>
            <span class="src-pill" :class="statuses[item.status][1]">{{ statuses[item.status][0] }}</span>
          </span>
          <span class="src-mono">{{ identifier(item.key) }}</span>
          <span class="versions src-modal-note">
            <span>当前版本 {{ item.localVersion || (item.status === 'new' ? '未导入' : '—') }}</span>
            <span>远程版本 {{ item.remoteVersion || '—' }}</span>
          </span>
          <span v-if="item.reason" class="src-modal-note" :class="{ 'src-cfg-err-inline': item.status === 'failed' }">
            {{ item.reason }}
          </span>
        </span>
      </label>
      <button v-if="!review && shown < filtered.length" type="button" class="btn" @click="shown += pageSize">
        显示更多（{{ shown }} / {{ filtered.length }}）
      </button>
    </template>
    <template #footer>
      <template v-if="review">
        <button type="button" class="btn" :disabled="saving" @click="review = false">返回选择</button>
        <button type="button" class="btn src-primary" :disabled="saving" @click="apply">
          {{ saving ? '处理中…' : '确认执行（' + chosen.length + '）' }}
        </button>
      </template>
      <template v-else>
        <button type="button" class="btn" @click="emit('back')">返回</button>
        <button type="button" class="btn" :disabled="checking" @click="check">重新检查</button>
        <button v-if="items.length" type="button" class="btn src-primary" :disabled="!chosen.length"
          @click="review = true">导入或更新（{{ chosen.length }}）</button>
      </template>
    </template>
  </SourceModal>
</template>

<style scoped>
.subscription-item {
  display: flex;
  gap: 12px;
  align-items: center;
  padding-top: 10px;
  border-top: 1px solid var(--src-line);
  overflow-wrap: anywhere;
}
.subscription-item:has(input:enabled) { cursor: pointer }
.versions { display: flex; flex-wrap: wrap; gap: 0 16px }
</style>
