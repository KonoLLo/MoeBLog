<script setup lang="ts">
import '@/styles/source-admin.css'
import DefaultSource from "./DefaultSource.vue"
import SourceSubscriptions from './SourceSubscriptions.vue'
import SourceLevelControl from "./SourceLevelControl.vue"
import { confirmDialog } from '@/lib/confirm'
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ChevronDown, ChevronUp, Download, Loader2, Search, Settings2, Trash2, Upload, X } from 'lucide-vue-next'
import { api, del, post, put } from '@/lib/api'
import { toast } from '@/lib/toast'
import { useSourceOrder } from './sourceOrder'
import ComicSourceOptions from './ComicSourceOptions.vue'
import SourceConfigModal from './SourceConfigModal.vue'

type FilterKey = 'all' | 'enabled' | 'disabled'

const IMAGE_MODES = [
  { value: 'direct', label: '图片直连' },
  { value: 'proxy', label: '图片走代理' },
]

interface ComicSourceRow {
  id: number
  name: string
  source_key: string
  script_size: number
  image_mode: string
  enabled: number
  is_special: number
  headers_configured: number
}

interface ComicSourceDetail extends ComicSourceRow {
  script: string
}

const emit = defineEmits<{ unauthorized: [] }>()

const SourceDiagnostics = defineAsyncComponent(() => import('./SourceDiagnostics.vue'))
const diagnosticTargets = ref<ComicSourceRow[]>([])
const optionsTarget = ref<ComicSourceRow>()
const CAPI = '/api/comic/admin'

const sources = ref<ComicSourceRow[]>([])
const loading = ref(true)
const err = ref('')

const script = ref('')
const name = ref('')
const sourceKey = ref('')
const imageMode = ref('direct')
const fileName = ref('')

const subUrl = ref('')
const importing = ref(false)
const adding = ref(false)
const modalOpen = ref(false)
const modalTab = ref<'js' | 'sub'>('js')

const filter = ref<FilterKey>('all')
const query = ref('')

/** 从 Venera 的配置订阅批量导入书源 */
async function importSub(): Promise<boolean> {
  const url = subUrl.value.trim()
  if (!url || importing.value) return false
  importing.value = true
  try {
    const r = await post<{ added: number; skipped: number; total: number }>(CAPI + '/sources/import', { url })
    toast(`订阅里有 ${r.total} 项，导入 ${r.added} 个，跳过 ${r.skipped} 个（已存在或拉不到）`, 'ok')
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

async function load() {
  loading.value = true
  err.value = ''
  try {
    const r = await api<{ sources: ComicSourceRow[] }>(CAPI + '/sources')
    sources.value = r.sources
    pruneSelected()
  } catch (e: any) {
    if (e?.status === 401) return emit('unauthorized')
    err.value = e instanceof Error ? e.message : '加载失败'
  } finally {
    loading.value = false
  }
}

const { selected, toggleSel, clearSel, pruneSelected, move, batch } = useSourceOrder(
  sources,
  CAPI + '/sources',
  '漫画源',
  load,
)

const counts = computed(() => {
  const enabled = sources.value.filter((s) => s.enabled).length
  return { all: sources.value.length, enabled, disabled: sources.value.length - enabled }
})

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  return sources.value.filter((s) => {
    if (filter.value === 'enabled' && !s.enabled) return false
    if (filter.value === 'disabled' && s.enabled) return false
    if (!q) return true
    const mode = s.image_mode === 'direct' ? '直连' : '代理'
    return (
      s.name.toLowerCase().includes(q) ||
      s.source_key.toLowerCase().includes(q) ||
      mode.includes(q)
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

function openImport() {
  modalTab.value = 'js'
  modalOpen.value = true
}

function closeModal() {
  if (adding.value || importing.value) return
  modalOpen.value = false
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && modalOpen.value) closeModal()
}

async function readFile(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0]
  if (!f) return
  script.value = await f.text()
  fileName.value = '已读入：' + f.name
  if (!name.value) name.value = f.name.replace(/\.js$/i, '').slice(0, 40)
}

async function add(): Promise<boolean> {
  if (adding.value) return false
  if (!script.value.trim()) {
    toast('先填脚本内容', 'err')
    return false
  }
  adding.value = true
  try {
    await post(CAPI + '/sources', {
      name: name.value,
      sourceKey: sourceKey.value,
      script: script.value,
      imageMode: imageMode.value,
    })
    toast('已导入', 'ok')
    script.value = ''
    name.value = ''
    sourceKey.value = ''
    fileName.value = ''
    await load()
    return true
  } catch (e) {
    toast(e instanceof Error ? e.message : '导入失败', 'err')
    return false
  } finally {
    adding.value = false
  }
}

async function submitImport() {
  const ok = modalTab.value === 'js' ? await add() : await importSub()
  if (ok) modalOpen.value = false
}

async function toggle(s: ComicSourceRow) {
  try {
    await put(CAPI + '/sources/' + s.id, { enabled: !s.enabled })
    toast(s.enabled ? '已停用' : '已启用', 'ok')
    await load()
  } catch (e) {
    toast(e instanceof Error ? e.message : '操作失败', 'err')
  }
}

async function remove(id: number) {
  if (!(await confirmDialog({ title: '删除漫画源', text: '确定删除这个漫画源？', okText: '删除', danger: true }))) return
  try {
    await del(CAPI + '/sources/' + id)
    toast('已删除', 'ok')
    await load()
  } catch (e) {
    toast(e instanceof Error ? e.message : '删除失败', 'err')
  }
}

/* ---------- 源配置 ---------- */

const configTarget = ref<ComicSourceDetail | null>(null)
const configLoadingId = ref<number | null>(null)

async function openConfig(s: ComicSourceRow) {
  if (configLoadingId.value) return
  configLoadingId.value = s.id
  try {
    const r = await api<{ source: ComicSourceDetail }>(`${CAPI}/sources/${s.id}`)
    configTarget.value = r.source
  } catch (e: any) {
    if (e?.status === 401) return emit('unauthorized')
    toast(e instanceof Error ? e.message : '加载配置失败', 'err')
  } finally {
    configLoadingId.value = null
  }
}

onMounted(() => {
  load()
  window.addEventListener('keydown', onKey)
})
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <div class="adm-src">
    <div class="src-head">
      <div class="src-head-copy">
        <p class="src-lead">支持 Venera 格式的免登录漫画源。特殊源不参与前台搜索。</p>
        <div class="src-stats" aria-label="漫画源统计">
          <span class="src-stat"><b>{{ counts.all }}</b> 个书源</span>
          <span class="src-stat"><i class="src-dot ok"></i><b>{{ counts.enabled }}</b> 个已启用</span>
          <span class="src-stat"><i class="src-dot muted"></i><b>{{ counts.disabled }}</b> 个已停用</span>
        </div>
      </div>
      <div class="src-head-actions">
        <DefaultSource kind="comic" :items="sources" />
        <SourceSubscriptions kind="comic" @changed="load" @unauthorized="emit('unauthorized')" />
        <button type="button" class="btn src-primary" @click="openImport"><Upload class="size-4" />导入源</button>
      </div>
    </div>

    <div v-if="loading" class="card flex items-center justify-center gap-2 py-16 text-faint">
      <Loader2 class="size-5 animate-spin" />加载中…
    </div>
    <div v-else-if="err" class="card empty">{{ err }}</div>

    <template v-else>
      <section class="card src-card" aria-labelledby="comic-list-title">
        <div class="src-card-head">
          <div class="src-card-title">
            <h2 id="comic-list-title">书源列表</h2>
            <span class="src-card-meta">{{ sources.length }} 个书源</span>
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
                placeholder="搜索名称或标识"
                aria-label="搜索漫画书源"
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
          <button type="button" class="src-btn" @click="diagnosticTargets = sources.filter(s => selected.has(s.id))">批量诊断</button>
          <button type="button" class="src-btn danger" @click="batch('delete')">删除</button>
          <span class="src-spacer"></span>
          <button type="button" class="src-btn" @click="clearSel">取消选择</button>
        </div>
        <div class="src-scroll" tabindex="0" role="region" aria-label="漫画书源列表">
          <table class="tbl src-tbl-comic">
            <thead>
              <tr>
                <th class="src-check-col">
                  <input
                    type="checkbox"
                    class="src-check"
                    :checked="allVisibleSelected"
                    :disabled="!filtered.length"
                    aria-label="全选当前漫画书源"
                    @change="toggleAllVisible"
                  />
                </th>
                <th>名称</th>
                <th>大小</th>
                <th>图片策略</th>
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
                <td>
                  <span class="src-name">
                    <strong :title="s.name + ' · ' + s.source_key">{{ s.name }}</strong> <SourceLevelControl :endpoint="CAPI + '/sources/' + s.id + '/special'" :name="s.name" :special="!!s.is_special" @changed="s.is_special = $event ? 1 : 0" />
                  </span>
                </td>
                <td class="src-secondary"><span class="src-muted src-num">{{ (s.script_size / 1024).toFixed(1) }} KB</span></td>
                <td class="src-status">
                  <span class="src-pill" :class="s.image_mode === 'direct' ? 'ok' : 'warn'">
                    {{ s.image_mode === 'direct' ? '直连' : '代理' }}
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
                      :disabled="s === sources[0]"
                      title="上移"
                      :aria-label="'上移 ' + s.name"
                      @click="move(s, -1)"
                    >
                      <ChevronUp class="size-3.5" />
                    </button>
                    <button
                      type="button"
                      class="src-btn icon-only"
                      :disabled="s === sources[sources.length - 1]"
                      title="下移"
                      :aria-label="'下移 ' + s.name"
                      @click="move(s, 1)"
                    >
                      <ChevronDown class="size-3.5" />
                    </button>
                    <button type="button" class="src-btn accent" aria-label="书源选项" @click="optionsTarget = s">
                      <span><span class="hidden min-[380px]:inline">书源</span>选项</span>
                    </button>
                    <button type="button" class="src-btn" @click="diagnosticTargets = [s]">诊断</button>
                    <button type="button" class="src-btn accent" title="配置" :aria-label="'配置 ' + s.name" @click="openConfig(s)">
                      <Loader2 v-if="configLoadingId === s.id" class="size-3.5 animate-spin" />
                      <Settings2 v-else class="size-3.5" />配置
                    </button>
                    <button type="button" class="src-btn danger" title="删除" :aria-label="'删除 ' + s.name" @click="remove(s.id)">
                      <Trash2 class="size-3.5" />删除
                    </button>
                  </div>
                </td>
              </tr>
              <tr v-if="!filtered.length">
                <td colspan="6" class="src-empty-cell">
                  <div class="src-empty">{{ sources.length ? '没有匹配的书源' : '还没有书源' }}</div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="src-note">
          书源脚本在浏览器的 Web Worker 里跑，拿不到 DOM。某个书源失效不影响其他书源。
        </p>
      </section>

      <details class="card src-card src-fold">
        <summary>
          <span class="src-fold-title">
            <Upload class="size-4" aria-hidden="true" />导入说明
          </span>
          <span class="src-fold-right">
            <span class="src-card-meta">JS 书源 / Venera 订阅</span>
            <ChevronDown class="size-4 src-fold-chev" aria-hidden="true" />
          </span>
        </summary>
        <div class="src-fold-body">
          <p class="src-hint">
            从订阅导入会把订阅里所有 <code>.js</code> 脚本拉下来导入，标识重复的跳过。一次最多 20 个，剩下的再点一次导入。
            导入后可在「诊断」查看脚本声明的接口，按需验证搜索、分类和正文图片。
          </p>
        </div>
      </details>
    </template>

    <div v-if="modalOpen" class="src-overlay" @click.self="closeModal">
      <div class="src-modal" role="dialog" aria-modal="true" aria-labelledby="comic-modal-title">
        <div class="src-modal-head">
          <div>
            <h2 id="comic-modal-title">导入漫画源</h2>
            <p>导入 Venera .js 书源，或从配置订阅批量拉取。</p>
          </div>
          <button type="button" class="src-modal-close" aria-label="关闭弹窗" :disabled="adding || importing" @click="closeModal">
            <X class="size-4" />
          </button>
        </div>
        <div class="src-tabs" role="tablist" aria-label="导入方式">
          <button type="button" role="tab" :aria-selected="modalTab === 'js'" @click="modalTab = 'js'">
            JS 书源
          </button>
          <button type="button" role="tab" :aria-selected="modalTab === 'sub'" @click="modalTab = 'sub'">
            订阅导入
          </button>
        </div>
        <form class="src-modal-form" @submit.prevent="submitImport">
          <div class="src-modal-body">
            <div v-show="modalTab === 'js'" class="src-tab-panel" role="tabpanel">
              <div class="src-dropzone">
                <label class="btn btn-soft">
                  选择 .js 文件
                  <input type="file" accept=".js,.txt" class="hidden" @change="readFile" />
                </label>
                <span>{{ fileName || '或直接把脚本内容粘贴到下面' }}</span>
              </div>
              <label class="field">脚本内容
                <textarea v-model="script" class="ta" placeholder="class MySource extends ComicSource { ... }"></textarea>
              </label>
              <div class="src-form-row three">
                <label class="field">名称
                  <input v-model="name" class="inp" placeholder="不超过 40 字" maxlength="40" />
                </label>
                <label class="field">标识（可空）
                  <input v-model="sourceKey" class="inp" placeholder="英文 / 数字 / 下划线" maxlength="40" spellcheck="false" />
                </label>
                <label class="field">图片策略
                  <select v-model="imageMode" class="inp">
                    <option v-for="m in IMAGE_MODES" :key="m.value" :value="m.value">{{ m.label }}</option>
                  </select>
                </label>
              </div>
              <p class="src-modal-note">
                导入后可在「诊断」查看脚本声明的接口，按需验证搜索、分类和正文图片。
              </p>
            </div>
            <div v-show="modalTab === 'sub'" class="src-tab-panel" role="tabpanel">
              <label class="field">Venera 配置订阅地址
                <input
                  v-model="subUrl"
                  class="inp"
                  inputmode="url"
                  placeholder="Venera 配置订阅地址，如 https://cdn.jsdelivr.net/gh/xxx/config@main/index.json"
                  spellcheck="false"
                />
              </label>
              <p class="src-modal-note">
                会把订阅里所有 <code>.js</code> 脚本拉下来导入，标识重复的跳过。一次最多 20 个，剩下的再点一次导入。
              </p>
            </div>
          </div>
          <div class="src-modal-foot">
            <button type="button" class="btn" :disabled="adding || importing" @click="closeModal">取消</button>
            <button
              type="submit"
              class="btn src-primary"
              :disabled="modalTab === 'js' ? adding || importing : importing || adding || !subUrl.trim()"
            >
              <Loader2 v-if="modalTab === 'js' ? adding : importing" class="size-4 animate-spin" />
              <Upload v-else-if="modalTab === 'js'" class="size-4" />
              <Download v-else class="size-4" />
              {{ modalTab === 'js' ? '导入书源' : '导入订阅' }}
            </button>
          </div>
        </form>
      </div>
    </div>

    <SourceDiagnostics v-if="diagnosticTargets.length" kind="comic" :targets="diagnosticTargets" @close="diagnosticTargets = []" />
    <ComicSourceOptions v-if="optionsTarget" :source-key="optionsTarget.source_key" :id="optionsTarget.id" :name="optionsTarget.name" @close="optionsTarget = undefined" />
    <SourceConfigModal
      v-if="configTarget"
      :api-base="CAPI"
      :source-id="configTarget.id"
      :source-name="configTarget.name"
      :initial="configTarget"
      @close="configTarget = null"
      @saved="load"
    />
  </div>
</template>
