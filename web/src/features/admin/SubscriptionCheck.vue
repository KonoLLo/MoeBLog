<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { SUBSCRIPTION_BATCH_SIZE as limit, type SourceSubscription } from '@shared/media/subscriptions'
import { ApiError } from '@/lib/api'
import SourceModal from './SourceModal.vue'
import SubscriptionLine from './SubscriptionLine.vue'
import { canApply, subscriptionApi, type CheckedItem, type SubscriptionKind } from './sourceSubscriptions'

const props = defineProps<{ kind: SubscriptionKind; client:ReturnType<typeof subscriptionApi>; subscription: SourceSubscription }>()
const emit = defineEmits<{ changed: []; back: []; close: []; unauthorized: [] }>()
const client = props.client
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
  new: ['可导入', 'info'], changed: ['有变更', 'warn'], compare: props.kind === 'video' ? ['可关联', 'info'] : ['待比对', 'warn'],
  same: ['无变化', ''], invalid: ['不可用', 'bad'], failed: ['失败', 'bad'],
  added: ['已导入', 'ok'], updated: ['已更新', 'ok'],
}

function identifier(key: string) {
  if (key.startsWith('invalid:')) return ''
  if (props.kind === 'video') return key.startsWith('key:') ? key.slice(4) : ''
  if (props.kind === 'comic' || props.kind === 'listen') return key
  try { return new URL(key).host } catch { return '' }
}

const filtered = computed(() => {
  const word = query.value.trim().toLowerCase()
  return word ? items.value.filter(item => {
    const fields = [item.name, identifier(item.key)]
    if (props.kind === 'video') fields.push(item.localVersion, item.remoteVersion)
    return fields.join(' ').toLowerCase().includes(word)
  }) : items.value
})
const available = computed(() => filtered.value.filter(canApply))
const chosen = computed(() => items.value.filter(item => canApply(item) && selected.value.includes(item.key)))
const additions = computed(() => chosen.value.filter(item => item.status === 'new').length)
const links = computed(() => props.kind === 'video' ? chosen.value.filter(item => item.status === 'compare').length : 0)
const updates = computed(() => chosen.value.length - additions.value - links.value)
watch(query, () => { shown.value = pageSize })

function report(e: unknown) {
  if (controller.signal.aborted) return
  if (e instanceof ApiError && e.status === 401) return emit('unauthorized')
  error.value = e instanceof ApiError || (props.kind==='listen' && e instanceof Error) ? e.message : '请求失败，请重新检查订阅'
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
    const same = props.kind === 'video' ? '已关联' : '无变化'
    summary.value = `已导入 ${count('added')}，已更新 ${count('updated')}，${same} ${count('same')}，失败 ${count('failed')}`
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
  <SourceModal :key="String(review)" :title="review ? '确认所选操作' : '检查更新'"
    :busy="saving" @close="emit('close')">
    <p class="wrap-anywhere"><strong>{{ subscription.name }}</strong></p>
    <p v-if="error" role="alert" class="src-cfg-err">{{ error }}</p>
    <p v-if="checking" role="status">正在检查订阅…</p>
    <p v-else-if="!items.length && !error" class="src-empty">此订阅没有可检查的源。</p>
    <template v-if="items.length">
      <p v-if="review" class="src-modal-note">
        将导入 {{ additions }} 个新源，检查并更新 {{ updates }} 个已有源。
        <template v-if="links">另有 {{ links }} 个已有源只关联标识，保留原配置和备份。</template>
        <template v-if="kind === 'video' && additions">新源默认启用，设为普通源。</template>
        <template v-if="updates">
          <template v-if="kind === 'video'">更新只替换名称、接口地址和协议，保留启用状态、源等级、排序和超时设置。</template>
          <template v-else-if="kind==='listen'">更新名称、服务地址和版本信息，保留启用状态、源等级和排序。</template>
          <template v-else>更新只替换{{ kind === 'book' ? '规则' : '脚本' }}，保留独立配置。</template>
          每个源只保留上一次更新前的版本，可在订阅管理中回退。
        </template>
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
        <span class="subscription-info">
          <span class="flex flex-wrap items-center gap-2">
            <strong>{{ item.name || '未命名源' }}</strong>
            <span class="src-pill" :class="statuses[item.status][1]">{{ statuses[item.status][0] }}</span>
          </span>
          <span v-if="identifier(item.key)" class="src-mono">{{ identifier(item.key) }}</span>
          <span v-if="kind === 'video'" class="grid grid-cols-1 gap-1 src-modal-note">
            <SubscriptionLine v-if="item.localVersion && item.localVersion === item.remoteVersion"
              prefix="本地与订阅" :text="item.localVersion" />
            <template v-else>
              <SubscriptionLine v-if="item.localVersion" prefix="本地" :text="item.localVersion" />
              <SubscriptionLine v-if="item.remoteVersion" prefix="订阅" :text="item.remoteVersion" />
            </template>
          </span>
          <span v-else class="versions src-modal-note">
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
          @click="review = true">{{ kind === 'video' ? '核对所选项' : '导入或更新' }}（{{ chosen.length }}）</button>
      </template>
    </template>
  </SourceModal>
</template>

<style scoped>
.subscription-item {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  padding-top: 10px;
  border-top: 1px solid var(--src-line);
  overflow-wrap: anywhere;
}
.subscription-item .src-check { margin: 1px 0 0 }
.subscription-info {
  flex: 1;
  min-width: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 4px;
}
.subscription-item:has(input:enabled) { cursor: pointer }
.versions { display: flex; flex-wrap: wrap; gap: 0 16px }
</style>
