<script setup lang="ts">
import DefaultSource from "./DefaultSource.vue"
import { confirmDialog } from '@/lib/confirm'
import { onMounted, ref } from 'vue'
import { ChevronDown, ChevronUp, Download, Loader2, Plus, Trash2 } from 'lucide-vue-next'
import { api, del, post, put } from '@/lib/api'
import { toast } from '@/lib/toast'
import { useSourceOrder } from '@/lib/sourceOrder'
import SelectMenu from '@/components/SelectMenu.vue'

const PROTOCOLS = [
  { value: 'json', label: 'JSON' },
  { value: 'xml', label: 'XML' },
]

interface VideoSite {
  id: number
  name: string
  api_url: string
  protocol: string
  enabled: number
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
const checking = ref(0)

const name = ref('')
const apiUrl = ref('')
const protocol = ref('json')

const domain = ref('')
const referer = ref('')
const ruleOrigin = ref('')
const userAgent = ref('')

const subUrl = ref('')
const importing = ref(false)

async function load() {
  loading.value = true
  err.value = ''
  try {
    const [s, r] = await Promise.all([
      api<{ sites: VideoSite[] }>(VAPI + '/sites'),
      api<{ rules: ProxyRule[] }>(VAPI + '/rules'),
    ])
    sites.value = s.sites
    rules.value = r.rules
    pruneSelected()
  } catch (e: any) {
    if (e?.status === 401) return emit('unauthorized')
    err.value = e instanceof Error ? e.message : '加载失败'
  } finally {
    loading.value = false
  }
}

const { selected, allSelected, toggleSel, toggleAll, clearSel, pruneSelected, move, batch } = useSourceOrder(
  sites,
  VAPI + '/sites',
  '采集站',
  load,
)

async function addSite() {
  if (!name.value.trim() || !apiUrl.value.trim()) return toast('名称和接口地址都要填', 'err')
  try {
    await post(VAPI + '/sites', { name: name.value, apiUrl: apiUrl.value, protocol: protocol.value })
    name.value = ''
    apiUrl.value = ''
    toast('已添加', 'ok')
    await load()
  } catch (e) {
    toast(e instanceof Error ? e.message : '添加失败', 'err')
  }
}

async function toggle(s: VideoSite) {
  try {
    await put(VAPI + '/sites/' + s.id, {
      name: s.name,
      apiUrl: s.api_url,
      protocol: s.protocol,
      enabled: !s.enabled,
      timeoutMs: s.timeout_ms,
    })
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
    await put(VAPI + '/sites/' + s.id, {
      name: s.name,
      apiUrl: s.api_url,
      protocol: s.protocol,
      enabled: !!s.enabled,
      timeoutMs: v,
    })
    s.timeout_ms = v
    toast(`${s.name} 超时改为 ${(v / 1000).toFixed(1)} 秒`, 'ok')
  } catch (e) {
    toast(e instanceof Error ? e.message : '保存失败', 'err')
    await load()
  }
}

async function check(s: VideoSite) {
  checking.value = s.id
  try {
    const r = await api<{ ok: boolean; count?: number; latency?: number; error?: string }>(
      VAPI + '/sites/' + s.id + '/check',
      { method: 'POST' },
    )
    toast(r.ok ? `可用，${r.count} 条结果，${r.latency}ms` : `不可用：${r.error}`, r.ok ? 'ok' : 'err')
  } catch (e) {
    toast(e instanceof Error ? e.message : '检测失败', 'err')
  } finally {
    checking.value = 0
    await load()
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
  if (!url || importing.value) return
  importing.value = true
  try {
    const r = await post<{ added: number; skipped: number; total: number }>(VAPI + '/sites/import', { url })
    toast(`订阅里有 ${r.total} 个站，导入 ${r.added} 个，跳过 ${r.skipped} 个（已存在或地址无效）`, 'ok')
    subUrl.value = ''
    await load()
  } catch (e) {
    toast(e instanceof Error ? e.message : '导入失败', 'err')
  } finally {
    importing.value = false
  }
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
    await load()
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
    await load()
  } catch (e) {
    toast(e instanceof Error ? e.message : '删除失败', 'err')
  }
}

onMounted(load)
</script>

<template>
  <div>
    <div class="adm-head">
      <div>
        <h2>视频采集站</h2>
        <p>苹果 CMS 协议，填接口地址即可，不用写适配器</p>
      </div>
    </div>

    <div v-if="loading" class="card flex items-center justify-center gap-2 py-16 text-faint">
      <Loader2 class="size-5 animate-spin" />加载中…
    </div>
    <div v-else-if="err" class="card empty">{{ err }}</div>

    <template v-else>
      <section class="card mb-4 p-5">
        <h3 class="h-sec mb-4">添加采集站</h3>
        <div class="flex flex-wrap items-end gap-2">
          <div class="field !mb-0">
            <label>名称</label>
            <input v-model="name" class="inp !w-auto min-w-[140px]" maxlength="40" />
          </div>
          <div class="field !mb-0 min-w-[220px] flex-1">
            <label>接口地址</label>
            <input v-model="apiUrl" class="inp" placeholder="如 https://xxx/api.php/provide/vod/" />
          </div>
          <div class="field !mb-0">
            <label>协议</label>
            <SelectMenu v-model="protocol" :options="PROTOCOLS" />
          </div>
          <button class="btn" @click="addSite"><Plus class="size-4" />添加</button>
        </div>
        <p class="mt-3 text-[12.5px] leading-relaxed text-faint">
          搜索走 <code>?ac=list&amp;wd=关键词</code>，详情走 <code>?ac=videolist&amp;ids=ID</code>。播放地址取
          <code>vod_play_url</code>，用 # 分集、$ 分集名和地址。
        </p>
      </section>

      <section class="card mb-4 p-5">
        <h3 class="h-sec mb-4">从订阅导入</h3>
        <div class="flex flex-wrap gap-2">
          <input
            v-model="subUrl"
            class="inp min-w-[240px] flex-1"
            placeholder="TVBox 配置订阅地址，如 https://xxx?format=0&source=full"
          />
          <button class="btn" :disabled="importing || !subUrl.trim()" @click="importSub">
            <Loader2 v-if="importing" class="size-4 animate-spin" />
            <Download v-else class="size-4" />
            导入
          </button>
        </div>
        <p class="mt-3 text-[12.5px] leading-relaxed text-faint">
          会把订阅里 <code>api_site</code> 字段下的采集站全部加进来，地址重复的自动跳过。
        </p>
      </section>

      <section class="card mb-4 overflow-x-auto">
        <div class="flex flex-wrap items-center justify-between gap-2 px-5 pt-5">
          <h3 class="h-sec">采集站列表</h3>
          <div v-if="selected.size" class="flex flex-wrap items-center gap-1.5">
            <span class="text-[12.5px] text-faint">已选 {{ selected.size }} 个</span>
            <button class="btn btn-ghost btn-sm" @click="batch('enable')">启用</button>
            <button class="btn btn-ghost btn-sm" @click="batch('disable')">停用</button>
            <button class="btn btn-ghost btn-sm text-err" @click="batch('delete')">
              <Trash2 class="size-3.5" />删除
            </button>
            <button class="btn btn-ghost btn-sm" @click="clearSel">取消选择</button>
          </div>
          <span v-else class="text-[12.5px] text-faint">{{ sites.length }} 个</span>
        </div>
        <DefaultSource kind="video" :items="sites"/>
        <table class="tbl mt-3">
          <thead>
            <tr>
              <th class="w-12">
                <input type="checkbox" class="adm-cb" :checked="allSelected" @change="toggleAll" />
              </th>
              <th>名称</th>
              <th class="hidden md:table-cell">接口地址</th>
              <th>协议</th>
              <th class="hidden md:table-cell">响应</th>
              <th class="hidden lg:table-cell">超时</th>
              <th>启用</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(s, i) in sites" :key="s.id">
              <td>
                <input type="checkbox" class="adm-cb" :checked="selected.has(s.id)" @change="toggleSel(s.id)" />
              </td>
              <td><b class="font-bold">{{ s.name }}</b></td>
              <td class="hidden max-w-[260px] truncate text-[13px] text-dim md:table-cell">{{ s.api_url }}</td>
              <td><span class="chip">{{ s.protocol === 'xml' ? 'XML' : 'JSON' }}</span></td>
              <td class="hidden md:table-cell">
                <span class="chip" :class="s.last_latency_ms != null ? 'text-ok' : ''">
                  {{ s.last_latency_ms != null ? `${s.last_latency_ms} ms` : '未检测' }}
                </span>
              </td>
              <td class="hidden lg:table-cell">
                <input
                  type="number"
                  class="inp !w-[78px] !py-1 text-[13px]"
                  min="1000"
                  max="10000"
                  step="500"
                  :value="s.timeout_ms"
                  title="单源搜索超时，1–10 秒。整批耗时由最慢的源决定"
                  @change="saveTimeout(s, Number(($event.target as HTMLInputElement).value))"
                />
              </td>
              <td>
                <button class="sw" :class="{ on: s.enabled }" @click="toggle(s)"><i></i></button>
              </td>
              <td>
                <div class="flex flex-wrap gap-1">
                  <button class="btn btn-ghost btn-sm" :disabled="i === 0" title="上移" @click="move(s, -1)">
                    <ChevronUp class="size-3.5" />
                  </button>
                  <button
                    class="btn btn-ghost btn-sm"
                    :disabled="i === sites.length - 1"
                    title="下移"
                    @click="move(s, 1)"
                  >
                    <ChevronDown class="size-3.5" />
                  </button>
                  <button class="btn btn-ghost btn-sm" :disabled="checking === s.id" @click="check(s)">
                    {{ checking === s.id ? '检测中…' : '检测' }}
                  </button>
                  <button class="btn btn-ghost btn-sm text-err" @click="removeSite(s.id)">
                    <Trash2 class="size-3.5" />删除
                  </button>
                </div>
              </td>
            </tr>
            <tr v-if="!sites.length">
              <td colspan="7" class="empty">还没有采集站</td>
            </tr>
          </tbody>
        </table>
        <p class="px-5 pb-4 pt-2 text-[12.5px] text-faint">
          搜索按每 6 个站一批并发发出，「超时」就是单源等多久（1–10 秒）。一批的总时长由这批里最慢的源决定——
          常年不通的源把超时调小或直接停用，单源失败不影响其他采集站。
        </p>
      </section>

      <section class="card overflow-x-auto">
        <h3 class="h-sec mb-3 px-5 pt-5">代理规则</h3>
        <div class="flex flex-wrap items-end gap-2 px-5 pb-4">
          <div class="field !mb-0">
            <label>域名</label>
            <input v-model="domain" class="inp !w-auto min-w-[200px]" placeholder="如 cdn.example.com" />
          </div>
          <div class="field !mb-0">
            <label>Referer（留空＝用播放地址）</label>
            <input v-model="referer" class="inp !w-auto min-w-[200px]" placeholder="https://example.com/" />
          </div>
          <div class="field !mb-0">
            <label>Origin（可空）</label>
            <input v-model="ruleOrigin" class="inp !w-auto min-w-[160px]" placeholder="https://example.com" />
          </div>
          <div class="field !mb-0">
            <label>User-Agent（留空＝用默认 Chrome）</label>
            <input v-model="userAgent" class="inp !w-auto min-w-[240px]" placeholder="某些站只认指定播放器 UA" />
          </div>
          <button class="btn btn-sm" @click="addRule"><Plus class="size-4" />添加规则</button>
        </div>
        <table class="tbl">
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
              <td><b class="font-bold">{{ r.domain }}</b></td>
              <td class="max-w-[220px] truncate text-[13px] text-dim" :title="r.referer || ''">
                {{ r.referer || '播放地址' }}
              </td>
              <td class="max-w-[180px] truncate text-[13px] text-dim" :title="r.origin || ''">
                {{ r.origin || '—' }}
              </td>
              <td class="max-w-[220px] truncate text-[13px] text-dim" :title="r.user_agent || ''">
                {{ r.user_agent || '默认 Chrome' }}
              </td>
              <td>
                <button class="btn btn-ghost btn-sm text-err" @click="removeRule(r)">
                  <Trash2 class="size-3.5" />删除
                </button>
              </td>
            </tr>
            <tr v-if="!rules.length">
              <td colspan="5" class="empty">没有规则时只靠签名保护，域名不限制</td>
            </tr>
          </tbody>
        </table>
        <p class="px-5 pb-5 pt-2 text-[12.5px] text-faint">
          播放地址由本站签名，签名无效的请求一律拒绝。规则按域名最长匹配生效：填了任意一条，代理就只放行名单内的域名；
          Referer / Origin / User-Agent 留空则用默认值。
        </p>
      </section>
    </template>
  </div>
</template>
