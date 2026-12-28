<script setup lang="ts">
import DefaultSource from "./DefaultSource.vue"
import SourceLevelControl from "./SourceLevelControl.vue"
import { confirmDialog } from '@/lib/confirm'
import { computed, onMounted, ref, watch } from 'vue'
import { ChevronDown, ChevronUp, Loader2, Plus, Search, Settings2, Trash2, Upload } from 'lucide-vue-next'
import { api, del, post, put } from '@/lib/api'
import { toast } from '@/lib/toast'
import { bookDiagnosticsCsv,isBookAnomaly,readBookDiagnostics,type BookDiagnostic } from '@/lib/bookDiagnostics'
import BookRuleEditor from './BookRuleEditor.vue'
import BookSourceChecks from './BookSourceChecks.vue'
import { useSourceOrder } from '@/lib/sourceOrder'
import SourceConfigModal from '@/components/admin/SourceConfigModal.vue'
import SourceModal from './SourceModal.vue'

type FilterKey = 'all' | 'enabled' | 'disabled'
type ModalTab = 'file' | 'paste'

interface BookSourceRow {
  id: number
  name: string
  source_url: string
  rule_size: number
  enabled: number
  is_special: number
  headers_configured: number
  cookie_configured: number
  token_configured: number
  account_configured: number
  password_configured: number
}

type BookSourceDetail = BookSourceRow

const emit = defineEmits<{ unauthorized: [] }>()

const BAPI = '/api/read/admin'

const sources = ref<BookSourceRow[]>([])
const checks=ref<InstanceType<typeof BookSourceChecks>>()
const checking=ref(false)
const editor=ref<BookSourceRow>()
const exceptionsOnly=ref(false)
function editRule(id:number){editor.value=sources.value.find(s=>s.id===id)}
async function disableAfterCheck(id:number){
  const source=sources.value.find(s=>s.id===id)
  if(!source?.enabled || checking.value)return
  if(await confirmDialog({title:'手动停用书源',text:'确定停用「'+source.name+'」？前台将不再使用该源。',okText:'停用',danger:true}))
    await toggle(source)
}
const diagnosticRows=ref<BookDiagnostic[]>([])
const diagnosticSource=ref(0)
const diagnosticNames=computed(()=>new Map(sources.value.map(s=>[s.id,s.name])))
const diagnosticVisible=computed(()=>diagnosticRows.value.filter(r=>diagnosticNames.value.has(r.source)&&
  (!diagnosticSource.value||r.source===diagnosticSource.value)&&(!exceptionsOnly.value||isBookAnomaly(r.state))))
function refreshDiagnostics(){diagnosticRows.value=readBookDiagnostics()}
function exportDiagnostics(){
  refreshDiagnostics()
  const rows=diagnosticVisible.value
  if(!rows.length)return toast('本次会话暂无诊断记录','info')
  const link=document.createElement('a')
  const url=URL.createObjectURL(new Blob([bookDiagnosticsCsv(rows)],{type:'text/csv;charset=utf-8'}))
  link.href=url
  link.download='book-diagnostics.csv'
  link.click()
  setTimeout(()=>URL.revokeObjectURL(url),15000)
}
const loading = ref(true)
const err = ref('')

const json = ref('')
const fileName = ref('')

const modalOpen = ref(false)
const modalTab = ref<ModalTab>('file')
const submitting = ref(false)
type ImportIssue = { row: number; reason: string }
type ImportMapping={row:number;sourceId:number|null;status:'added'|'existing'|'skipped';at:number}
type ImportResult = { added: number; skipped: number; issues?: ImportIssue[]; warnings?: ImportIssue[]; mapping?:ImportMapping[];mappingTruncated?:boolean }
const importResult = ref<ImportResult>()
function exportImportMapping(){
  const rows=(importResult.value?.mapping||[]).filter(r=>Number.isSafeInteger(r.row)&&r.row>0&&
    (r.sourceId===null||Number.isSafeInteger(r.sourceId)&&r.sourceId>0)&&
    ['added','existing','skipped'].includes(r.status)&&Number.isSafeInteger(r.at)&&r.at>0)
  if(!rows.length)return toast('本次导入暂无编号记录','info')
  const csv=['row,source_id,import_status,imported_at_ms',...rows.map(r=>[r.row,r.sourceId??'',r.status,r.at].join(','))].join('\n')+'\n'
  const link=document.createElement('a')
  const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}))
  link.href=url
  link.download='book-import-mapping.csv'
  link.click()
  setTimeout(()=>URL.revokeObjectURL(url),15000)
}

const filter = ref<FilterKey>('all')
const query = ref('')

async function load() {
  loading.value = true
  err.value = ''
  try {
    const r = await api<{ sources: BookSourceRow[] }>(BAPI + '/sources')
    sources.value = r.sources
    refreshDiagnostics()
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
  BAPI + '/sources',
  '书源',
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
    return s.name.toLowerCase().includes(q) || s.source_url.toLowerCase().includes(q)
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
  modalTab.value = 'file'
  modalOpen.value = true
}

function closeModal() {
  if (submitting.value) return
  modalOpen.value = false
}

async function readFile(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0]
  if (!f) return
  json.value = await f.text()
  fileName.value = '已读入：' + f.name
}

async function add(): Promise<boolean> {
  if (submitting.value) return false
  const raw = json.value.trim()
  if (!raw) {
    toast('先填 JSON 内容', 'err')
    return false
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    toast('JSON 格式不对', 'err')
    return false
  }
  submitting.value = true
  try {
    const r = await post<ImportResult>(BAPI + '/sources', {
      sources: Array.isArray(parsed) ? parsed : [parsed],
    })
    importResult.value = r
    toast(`导入 ${r.added} 个，跳过 ${r.skipped} 个`, r.added ? 'ok' : 'info')
    json.value = ''
    fileName.value = ''
    await load()
    return true
  } catch (e) {
    toast(e instanceof Error ? e.message : '导入失败', 'err')
    return false
  } finally {
    submitting.value = false
  }
}

async function submitImport() {
  const ok = await add()
  if (ok) modalOpen.value = false
}

async function toggle(s: BookSourceRow) {
  try {
    await put(BAPI + '/sources/' + s.id, { enabled: !s.enabled })
    toast(s.enabled ? '已停用' : '已启用', 'ok')
    await load()
  } catch (e) {
    toast(e instanceof Error ? e.message : '操作失败', 'err')
  }
}

async function remove(id: number) {
  if (!(await confirmDialog({ title: '删除书源', text: '确定删除这个书源？', okText: '删除', danger: true }))) return
  try {
    await del(BAPI + '/sources/' + id)
    toast('已删除', 'ok')
    await load()
  } catch (e) {
    toast(e instanceof Error ? e.message : '删除失败', 'err')
  }
}

/* ---------- 源配置 ---------- */

const configTarget = ref<BookSourceDetail | null>(null)
const configLoadingId = ref<number | null>(null)

async function openConfig(s: BookSourceRow) {
  if (configLoadingId.value) return
  configLoadingId.value = s.id
  try {
    const r = await api<{ source: BookSourceDetail }>(`${BAPI}/sources/${s.id}/config-summary`)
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
})
</script>

<template>
  <div class="adm-src">
    <div class="src-head">
      <div class="src-head-copy">
        <p class="src-eyebrow">Content Sources · 内容源</p>
        <h1 class="src-title">小说源</h1>
        <p class="src-lead">导入「阅读」App 格式 JSON 书源，规则驱动，按需导入自己的书源。仅支持无需登录的书源。管理书源与默认源。 点击普通源 / 特殊源标识切换；特殊源不参与前台搜索。</p>
        <div class="src-stats" aria-label="小说源统计">
          <span class="src-stat"><b>{{ counts.all }}</b> 个书源</span>
          <span class="src-stat"><i class="src-dot ok"></i><b>{{ counts.enabled }}</b> 个已启用</span>
          <span class="src-stat"><i class="src-dot muted"></i><b>{{ counts.disabled }}</b> 个已停用</span>
        </div>
      </div>
      <div class="src-head-actions">
        <DefaultSource kind="book" :items="sources" />
        <button type="button" class="btn src-primary" :disabled="checking" @click="openImport"><Upload class="size-4" />导入源</button>
      </div>
    </div>


    <section v-if="importResult" class="card p-4 text-sm space-y-2" role="status">
      <div class="flex items-center justify-between gap-2">
        <strong>导入结果：成功 {{ importResult.added }}，跳过 {{ importResult.skipped }}</strong>
        <button class="btn btn-ghost btn-sm" @click="importResult=undefined">关闭</button>
      </div>
      <p class="text-dim">这里只检查 JSON 结构，不代表书源可以正常阅读。重复书源不会覆盖原配置。</p>
      <button v-if="importResult.mapping?.length" class="btn btn-soft btn-sm" @click="exportImportMapping">导出验收编号</button>
      <p v-if="importResult.mappingTruncated" class="text-dim">本次导入超过编号记录上限，仅导出前 1000 项；建议分批验收。</p>
      <div v-if="importResult.issues?.length || importResult.warnings?.length" class="max-h-48 overflow-auto space-y-1">
        <p v-for="(item,i) in importResult.issues" :key="'i'+i">第 {{ item.row }} 项：{{ item.reason }}</p>
        <p v-for="(item,i) in importResult.warnings" :key="'w'+i" class="text-dim">第 {{ item.row }} 项提醒：{{ item.reason }}</p>
      </div>
      <p v-if="(importResult.issues?.length || 0)===100 || (importResult.warnings?.length || 0)===100" class="text-dim">最多显示 100 条跳过原因及 100 条提醒。</p>
    </section>

    <BookSourceChecks ref="checks" v-show="!loading && !err" :sources="sources" :selected="selected"
      @busy="checking=$event" @refresh="refreshDiagnostics" @unauthorized="emit('unauthorized')"
      @disable="disableAfterCheck" @edit="editRule" />
    <BookRuleEditor v-if="editor" :target="editor" @close="editor=undefined" @saved="editor=undefined;load()" @unauthorized="emit('unauthorized')" />

    <details v-if="!loading && !err" class="card p-4">
      <summary class="cursor-pointer font-semibold">本次阅读链路诊断（{{ diagnosticRows.filter(r=>diagnosticNames.has(r.source)).length }} 个阶段结果）</summary>
      <p class="mt-2 text-sm text-dim">汇总此标签页阅读及主动检测的各阶段最近记录。各阶段时间可能不同，未执行的阶段保留旧记录。仅记录编号、阶段、状态和时间。</p>
      <div class="flex flex-wrap items-center gap-2 mt-3">
        <select v-model.number="diagnosticSource" class="inp" aria-label="按书源筛选诊断">
          <option :value="0">全部书源</option>
          <option v-for="s in sources" :key="s.id" :value="s.id">{{ s.name }}</option>
        </select>
        <label class="flex items-center gap-1"><input v-model="exceptionsOnly" type="checkbox" class="src-check"/>仅异常记录</label>
        <button type="button" class="btn btn-soft btn-sm" @click="refreshDiagnostics">刷新本机记录</button>
        <button type="button" class="btn btn-ghost btn-sm" @click="exportDiagnostics">导出摘要</button>
      </div>
      <div v-if="diagnosticVisible.length" class="max-h-96 overflow-auto mt-3">
        <table class="tbl">
          <thead><tr><th>书源</th><th>阶段</th><th>结果</th><th>耗时</th><th>检查时间</th></tr></thead>
          <tbody><tr v-for="r in diagnosticVisible" :key="r.source+':'+r.stage">
            <td>{{ diagnosticNames.get(r.source) }}</td><td>{{ r.stage }}</td><td>{{ r.state }}</td><td>{{ r.ms }} ms</td><td>{{ new Date(r.at).toLocaleTimeString() }}</td>
          </tr></tbody>
        </table>
      </div>
      <p v-else class="mt-3 text-sm text-faint">暂无记录。可在同一标签页正常使用小说阅读，再返回这里查看结果。</p>
    </details>

    <div v-if="loading" class="card flex items-center justify-center gap-2 py-16 text-faint">
      <Loader2 class="size-5 animate-spin" />加载中…
    </div>
    <div v-else-if="err" class="card empty">{{ err }}</div>

    <template v-else>
      <section class="card src-card" aria-labelledby="book-list-title">
        <div class="src-card-head">
          <div class="src-card-title">
            <h2 id="book-list-title">书源列表</h2>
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
                placeholder="搜索名称或书源地址"
                aria-label="搜索小说书源"
                autocomplete="off"
                spellcheck="false"
              />
            </label>
          </div>
        </div>
        <div v-if="selected.size" class="src-bulk" aria-live="polite">
          <span>已选 <b>{{ selected.size }}</b> 个</span>
          <button type="button" class="src-btn accent" :disabled="checking" @click="checks?.start()">检测所选</button>
          <button type="button" class="src-btn" :disabled="checking" @click="batch('enable')">启用</button>
          <button type="button" class="src-btn" :disabled="checking" @click="batch('disable')">停用</button>
          <button type="button" class="src-btn danger" :disabled="checking" @click="batch('delete')">删除</button>
          <span class="src-spacer"></span>
          <button type="button" class="src-btn" @click="clearSel">取消选择</button>
        </div>
        <div class="src-scroll" tabindex="0" role="region" aria-label="小说书源列表">
          <table class="tbl src-tbl-book">
            <thead>
              <tr>
                <th class="src-check-col">
                  <input
                    type="checkbox"
                    class="src-check"
                    :checked="allVisibleSelected"
                    :disabled="!filtered.length"
                    aria-label="全选当前小说书源"
                    @change="toggleAllVisible"
                  />
                </th>
                <th>名称</th>
                <th>大小</th>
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
                    <strong>{{ s.name }}</strong> <SourceLevelControl :endpoint="BAPI + '/sources/' + s.id + '/special'" :name="s.name" :special="!!s.is_special" @changed="s.is_special = $event ? 1 : 0" />
                    <span class="src-sub">{{ s.source_url }}</span>
                  </span>
                </td>
                <td><span class="src-muted src-num">{{ (s.rule_size / 1024).toFixed(1) }} KB</span></td>
                <td>
                  <button
                    type="button"
                    class="sw"
                    :class="{ on: s.enabled }"
                    role="switch"
                    :aria-checked="!!s.enabled"
                    :aria-label="'启用 ' + s.name"
                    :disabled="checking"
                    @click="toggle(s)"
                  ><i></i></button>
                </td>
                <td>
                  <div class="src-row-actions">
                    <button
                      type="button"
                      class="src-btn icon-only"
                      :disabled="sources.indexOf(s) === 0"
                      title="上移"
                      :aria-label="'上移 ' + s.name"
                      @click="move(s, -1)"
                    >
                      <ChevronUp class="size-3.5" />
                    </button>
                    <button
                      type="button"
                      class="src-btn icon-only"
                      :disabled="sources.indexOf(s) === sources.length - 1"
                      title="下移"
                      :aria-label="'下移 ' + s.name"
                      @click="move(s, 1)"
                    >
                      <ChevronDown class="size-3.5" />
                    </button>
                    <button type="button" class="src-btn accent" :disabled="checking" @click="checks?.start(s.id)">检测</button>
                    <button type="button" class="src-btn" :disabled="checking" @click="editRule(s.id)">编辑规则</button>
                    <button type="button" class="src-btn accent" :disabled="checking" @click="openConfig(s)">
                      <Loader2 v-if="configLoadingId === s.id" class="size-3.5 animate-spin" />
                      <Settings2 v-else class="size-3.5" />配置
                    </button>
                    <button type="button" class="src-btn danger" :disabled="checking" @click="remove(s.id)">
                      <Trash2 class="size-3.5" />删除
                    </button>
                  </div>
                </td>
              </tr>
              <tr v-if="!filtered.length">
                <td colspan="5" class="src-empty-cell">
                  <div class="src-empty">{{ sources.length ? '没有匹配的书源' : '还没有书源' }}</div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="src-note">
          支持 CSS、JSON 路径、正则替换以及部分 XPath 和 JS 规则；原生 App 专属接口仍有兼容限制。敏感字段不会回显，配置保存在服务端，由代理请求源站时注入。
        </p>
      </section>
    </template>

    <SourceModal
      v-if="modalOpen"
      title="导入小说源"
      description="导入「阅读」App 格式的 JSON 书源，规则驱动。"
      :busy="submitting"
      @close="closeModal"
      @submit="submitImport"
    >
      <template #tabs>
        <div class="src-tabs" role="tablist" aria-label="导入方式">
          <button type="button" role="tab" :aria-selected="modalTab === 'file'" @click="modalTab = 'file'">
            上传 JSON
          </button>
          <button type="button" role="tab" :aria-selected="modalTab === 'paste'" @click="modalTab = 'paste'">
            粘贴 JSON
          </button>
        </div>
      </template>
      <div v-show="modalTab === 'file'" class="src-tab-panel" role="tabpanel">
        <div class="src-dropzone">
          <label class="btn btn-soft">
            选择 JSON 文件
            <input type="file" accept=".json,.txt" class="hidden" @change="readFile" />
          </label>
          <span>{{ fileName || '支持单个书源对象或书源数组（.json / .txt）' }}</span>
        </div>
        <p class="src-modal-note">选择文件后由浏览器读取内容，确认后即可导入。</p>
      </div>
      <div v-show="modalTab === 'paste'" class="src-tab-panel" role="tabpanel">
        <label class="field">JSON 内容
          <textarea
            v-model="json"
            class="ta"
            placeholder='{"bookSourceName":"…","bookSourceUrl":"…","ruleSearch":{…}}'
          ></textarea>
        </label>
        <p class="src-modal-note">支持 CSS、JSON 路径、正则替换以及部分 XPath 和 JS 规则；原生 App 专属接口仍有兼容限制。</p>
      </div>
      <template #footer>
        <button type="button" class="btn" :disabled="submitting" @click="closeModal">取消</button>
        <span class="src-spacer"></span>
        <button
          type="submit"
          class="btn src-primary"
          :disabled="submitting || (modalTab === 'file' && !json.trim())"
        >
          <Loader2 v-if="submitting" class="size-4 animate-spin" />
          <Upload v-else-if="modalTab === 'file'" class="size-4" />
          <Plus v-else class="size-4" />
          {{ modalTab === 'file' ? '上传并导入' : '导入书源' }}
        </button>
      </template>
    </SourceModal>

    <!-- 源配置弹窗 -->
    <SourceConfigModal
      v-if="configTarget"
      :api-base="BAPI"
      :source-id="configTarget.id"
      :source-name="configTarget.name"
      :initial="configTarget"
      @close="configTarget = null"
      @saved="load"
    />
  </div>
</template>
