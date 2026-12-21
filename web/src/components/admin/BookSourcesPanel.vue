<script setup lang="ts">
import DefaultSource from "./DefaultSource.vue"
import { confirmDialog } from '@/lib/confirm'
import { onMounted, ref } from 'vue'
import { ChevronDown, ChevronUp, Loader2, Plus, Settings2, Trash2, Upload } from 'lucide-vue-next'
import { api, del, post, put } from '@/lib/api'
import { toast } from '@/lib/toast'
import { useSourceOrder } from '@/lib/sourceOrder'
import SourceConfigModal from '@/components/admin/SourceConfigModal.vue'

interface BookSourceRow {
  id: number
  name: string
  source_url: string
  rule_size: number
  enabled: number
  headers_configured: number
  cookie_configured: number
  token_configured: number
  account_configured: number
  password_configured: number
  refresh_token_configured?: number
  token_expires_at?: number | null
  relogin_required?: number
  has_account_login?: number
}

interface BookSourceDetail extends BookSourceRow {
  rule_json: string
}

const emit = defineEmits<{ unauthorized: [] }>()

const BAPI = '/api/read/admin'

const sources = ref<BookSourceRow[]>([])
const loading = ref(true)
const err = ref('')

const json = ref('')
const fileName = ref('')

async function load() {
  loading.value = true
  err.value = ''
  try {
    const r = await api<{ sources: BookSourceRow[] }>(BAPI + '/sources')
    sources.value = r.sources
    pruneSelected()
  } catch (e: any) {
    if (e?.status === 401) return emit('unauthorized')
    err.value = e instanceof Error ? e.message : '加载失败'
  } finally {
    loading.value = false
  }
}

const { selected, allSelected, toggleSel, toggleAll, clearSel, pruneSelected, move, batch } = useSourceOrder(
  sources,
  BAPI + '/sources',
  '书源',
  load,
)

async function readFile(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0]
  if (!f) return
  json.value = await f.text()
  fileName.value = '已读入：' + f.name
}

async function addBuiltin(key:string){
  try{
    const rule=await api('/book-sources/'+key+'.json')
    const result=await post<{added:number}>(BAPI+'/sources',{sources:[rule]})
    toast(result.added?'已导入 '+rule.bookSourceName:'书源已存在','ok')
    await load()
  }catch{toast('导入失败，请重试','err')}
}
async function add() {
  const raw = json.value.trim()
  if (!raw) return toast('先填 JSON 内容', 'err')
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return toast('JSON 格式不对', 'err')
  }
  try {
    const r = await post<{ added: number; skipped: number }>(BAPI + '/sources', {
      sources: Array.isArray(parsed) ? parsed : [parsed],
    })
    toast(`导入 ${r.added} 个，跳过 ${r.skipped} 个`, 'ok')
    json.value = ''
    fileName.value = ''
    await load()
  } catch (e) {
    toast(e instanceof Error ? e.message : '导入失败', 'err')
  }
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
    const r = await api<{ source: BookSourceDetail }>(`${BAPI}/sources/${s.id}`)
    configTarget.value = r.source
  } catch (e: any) {
    if (e?.status === 401) return emit('unauthorized')
    toast(e instanceof Error ? e.message : '加载配置失败', 'err')
  } finally {
    configLoadingId.value = null
  }
}

onMounted(load)
</script>

<template>
  <div>
    <div class="adm-head">
      <div>
        <h2>书源</h2>
        <p>「阅读」App 格式的书源 JSON，规则驱动，现成的可以直接导入</p>
      </div>
    </div>

    <div v-if="loading" class="card flex items-center justify-center gap-2 py-16 text-faint">
      <Loader2 class="size-5 animate-spin" />加载中…
    </div>
    <div v-else-if="err" class="card empty">{{ err }}</div>

    <template v-else>
      <section class="card mb-4 p-5">
        <h3 class="h-sec mb-4">导入书源</h3>
        <div class="flex flex-wrap gap-2 mb-3">
          <button class="btn btn-soft btn-sm" @click="addBuiltin('jiuxiao')">导入九霄中文网</button>
          <button class="btn btn-soft btn-sm" @click="addBuiltin('ixdzs8')">导入爱下电子书</button>
        </div>

        <div class="mb-3 flex flex-wrap items-center gap-3">
          <label class="btn btn-sm cursor-pointer">
            <Upload class="size-4" />选择 JSON 文件
            <input type="file" accept=".json,.txt" class="hidden" @change="readFile" />
          </label>
          <span class="text-[12.5px] text-faint">{{ fileName || '支持单个书源对象或书源数组' }}</span>
        </div>

        <div class="field">
          <label>JSON 内容</label>
          <textarea
            v-model="json"
            class="ta"
            placeholder='{"bookSourceName":"…","bookSourceUrl":"…","ruleSearch":{…}}'
          ></textarea>
        </div>

        <button class="btn" @click="add"><Plus class="size-4" />导入</button>

        <p class="mt-3 text-[12px] text-faint">
          支持 CSS 选择器、JSON 路径、正则替换。不支持 XPath 和 JS 规则。
        </p>
      </section>

      <section class="card overflow-x-auto">
        <div class="flex flex-wrap items-center justify-between gap-2 px-5 pt-5">
          <h3 class="h-sec">书源列表</h3>
          <div v-if="selected.size" class="flex flex-wrap items-center gap-1.5">
            <span class="text-[12.5px] text-faint">已选 {{ selected.size }} 个</span>
            <button class="btn btn-ghost btn-sm" @click="batch('enable')">启用</button>
            <button class="btn btn-ghost btn-sm" @click="batch('disable')">停用</button>
            <button class="btn btn-ghost btn-sm text-err" @click="batch('delete')">
              <Trash2 class="size-3.5" />删除
            </button>
            <button class="btn btn-ghost btn-sm" @click="clearSel">取消选择</button>
          </div>
          <span v-else class="text-[12.5px] text-faint">{{ sources.length }} 个</span>
        </div>
        <DefaultSource kind="book" :items="sources"/>
        <table class="tbl mt-3">
          <thead>
            <tr>
              <th class="w-12">
                <input type="checkbox" class="adm-cb" :checked="allSelected" @change="toggleAll" />
              </th>
              <th>名称</th>
              <th class="hidden md:table-cell">大小</th>
              <th>启用</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(s, i) in sources" :key="s.id">
              <td>
                <input type="checkbox" class="adm-cb" :checked="selected.has(s.id)" @change="toggleSel(s.id)" />
              </td>
              <td>
                <b class="font-bold">{{ s.name }}</b>
                <div class="text-[12px] text-faint">{{ s.source_url }}</div>
                <div v-if="s.has_account_login || s.relogin_required" class="mt-1 flex flex-wrap items-center gap-1">
                  <span v-if="s.has_account_login" class="chip text-faint">账号登录</span>
                  <span v-if="s.relogin_required" class="chip text-err">需要重新登录</span>
                  <span v-else-if="s.refresh_token_configured" class="chip text-ok">自动续期</span>
                </div>
              </td>
              <td class="hidden text-[13px] text-dim md:table-cell">{{ (s.rule_size / 1024).toFixed(1) }} KB</td>
              <td><button class="sw" :class="{ on: s.enabled }" @click="toggle(s)"><i></i></button></td>
              <td>
                <div class="flex flex-wrap items-center gap-1">
                  <button class="btn btn-ghost btn-sm" :disabled="i === 0" title="上移" @click="move(s, -1)">
                    <ChevronUp class="size-3.5" />
                  </button>
                  <button
                    class="btn btn-ghost btn-sm"
                    :disabled="i === sources.length - 1"
                    title="下移"
                    @click="move(s, 1)"
                  >
                    <ChevronDown class="size-3.5" />
                  </button>
                  <button class="btn btn-ghost btn-sm" @click="openConfig(s)">
                    <Loader2 v-if="configLoadingId === s.id" class="size-3.5 animate-spin" />
                    <Settings2 v-else class="size-3.5" />配置
                  </button>
                  <button class="btn btn-ghost btn-sm text-err" @click="remove(s.id)">
                    <Trash2 class="size-3.5" />删除
                  </button>
                </div>
              </td>
            </tr>
            <tr v-if="!sources.length">
              <td colspan="5" class="empty">还没有书源</td>
            </tr>
          </tbody>
        </table>
      </section>
    </template>

    <!-- 源配置弹窗 -->
    <SourceConfigModal
      v-if="configTarget"
      :api-base="BAPI"
      :source-id="configTarget.id"
      :source-name="configTarget.name"
      :initial="configTarget"
      :definition="configTarget.rule_json"
      :captcha-login="!!configTarget.has_account_login"
      @close="configTarget = null"
      @saved="load"
    />
  </div>
</template>
