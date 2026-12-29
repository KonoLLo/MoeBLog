<script setup lang="ts">
import '@/styles/source-admin.css'
import SiteSettingsPanel from './SiteSettingsPanel.vue'
import SourceSubscriptions from './SourceSubscriptions.vue'
import TmdbSettings from './TmdbSettings.vue'
import VideoSourceDiagnostics from './VideoSourceDiagnostics.vue'
import SourceLevelControl from "./SourceLevelControl.vue"
import { confirmDialog } from '@/lib/confirm'
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ChevronDown, ChevronUp, Download, Layers, Loader2, Plus, Search, Server, Trash2, X } from 'lucide-vue-next'
import { api, del, post, put } from '@/lib/api'
import { toast } from '@/lib/toast'
import { useSourceOrder } from './sourceOrder'

const filterVisited = ref(false)
const embyVisited = ref(false)
const EmbyServers = defineAsyncComponent(() => import('./EmbyServers.vue'))

type FilterKey = 'all' | 'enabled' | 'disabled'

interface VideoSite {
  id: number
  name: string
  api_url: string
  protocol: string
  enabled: number
  is_special: number
  last_latency_ms: number | null
  timeout_ms: number
}
interface ProxyRule {
  id: number
  domain: string
  referer: string | null
  origin: string | null
  user_agent: string | null
}

const emit = defineEmits<{ unauthorized: [] }>()

const VAPI = '/api/video/admin'

const sites = ref<VideoSite[]>([])
const rules = ref<ProxyRule[]>([])
const loading = ref(true)
const err = ref('')
const checking = ref(new Set<number>())

const name = ref('')
const apiUrl = ref('')
const protocol = ref('json')

const domain = ref('')
const referer = ref('')
const ruleOrigin = ref('')
const userAgent = ref('')

const subUrl = ref('')
const importing = ref(false)
const adding = ref(false)
const modalOpen = ref(false)
const modalTab = ref<'manual' | 'sub'>('manual')

const filter = ref<FilterKey>('all')
const query = ref('')

async function load(target: 'all' | 'sites' | 'rules' = 'sites') {
  loading.value = true
  err.value = ''
  try {
    const [s, r] = await Promise.all([
      target === 'rules' ? null : api<{ sites: VideoSite[] }>(VAPI + '/sites'),
      target === 'sites' ? null : api<{ rules: ProxyRule[] }>(VAPI + '/rules'),
    ])
    if (s) {
      sites.value = s.sites
      pruneSelected()
    }
    if (r) rules.value = r.rules
  } catch (e: any) {
    if (e?.status === 401) return emit('unauthorized')
    err.value = e instanceof Error ? e.message : '加载失败'
  } finally {
    loading.value = false
  }
}

const { selected, toggleSel, clearSel, pruneSelected, move, batch } = useSourceOrder(
  sites,
  VAPI + '/sites',
  '采集站',
  load,
)

const counts = computed(() => {
  const enabled = sites.value.filter((s) => s.enabled).length
  return { all: sites.value.length, enabled, disabled: sites.value.length - enabled }
})

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  return sites.value.filter((s) => {
    if (filter.value === 'enabled' && !s.enabled) return false
    if (filter.value === 'disabled' && s.enabled) return false
    if (!q) return true
    return (
      s.name.toLowerCase().includes(q) ||
      s.api_url.toLowerCase().includes(q) ||
      s.protocol.toLowerCase().includes(q)
    )
  })
})

const allVisibleSelected = computed(
  () => filtered.value.length > 0 && filtered.value.every((s) => selected.value.has(s.id)),
)

function toggleAllVisible() {
  const next = new Set(selected.value)
  if (allVisibleSelected.value) {
    for (const s of filtered.value) next.delete(s.id)
  } else {
    for (const s of filtered.value) next.add(s.id)
  }
  selected.value = next
}

watch(filtered, () => {
  const visible = new Set(filtered.value.map((s) => s.id))
  const next = new Set([...selected.value].filter((id) => visible.has(id)))
  if (next.size !== selected.value.size) selected.value = next
})

function openAdd() {
  modalTab.value = 'manual'
  modalOpen.value = true
}

function closeModal() {
  if (adding.value || importing.value) return
  modalOpen.value = false
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && modalOpen.value) closeModal()
}

async function addSite() {
  if (adding.value) return false
  if (!name.value.trim() || !apiUrl.value.trim()) {
    toast('名称和接口地址都要填', 'err')
    return false
  }
  adding.value = true
  try {
    await post(VAPI + '/sites', { name: name.value, apiUrl: apiUrl.value, protocol: protocol.value })
    name.value = ''
    apiUrl.value = ''
    toast('已添加', 'ok')
    await load()
    return true
  } catch (e) {
    toast(e instanceof Error ? e.message : '添加失败', 'err')
    return false
  } finally {
    adding.value = false
  }
}

async function toggle(s: VideoSite) {
  try {
    await post(VAPI + '/sites/batch', { ids: [s.id], action: s.enabled ? 'disable' : 'enable' })
    toast(s.enabled ? '已停用' : '已启用', 'ok')
    await load()
  } catch (e) {
    toast(e instanceof Error ? e.message : '操作失败', 'err')
  }
}

async function saveTimeout(s: VideoSite, ms: number) {
  const v = Math.min(10000, Math.max(1000, Math.trunc(ms) || 3000))
  if (v === s.timeout_ms) return
  try {
    await put(VAPI + '/sites/' + s.id + '/timeout', { timeoutMs: v })
    s.timeout_ms = v
    toast(`${s.name} 超时改为 ${(v / 1000).toFixed(1)} 秒`, 'ok')
  } catch (e) {
    toast(e instanceof Error ? e.message : '保存失败', 'err')
    await load()
  }
}

function onTimeoutChange(s: VideoSite, e: Event) {
  const el = e.target as HTMLInputElement
  const sec = Math.min(10, Math.max(1, Number(el.value) || 3))
  el.value = String(sec)
  saveTimeout(s, Math.round(sec * 1000))
}

async function check(s: VideoSite) {
  if (checking.value.has(s.id)) return
  checking.value.add(s.id)
  try {
    const r = await api<{ ok: boolean; count: number; latency: number; error?: string }>(
      VAPI + '/sites/' + s.id + '/check',
      { method: 'POST' },
    )
    const current = sites.value.find(site => site.id === s.id)
    if (current) current.last_latency_ms = r.ok ? r.latency : null
    toast(r.ok ? `可用，${r.count} 条结果，${r.latency}ms` : `不可用：${r.error}`, r.ok ? 'ok' : 'err')
  } catch (e) {
    toast(e instanceof Error ? e.message : '检测失败', 'err')
  } finally {
    checking.value.delete(s.id)
  }
}

async function removeSite(id: number) {
  if (!(await confirmDialog({ title: '删除采集站', text: '确定删除这个采集站？', okText: '删除', danger: true }))) return
  try {
    await del(VAPI + '/sites/' + id)
    toast('已删除', 'ok')
    await load()
  } catch (e) {
    toast(e instanceof Error ? e.message : '删除失败', 'err')
  }
}

/** 从 TVBox 风格的配置订阅里批量导入采集站 */
async function importSub() {
  const url = subUrl.value.trim()
  if (!url || importing.value) return false
  importing.value = true
  try {
    const r = await post<{ added: number; skipped: number; total: number }>(VAPI + '/sites/import', { url })
    toast(`订阅里有 ${r.total} 个站，导入 ${r.added} 个，跳过 ${r.skipped} 个（重复、地址无效或协议不支持）`, 'ok')
    subUrl.value = ''
    await load()
    return true
  } catch (e) {
    toast(e instanceof Error ? e.message : '导入失败', 'err')
    return false
  } finally {
    importing.value = false
  }
}

async function submitAdd() {
  const ok = modalTab.value === 'manual' ? await addSite() : await importSub()
  if (ok) modalOpen.value = false
}

async function addRule() {
  if (!domain.value.trim()) return toast('先填域名', 'err')
  try {
    await post(VAPI + '/rules', {
      domain: domain.value,
      referer: referer.value,
      origin: ruleOrigin.value,
      userAgent: userAgent.value,
    })
    domain.value = ''
    referer.value = ''
    ruleOrigin.value = ''
    userAgent.value = ''
    toast('已添加', 'ok')
    await load('rules')
  } catch (e) {
    toast(e instanceof Error ? e.message : '添加失败', 'err')
  }
}

async function removeRule(r: ProxyRule) {
  if (
    !(await confirmDialog({
      title: '删除代理规则',
      text: `确定删除 ${r.domain} 的代理规则？删掉后这个域名不再套用自定义 UA / Referer；只要还留着别的规则，它会同时被白名单挡住。`,
      okText: '删除',
      danger: true,
    }))
  )
    return
  try {
    await del(VAPI + '/rules/' + r.id)
    toast('已删除', 'ok')
    await load('rules')
  } catch (e) {
    toast(e instanceof Error ? e.message : '删除失败', 'err')
  }
}

onMounted(() => {
  load('all')
  window.addEventListener('keydown', onKey)
})
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <div class="adm-src">
    <div class="src-head">
      <div class="src-head-copy">
        <p class="src-lead">支持苹果 CMS 接口。前台搜索聚合已启用的普通源。</p>
        <div class="src-stats" aria-label="视频源统计">
          <span class="src-stat"><b>{{ counts.all }}</b> 个采集站</span>
          <span class="src-stat"><i class="src-dot ok"></i><b>{{ counts.enabled }}</b> 个已启用</span>
          <span class="src-stat"><i class="src-dot muted"></i><b>{{ counts.disabled }}</b> 个已停用</span>
        </div>
      </div>
      <div class="src-head-actions">
        <SourceSubscriptions kind="video" @changed="load()" @unauthorized="emit('unauthorized')" />
        <button type="button" class="btn src-primary" @click="openAdd"><Plus class="size-4" />添加源</button>
      </div>
    </div>

    <div v-if="loading" class="card flex items-center justify-center gap-2 py-16 text-faint">
      <Loader2 class="size-5 animate-spin" />加载中…
    </div>
    <div v-else-if="err" class="card empty">{{ err }}</div>

    <template v-else>
      <section class="card src-card" aria-labelledby="video-list-title">
        <div class="src-card-head">
          <div class="src-card-title">
            <h2 id="video-list-title">采集站列表</h2>
            <span class="src-card-meta">{{ sites.length }} 个采集站</span>
          </div>
        </div>
        <div class="src-toolbar">
          <div class="src-toolbar-left">
            <div class="src-seg" role="group" aria-label="按启用状态筛选">
              <button type="button" :aria-pressed="filter === 'all'" @click="filter = 'all'">
                全部<span class="n">{{ counts.all }}</span>
              </button>
              <button type="button" :aria-pressed="filter === 'enabled'" @click="filter = 'enabled'">
                已启用<span class="n">{{ counts.enabled }}</span>
              </button>
              <button type="button" :aria-pressed="filter === 'disabled'" @click="filter = 'disabled'">
                已停用<span class="n">{{ counts.disabled }}</span>
              </button>
            </div>
            <label class="src-search">
              <Search aria-hidden="true" />
              <input
                v-model="query"
                class="inp"
                type="search"
                placeholder="搜索名称或接口地址"
                aria-label="搜索采集站"
                autocomplete="off"
                spellcheck="false"
              />
            </label>
          </div>
        </div>
        <div v-if="selected.size" class="src-bulk" aria-live="polite">
          <span>已选 <b>{{ selected.size }}</b> 个</span>
          <button type="button" class="src-btn" @click="batch('enable')">启用</button>
          <button type="button" class="src-btn" @click="batch('disable')">停用</button>
          <VideoSourceDiagnostics :sites="sites" :selected="selected" @unauthorized="emit('unauthorized')" />
          <button type="button" class="src-btn danger" @click="batch('delete')">删除</button>
          <span class="src-spacer"></span>
          <button type="button" class="src-btn" @click="clearSel">取消选择</button>
        </div>
        <div class="src-scroll" tabindex="0" role="region" aria-label="视频采集站列表">
          <table class="tbl src-tbl-video">
            <thead>
              <tr>
                <th class="src-check-col">
                  <input
                    type="checkbox"
                    class="src-check"
                    :checked="allVisibleSelected"
                    :disabled="!filtered.length"
                    aria-label="全选当前采集站"
                    @change="toggleAllVisible"
                  />
                </th>
                <th>名称</th>
                <th>接口地址</th>
                <th>协议</th>
                <th>响应</th>
                <th>超时</th>
                <th>启用</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="s in filtered" :key="s.id">
                <td class="src-check-col">
                  <input
                    type="checkbox"
                    class="src-check"
                    :checked="selected.has(s.id)"
                    :aria-label="'选择 ' + s.name"
                    @change="toggleSel(s.id)"
                  />
                </td>
                <td><span class="src-name"><strong :title="s.name + ' · ' + s.api_url">{{ s.name }}</strong> <SourceLevelControl :endpoint="VAPI + '/sites/' + s.id + '/special'" :name="s.name" :special="!!s.is_special" @changed="s.is_special = $event ? 1 : 0" /></span></td>
                <td class="src-secondary">
                  <span class="src-mono src-ellipsis" :title="s.api_url">{{ s.api_url }}</span>
                </td>
                <td class="src-secondary"><span class="src-pill">{{ s.protocol === 'xml' ? 'XML' : 'JSON' }}</span></td>
                <td class="src-status">
                  <span class="src-pill" :class="{ ok: s.last_latency_ms != null, dot: s.last_latency_ms != null }">
                    {{ s.last_latency_ms != null ? `${s.last_latency_ms} ms` : '未检测' }}
                  </span>
                </td>
                <td>
                  <span class="src-timeout">
                    <input
                      type="number"
                      min="1"
                      max="10"
                      step="0.5"
                      :value="s.timeout_ms / 1000"
                      :aria-label="s.name + ' 单源超时（秒）'"
                      title="单源搜索超时，1–10 秒。整批耗时由最慢的源决定"
                      @change="onTimeoutChange(s, $event)"
                    />
                    <span>秒</span>
                  </span>
                </td>
                <td>
                  <button
                    type="button"
                    class="sw"
                    :class="{ on: s.enabled }"
                    role="switch"
                    :aria-checked="!!s.enabled"
                    :aria-label="'启用 ' + s.name"
                    @click="toggle(s)"
                  ><i></i></button>
                </td>
                <td>
                  <div class="src-row-actions">
                    <button
                      type="button"
                      class="src-btn icon-only"
                      :disabled="s === sites[0]"
                      title="上移"
                      :aria-label="'上移 ' + s.name"
                      @click="move(s, -1)"
                    >
                      <ChevronUp class="size-3.5" />
                    </button>
                    <button
                      type="button"
                      class="src-btn icon-only"
                      :disabled="s === sites[sites.length - 1]"
                      title="下移"
                      :aria-label="'下移 ' + s.name"
                      @click="move(s, 1)"
                    >
                      <ChevronDown class="size-3.5" />
                    </button>
                    <button type="button" class="src-btn accent" :disabled="checking.has(s.id)" @click="check(s)">
                      <template v-if="checking.has(s.id)"><Loader2 class="size-4 animate-spin" /><span class="sr-only">检测中</span></template>
                      <template v-else>检测</template>
                    </button>
                    <button type="button" class="src-btn danger" title="删除" :aria-label="'删除 ' + s.name" @click="removeSite(s.id)">
                      <Trash2 class="size-3.5" />删除
                    </button>
                  </div>
                </td>
              </tr>
              <tr v-if="!filtered.length">
                <td colspan="8" class="src-empty-cell">
                  <div class="src-empty">{{ sites.length ? '没有匹配的采集站' : '还没有采集站' }}</div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="src-note">
          搜索按每 6 个站一批并发发出，「超时」就是单源等多久（1–10 秒）。一批的总时长由这批里最慢的源决定——
          常年不通的源把超时调小或直接停用，单源失败不影响其他采集站。
        </p>
      </section>

      <details class="card src-card src-fold">
        <summary>
          <span class="src-fold-title">
            <Layers class="size-4" aria-hidden="true" />代理规则
            <span class="src-pill">{{ rules.length }} 条</span>
          </span>
          <span class="src-fold-right">
            <span class="src-card-meta">按域名注入 Referer / Origin / UA</span>
            <ChevronDown class="size-4 src-fold-chev" aria-hidden="true" />
          </span>
        </summary>
        <div class="src-fold-body">
          <div class="src-form-grid">
            <label class="field">域名
              <input v-model="domain" class="inp" placeholder="如 cdn.example.com" />
            </label>
            <label class="field">Referer（留空＝用播放地址）
              <input v-model="referer" class="inp" placeholder="https://example.com/" />
            </label>
            <label class="field">Origin（可空）
              <input v-model="ruleOrigin" class="inp" placeholder="https://example.com" />
            </label>
            <label class="field">User-Agent（留空＝用默认 Chrome）
              <input v-model="userAgent" class="inp" placeholder="某些站只认指定播放器 UA" />
            </label>
            <button type="button" class="btn btn-soft src-field-btn" @click="addRule">
              <Plus class="size-4" />添加规则
            </button>
          </div>
          <div class="src-scroll" tabindex="0" role="region" aria-label="视频代理规则列表">
            <table class="tbl src-tbl-rules">
              <thead>
                <tr>
                  <th>域名</th>
                  <th>Referer</th>
                  <th>Origin</th>
                  <th>User-Agent</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="r in rules" :key="r.id">
                  <td><span class="src-name"><strong class="src-mono-strong">{{ r.domain }}</strong></span></td>
                  <td><span class="src-mono src-ellipsis" :title="r.referer || ''">{{ r.referer || '播放地址' }}</span></td>
                  <td><span class="src-mono src-ellipsis" :title="r.origin || ''">{{ r.origin || '—' }}</span></td>
                  <td><span class="src-mono src-ellipsis" :title="r.user_agent || ''">{{ r.user_agent || '默认 Chrome' }}</span></td>
                  <td>
                    <button type="button" class="src-btn danger" @click="removeRule(r)">
                      <Trash2 class="size-3.5" />删除
                    </button>
                  </td>
                </tr>
                <tr v-if="!rules.length">
                  <td colspan="5" class="src-empty-cell">
                    <div class="src-empty">没有规则时只靠签名保护，域名不限制</div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <p class="src-hint">
            播放地址由本站签名，签名无效的请求一律拒绝。规则按域名最长匹配生效：填了任意一条，代理就只放行名单内的域名；
            Referer / Origin / User-Agent 留空则用默认值。
          </p>
        </div>
      </details>
      <details class="card src-card src-fold" @toggle="filterVisited = true">
        <summary>
          <span class="src-fold-title"><Layers class="size-4" />播放去广告</span>
          <ChevronDown class="size-4 src-fold-chev" aria-hidden="true" />
        </summary>
        <div class="p-4">
          <SiteSettingsPanel v-if="filterVisited" scope="video" @unauthorized="emit('unauthorized')" />
        </div>
      </details>
    </template>

    <TmdbSettings @unauthorized="emit('unauthorized')" />

    <details class="card src-card src-fold" @toggle="embyVisited = true">
      <summary>
        <span class="src-fold-title"><Server class="size-4" aria-hidden="true" />Emby 服务器</span>
        <span class="src-fold-right">
          <span class="src-card-meta">仅管理员可见 · 浏览器直连</span>
          <ChevronDown class="size-4 src-fold-chev" aria-hidden="true" />
        </span>
      </summary>
      <EmbyServers v-if="embyVisited" @unauthorized="emit('unauthorized')" />
    </details>

    <div v-if="modalOpen" class="src-overlay" @click.self="closeModal">
      <div class="src-modal" role="dialog" aria-modal="true" aria-labelledby="video-modal-title">
        <div class="src-modal-head">
          <div>
            <h2 id="video-modal-title">添加视频源</h2>
            <p>苹果 CMS 协议，填接口地址即可，不用写适配器。</p>
          </div>
          <button type="button" class="src-modal-close" aria-label="关闭弹窗" :disabled="adding || importing" @click="closeModal">
            <X class="size-4" />
          </button>
        </div>
        <div class="src-tabs" role="tablist" aria-label="添加方式">
          <button type="button" role="tab" :aria-selected="modalTab === 'manual'" @click="modalTab = 'manual'">
            手动添加
          </button>
          <button type="button" role="tab" :aria-selected="modalTab === 'sub'" @click="modalTab = 'sub'">
            订阅导入
          </button>
        </div>
        <form class="src-modal-form" @submit.prevent="submitAdd">
          <div class="src-modal-body">
            <div v-show="modalTab === 'manual'" class="src-tab-panel" role="tabpanel">
              <div class="src-form-row">
                <label class="field">名称
                  <input v-model="name" class="inp" placeholder="采集站名称" maxlength="40" />
                </label>
                <label class="field">协议
                  <select v-model="protocol" class="inp">
                    <option value="json">JSON</option>
                    <option value="xml">XML</option>
                  </select>
                </label>
              </div>
              <label class="field">接口地址
                <input v-model="apiUrl" class="inp" inputmode="url" placeholder="https://xxx/api.php/provide/vod/" spellcheck="false" />
              </label>
              <p v-if="protocol === 'xml'" class="src-modal-note">XML 选项用于保留旧配置，搜索和详情仍需接口返回 JSON。</p>
              <p class="src-modal-note">
                搜索走 <code>?ac=list&amp;wd=关键词</code>，详情走 <code>?ac=videolist&amp;ids=ID</code>。播放地址取
                <code>vod_play_url</code>，用 # 分集、$ 分集名和地址。
              </p>
            </div>
            <div v-show="modalTab === 'sub'" class="src-tab-panel" role="tabpanel">
              <label class="field">TVBox 配置订阅地址
                <input
                  v-model="subUrl"
                  class="inp"
                  inputmode="url"
                  placeholder="TVBox 配置订阅地址，如 https://xxx?format=0&source=full"
                  spellcheck="false"
                />
              </label>
              <p class="src-modal-note">
                一次性导入 <code>api_site</code> 或 <code>sites</code>（type 1）下的 JSON 采集站，跳过重复地址和仅支持 XML 的接口。要保存订阅或选择更新，请使用「订阅管理」。
              </p>
            </div>
          </div>
          <div class="src-modal-foot">
            <button type="button" class="btn" :disabled="adding || importing" @click="closeModal">取消</button>
            <button
              type="submit"
              class="btn src-primary"
              :disabled="modalTab === 'manual' ? adding || importing : importing || !subUrl.trim()"
            >
              <Loader2 v-if="modalTab === 'manual' ? adding : importing" class="size-4 animate-spin" />
              <Plus v-else-if="modalTab === 'manual'" class="size-4" />
              <Download v-else class="size-4" />
              {{ modalTab === 'manual' ? '添加采集站' : '导入采集站' }}
            </button>
          </div>
        </form>
      </div>
    </div>
  </div>
</template>
