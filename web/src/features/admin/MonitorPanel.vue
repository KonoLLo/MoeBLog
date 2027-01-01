<script setup lang="ts">
import { confirmDialog } from '@/lib/confirm'
import { computed, onMounted, ref } from 'vue'
import { Copy, Loader2, Plus, Trash2 } from 'lucide-vue-next'
import { api, del, post } from '@/lib/api'
import { fmtAgo } from '@/lib/format'
import { toast } from '@/lib/toast'

interface Node {
  id: number
  name: string
  token: string
  note: string | null
  last_seen: number | null
}

const emit = defineEmits<{ unauthorized: [] }>()

const MAPI = '/api/monitor/admin'

const nodes = ref<Node[]>([])
const loading = ref(true)
const err = ref('')

const name = ref('')
const note = ref('')
const adding = ref(false)

const origin = computed(() => location.origin)

const installCmd = (token: string) =>
  `curl -fsSL ${origin.value}/monitor/agent.sh | sudo bash -s -- --url ${origin.value} --token ${token}`

async function load() {
  loading.value = true
  err.value = ''
  try {
    const d = await api<{ nodes: Node[] }>(MAPI + '/nodes')
    nodes.value = d.nodes
  } catch (e: any) {
    if (e?.status === 401) return emit('unauthorized')
    err.value = e instanceof Error ? e.message : '加载失败'
  } finally {
    loading.value = false
  }
}

async function add() {
  if (!name.value.trim() || adding.value) return
  adding.value = true
  try {
    await post(MAPI + '/nodes', { name: name.value, note: note.value })
    name.value = ''
    note.value = ''
    toast('已添加，复制安装命令到服务器上跑一遍', 'ok')
    await load()
  } catch (e) {
    toast(e instanceof Error ? e.message : '添加失败', 'err')
  } finally {
    adding.value = false
  }
}

async function remove(id: number) {
  if (!(await confirmDialog({ title: '删除服务器', text: '确定删除这台？它的历史记录也会一起删掉。', okText: '删除', danger: true }))) return
  try {
    await del(MAPI + '/nodes/' + id)
    toast('已删除', 'ok')
    await load()
  } catch (e) {
    toast(e instanceof Error ? e.message : '删除失败', 'err')
  }
}

async function copy(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast(label + '已复制', 'ok')
  } catch {
    toast('复制失败，浏览器没给剪贴板权限', 'err')
  }
}

onMounted(load)
</script>

<template>
  <div>
    <div class="adm-head">
      <div>
        <p>添加节点后，在对应的服务器上运行安装命令。探针每分钟上报一次运行状态。</p>
      </div>
    </div>

    <div v-if="loading" class="card flex items-center justify-center gap-2 py-16 text-faint">
      <Loader2 class="size-5 animate-spin" />加载中…
    </div>
    <div v-else-if="err" class="card empty">{{ err }}</div>

    <template v-else>
      <section class="card mb-4 p-5">
        <h3 class="h-sec mb-4">添加节点</h3>
        <div class="grid grid-cols-1 items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto]">
          <div class="field !mb-0">
            <label for="node-name">名称</label>
            <input id="node-name" v-model="name" class="inp" maxlength="40" placeholder="如 东京小鸡" />
          </div>
          <div class="field !mb-0">
            <label for="node-note">备注（可空）</label>
            <input id="node-note" v-model="note" class="inp" maxlength="100" />
          </div>
          <button class="btn" :disabled="adding || !name.trim()" @click="add">
            <Loader2 v-if="adding" class="size-4 animate-spin" />
            <Plus v-else class="size-4" />
            添加
          </button>
        </div>
      </section>

      <div v-if="!nodes.length" class="card empty">还没有节点</div>

      <section v-for="n in nodes" :key="n.id" class="card mb-4 p-5">
        <div class="flex flex-wrap items-center gap-3">
          <div class="min-w-0 flex-1">
            <h3 class="text-[16px] font-extrabold">{{ n.name }}</h3>
            <p class="text-[12.5px] text-faint">
              {{ n.note || '没有备注' }} ·
              {{ n.last_seen ? '最后上报 ' + fmtAgo(n.last_seen) : '还没上报过' }}
            </p>
          </div>
          <button class="btn btn-ghost btn-sm text-err" @click="remove(n.id)">
            <Trash2 class="size-3.5" />删除
          </button>
        </div>

        <div class="mt-4">
          <div class="mb-1.5 text-[12.5px] font-bold text-dim">安装命令</div>
          <div class="codebox flex items-start gap-2">
            <code class="min-w-0 flex-1 break-all">{{ installCmd(n.token) }}</code>
            <button class="btn btn-ghost btn-sm shrink-0" @click="copy(installCmd(n.token), '安装命令')">
              <Copy class="size-3.5" />复制
            </button>
          </div>
          <p class="mt-2 text-[12px] leading-relaxed text-faint">
            需要 root。脚本会装成 systemd 服务（<code>moehub-agent</code>），开机自启、挂了自动重启。
            只跑一次试试可以在命令末尾加 <code>--once</code>。
          </p>
        </div>
      </section>
    </template>
  </div>
</template>
