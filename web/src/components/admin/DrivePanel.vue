<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { Loader2, Plug } from 'lucide-vue-next'
import { api, post, put } from '@/lib/api'
import { toast } from '@/lib/toast'

interface DriveConfig {
  url: string
  user: string
  publicRoot: string
  urlFromEnv: boolean
  tokenConfigured: boolean
  passConfigured: boolean
}

const emit = defineEmits<{ unauthorized: [] }>()

const DAPI = '/api/drive/admin'

const cfg = ref<DriveConfig | null>(null)
const url = ref('')
const user = ref('')
const publicRoot = ref('/')
const pass = ref('')
const token = ref('')
const loading = ref(true)
const err = ref('')
const testing = ref(false)

async function load() {
  loading.value = true
  err.value = ''
  try {
    cfg.value = await api<DriveConfig>(DAPI + '/config')
    url.value = cfg.value.url || ''
    user.value = cfg.value.user || ''
    publicRoot.value = cfg.value.publicRoot || '/'
  } catch (e: any) {
    if (e?.status === 401) return emit('unauthorized')
    err.value = e instanceof Error ? e.message : '加载失败'
  } finally {
    loading.value = false
  }
}

async function save() {
  try {
    await put(DAPI + '/config', { url: url.value, user: user.value, publicRoot: publicRoot.value, pass: pass.value, token: token.value })
    // 凭据不回显，存完就清掉输入框
    pass.value = ''
    token.value = ''
    toast('已保存', 'ok')
    await load()
  } catch (e) {
    toast(e instanceof Error ? e.message : '保存失败', 'err')
  }
}

async function test() {
  testing.value = true
  try {
    const r = await post<{ ok: boolean; count?: number; latency?: number; error?: string }>(DAPI + '/test')
    toast(r.ok ? `连接正常，根目录 ${r.count} 项，${r.latency}ms` : `连不上：${r.error}`, r.ok ? 'ok' : 'err')
  } catch (e) {
    toast(e instanceof Error ? e.message : '测试失败', 'err')
  } finally {
    testing.value = false
  }
}

onMounted(load)
</script>

<template>
  <div>
    <div class="adm-head">
      <div>
        <h2>网盘</h2>
        <p>本站通过接口读取 OpenList 的挂载列表，账号凭证由 OpenList 保管</p>
      </div>
      <div class="adm-tools">
        <button class="btn btn-ghost btn-sm" :disabled="testing" @click="test">
          <Loader2 v-if="testing" class="size-4 animate-spin" />
          <Plug v-else class="size-4" />
          测试连接
        </button>
      </div>
    </div>

    <div v-if="loading" class="card flex items-center justify-center gap-2 py-16 text-faint">
      <Loader2 class="size-5 animate-spin" />加载中…
    </div>
    <div v-else-if="err" class="card empty">{{ err }}</div>

    <template v-else-if="cfg">
      <div class="mb-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
        <section class="card p-5">
          <h3 class="h-sec mb-4">OpenList 连接</h3>
          <div class="field">
            <label>服务地址</label>
            <input v-model="url" class="inp" placeholder="http://127.0.0.1:8788" />
          </div>
          <div class="field">
            <label>公开目录（访客只能访问此目录内的内容）</label>
            <input v-model="publicRoot" class="inp" placeholder="/public" />
            <p class="text-xs text-faint">旧配置保留 /；/ 表示公开当前账号所有可读目录，建议指定专用目录并使用只读账号。</p>
          </div>
          <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div class="field !mb-0">
              <label>用户名</label>
              <input v-model="user" class="inp" autocomplete="off" placeholder="OpenList 的登录名" />
            </div>
            <div class="field !mb-0">
              <label>密码{{ cfg.passConfigured ? '（已配过，留空不改）' : '' }}</label>
              <input v-model="pass" class="inp" type="password" autocomplete="new-password" />
            </div>
          </div>
          <div class="field mt-3">
            <label>访问令牌（可空）{{ cfg.tokenConfigured ? '（已配过，留空不改）' : '' }}</label>
            <input
              v-model="token"
              class="inp"
              type="password"
              autocomplete="new-password"
              placeholder="填了就优先用令牌，不再拿账号密码去登录"
            />
          </div>

          <div class="mt-4 flex flex-wrap items-center gap-3">
            <button class="btn btn-sm" @click="save">保存</button>
            <span class="text-[12.5px] text-faint">
              {{ cfg.urlFromEnv ? '当前地址来自环境变量兜底，保存后以后台填写值为准' : '' }}
            </span>
          </div>

          <p class="mt-3 text-[12px] leading-relaxed text-faint">
            只填账号密码就够：本站自己登录换令牌，令牌缓存 10 分钟，改完配置会立刻作废重取。
            密码和令牌只存在数据库里，前台公开接口不返回；后台填写的配置优先，环境变量
            <code>OPENLIST_URL</code> / <code>OPENLIST_TOKEN</code> 仅作兜底。
          </p>
        </section>

        <section class="card p-5">
          <h3 class="h-sec mb-4">运行方式</h3>
          <div class="kv"><span>目录列表</span><b class="text-[13px] text-dim">读元数据</b></div>
          <div class="kv"><span>文件下载</span><b class="text-[13px] text-dim">302 跳转直链</b></div>
          <div class="kv"><span>文件字节</span><span class="chip text-ok">不经过本站</span></div>
          <div class="kv"><span>直链缓存</span><span class="chip">不缓存（会过期）</span></div>
          <p class="mt-3 text-[12px] leading-relaxed text-faint">
            OpenList 自身必须有管理员密码，不要把它的端口直接暴露到公网。逆向接口的网盘（夸克、百度等）建议用小号。
          </p>
        </section>
      </div>

      <section class="card p-5">
        <h3 class="h-sec mb-3">本地怎么起 OpenList</h3>
        <div class="codebox">git clone https://github.com/OpenListTeam/OpenList-Worker
cd OpenList-Worker && npm i
npx wrangler dev --port 8788

# 然后在 MoeBLog 后台「网盘对接」填入：
#   服务地址 http://127.0.0.1:8788
#   访问令牌（或用户名 + 密码）
# 环境变量 OPENLIST_URL / OPENLIST_TOKEN 仅作兜底，可留空</div>
        <p class="mt-3 text-[12px] text-faint">
          网盘账号（夸克、百度、S3、WebDAV）在 OpenList 自己的后台里挂载，MoeBLog 不碰凭证。
        </p>
      </section>
    </template>
  </div>
</template>
