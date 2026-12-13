<script setup lang="ts">
import { confirmDialog } from '@/lib/confirm'
import { onMounted, ref } from 'vue'
import { ChevronDown, ChevronUp, Download, KeyRound, Loader2, Plus, Trash2, Upload } from 'lucide-vue-next'
import { api, del, post, put } from '@/lib/api'
import { toast } from '@/lib/toast'
import { useSourceOrder } from '@/lib/sourceOrder'
import SelectMenu from '@/components/SelectMenu.vue'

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
  account?: string | null
}

const emit = defineEmits<{ unauthorized: [] }>()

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

/** 从 Venera 的配置订阅批量导入书源 */
async function importSub() {
  const url = subUrl.value.trim()
  if (!url || importing.value) return
  importing.value = true
  try {
    const r = await post<{ added: number; skipped: number; total: number }>(CAPI + '/sources/import', { url })
    toast(`订阅里有 ${r.total} 项，导入 ${r.added} 个，跳过 ${r.skipped} 个（已存在或拉不到）`, 'ok')
    subUrl.value = ''
    await load()
  } catch (e) {
    toast(e instanceof Error ? e.message : '导入失败', 'err')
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

const { selected, allSelected, toggleSel, toggleAll, clearSel, pruneSelected, move, batch } = useSourceOrder(
  sources,
  CAPI + '/sources',
  '漫画源',
  load,
)

async function readFile(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0]
  if (!f) return
  script.value = await f.text()
  fileName.value = '已读入：' + f.name
  if (!name.value) name.value = f.name.replace(/\.js$/i, '').slice(0, 40)
}

async function add() {
  if (!script.value.trim()) return toast('先填脚本内容', 'err')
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
  } catch (e) {
    toast(e instanceof Error ? e.message : '导入失败', 'err')
  }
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

/* ---------- 登录 ---------- */

const loginTarget = ref<ComicSourceRow | null>(null)
const account = ref('')
const password = ref('')
const saving = ref(false)

function openLogin(s: ComicSourceRow) {
  loginTarget.value = s
  account.value = s.account || ''
  password.value = ''
}

async function saveLogin() {
  const s = loginTarget.value
  if (!s || saving.value) return
  saving.value = true
  try {
    await put(CAPI + `/sources/${s.id}/credentials`, { account: account.value.trim(), password: password.value })
    toast('登录信息已保存', 'ok')
    loginTarget.value = null
    await load()
  } catch (e) {
    toast(e instanceof Error ? e.message : '保存失败', 'err')
  } finally {
    saving.value = false
  }
}

async function logout() {
  const s = loginTarget.value
  if (!s || saving.value) return
  saving.value = true
  try {
    await put(CAPI + `/sources/${s.id}/credentials`, { account: '', password: '' })
    toast('已退出登录', 'ok')
    loginTarget.value = null
    await load()
  } catch (e) {
    toast(e instanceof Error ? e.message : '操作失败', 'err')
  } finally {
    saving.value = false
  }
}

onMounted(load)
</script>

<template>
  <div>
    <div class="adm-head">
      <div>
        <h2>漫画源</h2>
        <p>导入 Venera 的 .js 书源文件，脚本在浏览器里执行，服务器只做网络转发</p>
      </div>
    </div>

    <div v-if="loading" class="card flex items-center justify-center gap-2 py-16 text-faint">
      <Loader2 class="size-5 animate-spin" />加载中…
    </div>
    <div v-else-if="err" class="card empty">{{ err }}</div>

    <template v-else>
      <section class="card mb-4 p-5">
        <h3 class="h-sec mb-4">导入书源</h3>

        <div class="mb-3 flex flex-wrap items-center gap-3">
          <label class="btn btn-sm cursor-pointer">
            <Upload class="size-4" />选择 .js 文件
            <input type="file" accept=".js,.txt" class="hidden" @change="readFile" />
          </label>
          <span class="text-[12.5px] text-faint">{{ fileName || '或直接把脚本内容粘贴到下面' }}</span>
        </div>

        <div class="field">
          <label>脚本内容</label>
          <textarea v-model="script" class="ta" placeholder="class MySource extends ComicSource { ... }"></textarea>
        </div>

        <div class="flex flex-wrap items-end gap-2">
          <div class="field !mb-0">
            <label>名称</label>
            <input v-model="name" class="inp !w-auto min-w-[140px]" maxlength="40" />
          </div>
          <div class="field !mb-0">
            <label>标识（可空）</label>
            <input v-model="sourceKey" class="inp !w-auto min-w-[140px]" maxlength="40" />
          </div>
          <div class="field !mb-0">
            <label>图片策略</label>
            <SelectMenu v-model="imageMode" :options="IMAGE_MODES" />
          </div>
          <button class="btn" @click="add"><Plus class="size-4" />导入</button>
        </div>

        <p class="mt-3 text-[12px] leading-relaxed text-faint">
          导入时会预检脚本里用到的接口。不支持的（XPath、JS 规则、登录、收藏）会在运行时提示。
        </p>
      </section>

      <section class="card mb-4 p-5">
        <h3 class="h-sec mb-4">从订阅导入</h3>
        <div class="flex flex-wrap gap-2">
          <input
            v-model="subUrl"
            class="inp min-w-[240px] flex-1"
            placeholder="Venera 配置订阅地址，如 https://cdn.jsdelivr.net/gh/xxx/config@main/index.json"
          />
          <button class="btn" :disabled="importing || !subUrl.trim()" @click="importSub">
            <Loader2 v-if="importing" class="size-4 animate-spin" />
            <Download v-else class="size-4" />
            导入
          </button>
        </div>
        <p class="mt-3 text-[12px] leading-relaxed text-faint">
          会把订阅里所有 <code>.js</code> 脚本拉下来导入，标识重复的跳过。一次最多 20 个，剩下的再点一次导入。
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
        <table class="tbl mt-3">
          <thead>
            <tr>
              <th class="w-12">
                <input type="checkbox" class="adm-cb" :checked="allSelected" @change="toggleAll" />
              </th>
              <th>名称</th>
              <th class="hidden md:table-cell">大小</th>
              <th>图片策略</th>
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
                <div class="text-[12px] text-faint">{{ s.source_key }}</div>
              </td>
              <td class="hidden text-[13px] text-dim md:table-cell">{{ (s.script_size / 1024).toFixed(1) }} KB</td>
              <td>
                <span class="chip" :class="s.image_mode === 'direct' ? 'text-ok' : 'text-warn'">
                  {{ s.image_mode === 'direct' ? '直连' : '代理' }}
                </span>
              </td>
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
                  <button class="btn btn-ghost btn-sm" @click="openLogin(s)">
                    <KeyRound class="size-3.5" />{{ s.account ? '已登录' : '登录' }}
                  </button>
                  <button class="btn btn-ghost btn-sm text-err" @click="remove(s.id)">
                    <Trash2 class="size-3.5" />删除
                  </button>
                </div>
              </td>
            </tr>
            <tr v-if="!sources.length">
              <td colspan="6" class="empty">还没有书源</td>
            </tr>
          </tbody>
        </table>
        <p class="px-5 pb-5 pt-2 text-[12px] text-faint">
          书源脚本在浏览器的 Web Worker 里跑，拿不到 DOM。某个书源失效不影响其他书源。
        </p>
      </section>
    </template>

    <!-- 登录弹窗 -->
    <div
      v-if="loginTarget"
      class="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4"
      @click.self="loginTarget = null"
    >
      <div class="card w-full max-w-sm p-5">
        <h3 class="h-sec mb-1">登录「{{ loginTarget.name }}」</h3>
        <p class="mb-4 text-[12.5px] leading-relaxed text-faint">
          账号密码存在服务端，加载书源时传给浏览器里的 Worker 换 token。公开站点上访客能从接口里看到账号。
        </p>

        <div class="space-y-3">
          <input v-model="account" class="inp w-full" placeholder="账号或邮箱" autocomplete="off" />
          <input v-model="password" type="password" class="inp w-full" placeholder="密码" autocomplete="off" />
        </div>

        <div class="mt-5 flex flex-wrap justify-end gap-2">
          <button v-if="loginTarget.account" class="btn btn-ghost text-err" :disabled="saving" @click="logout">
            退出登录
          </button>
          <button class="btn btn-ghost" :disabled="saving" @click="loginTarget = null">取消</button>
          <button class="btn" :disabled="saving || !account.trim() || !password" @click="saveLogin">
            <Loader2 v-if="saving" class="size-4 animate-spin" />保存
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
